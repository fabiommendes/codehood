import { z } from "zod";
import { SYSTEM } from "@/auth/actor";
import { hasPerm } from "@/auth/permissions";
import { InvalidData, NotAllowed } from "@/core/error";
import {
	componentFilter,
	componentPK,
	componentResolveInput,
	componentSchema,
	componentWriteCreate,
	componentWriteUpdate,
	MAX_COMPONENT_SOURCE_BYTES,
	resolvedComponent,
} from "@/core/schemas/component";
import type { CourseRef } from "@/core/schemas/course";
import type { ServiceOptsWithoutTx } from "@/db/base-service";
import {
	checkExpectedUpdatedAt,
	checkVersion,
	guardedDelete,
	guardedUpdate,
	writeCache,
} from "@/db/conditional-write";
import { defineService, op } from "@/db/define-service";
import { assertBlobsMatch } from "@/services/attachment-files";
import {
	chooseServedBuild,
	componentSourceHash,
	type ServedBuildCandidate,
} from "@/services/component-source";
import { componentAssetBase, componentScriptUrl } from "@/urls";
import { sanitizeFilename } from "@/utils/filename";
import {
	type Prisma,
	type PrismaClient,
	type PrismaTx,
	prisma,
} from "../client";
import {
	courseRefWhere,
	ensureAllowed,
	invalidIfExists,
	valueOrNotAllowed,
	valueOrNotFound,
} from "../utils";
import type { AttachmentService } from "./attachment.service";

export type { ComponentId } from "@/core/schemas/base";

//
// Type definitions
//
export type Component = z.infer<typeof componentSchema>;
export type ComponentCreate = z.infer<typeof componentWriteCreate>;
export type ComponentFilter = z.infer<typeof componentFilter>;
export type ComponentPK = z.infer<typeof componentPK>;
export type ComponentUpdate = z.infer<typeof componentWriteUpdate>;
export type ComponentResolveInput = z.infer<typeof componentResolveInput>;
export type ResolvedComponent = z.infer<typeof resolvedComponent>;

type DbBuild = Prisma.ComponentBuildGetPayload<Record<never, never>>;

type DbComponent = Prisma.ComponentGetPayload<{
	include: typeof componentInclude;
}>;

/// The course shape the permission rules need, and the build the component serves.
const componentInclude = {
	course: {
		select: {
			id: true,
			instructor: { select: { username: true } },
			enrollments: {
				where: { status: "ACTIVE" as const },
				select: { username: true },
			},
		},
	},
	servedBuild: {
		select: { id: true, state: true, tag: true, scriptHash: true },
	},
} satisfies Prisma.ComponentInclude;

/// The CRUD shape of the component service.
type ComponentT = {
	entity: Component;
	pkFilter: ComponentPK;
	create: ComponentCreate;
	filter: ComponentFilter;
	update: ComponentUpdate;
};

/// The version of `codehood-components` that builds, `null` while none is installed.
let installedBuilder: string | null = null;

/**
 * Sets the version of `codehood-components` that builds run with, or `null`
 * when it is unavailable.
 *
 * The build loop calls it on startup. A write of a new source queues a build
 * for this version, and the read model shows that build.
 */
export function setInstalledBuilder(version: string | null): void {
	installedBuilder = version;
}

/// The version set by {@link setInstalledBuilder}.
export function getInstalledBuilder(): string | null {
	return installedBuilder;
}

/**
 * The component service of `client` (the shared client by default), storing
 * the bytes of a component's source through `attachment`.
 *
 * A write of a new source queues the build for the installed builder, shared
 * by every component with that source, and keeps serving the previous build
 * until the new one passes. Running the build is not this service's job.
 */
export function makeComponentService(
	attachment: AttachmentService,
	client: PrismaClient = prisma,
) {
	/// Checks the files of a write: bytes match their hashes, every hash is a
	/// blob, and the source stays within its size limit.
	async function prepareSource(
		tx: PrismaTx,
		files: ComponentCreate["files"],
		blobs: ComponentCreate["blobs"],
		opts: ServiceOptsWithoutTx,
	): Promise<ComponentCreate["files"]> {
		const sent = blobs ?? {};
		const byPath = Object.fromEntries(files.map((f) => [f.path, f.hash]));
		assertBlobsMatch(sent, byPath);
		await attachment.assertBlobsAvailable(byPath, sent, {
			tx,
			actor: opts.actor,
		});

		const stored = await tx.blob.findMany({
			where: {
				hash: { in: files.map((f) => f.hash).filter((h) => !(h in sent)) },
			},
			select: { hash: true, size: true },
		});
		const sizes = new Map(stored.map((b) => [b.hash, b.size]));
		let total = 0;
		for (const { hash } of files) {
			total += sent[hash]?.length ?? sizes.get(hash) ?? 0;
		}
		if (total > MAX_COMPONENT_SOURCE_BYTES) {
			const message = `The source is ${total} bytes: the limit is ${MAX_COMPONENT_SOURCE_BYTES}.`;
			throw new InvalidData(
				{ files: [{ code: "too-long", message }] },
				{ message },
			);
		}
		return sortFiles(files);
	}

	/// Makes the attachments of `COMPONENT` `id` exactly the blobs of `files`.
	async function attachSource(
		tx: PrismaTx,
		id: DbComponent["id"],
		files: ComponentCreate["files"],
		blobs: ComponentCreate["blobs"],
		opts: ServiceOptsWithoutTx,
	): Promise<void> {
		const owner = { type: "COMPONENT" as const, id };
		// The link name is the basename, which is all an attachment keeps.
		const unique = new Map(
			files.map((f) => [`${f.hash}\0${basename(f.path)}`, f]),
		);
		for (const { path, hash } of unique.values()) {
			await attachment.attachFiles(
				owner,
				{ [basename(path)]: hash },
				blobs ?? {},
				{ tx, actor: opts.actor },
			);
		}
		await attachment.detachExcept(
			owner,
			[...unique.values()].map(({ path, hash }) => ({
				hash,
				filename: sanitizeFilename(basename(path)),
			})),
			{ tx, actor: opts.actor },
		);
	}

	/// Queues (or finds) the build of `sourceHash` for the installed builder and
	/// points the component at the build the rule of {@link chooseServedBuild}
	/// picks. The served build is a cache, so the component keeps its version.
	async function syncServed(
		tx: PrismaTx,
		component: Pick<DbComponent, "id" | "sourceHash" | "servedBuild">,
	): Promise<void> {
		const current = await ensureBuild(tx, component.sourceHash);
		const served = chooseServedBuild(
			current,
			component.servedBuild as ServedBuildCandidate | null,
		);
		if ((component.servedBuild?.id ?? null) === served) return;
		await writeCache(
			tx,
			"component",
			{ id: component.id },
			{ servedBuildId: served },
		);
	}

	return defineService<ComponentT>()(() => {
		/**
		 * Creates a component from its source tree.
		 *
		 * Each file is a blob the server has or one sent in `blobs` under its
		 * sha-256; the bytes are charged to the actor's quota. A new source
		 * queues a build for the installed builder, unless that build exists.
		 *
		 * @throws {@link NotFound} If a file names a hash with no blob.
		 * @throws {@link InvalidData} If the slug is taken or the source is over its size limit.
		 */
		const create = op({
			args: [componentWriteCreate],
			returns: componentSchema,
			run: async (
				tx: PrismaTx,
				input: ComponentCreate,
				opts: ServiceOptsWithoutTx,
			): Promise<Component> => {
				const course = await courseInfo(tx, input.course, {
					actor: opts.actor,
					action: "component.create",
				});
				const files = await prepareSource(tx, input.files, input.blobs, opts);
				const row = await invalidIfExists(tx.component.create, {
					data: {
						courseId: course.id,
						slug: input.slug,
						sourceHash: componentSourceHash(files),
						files: JSON.stringify(files),
						...(input.rev != null && { rev: input.rev }),
					},
					include: componentInclude,
				});
				await attachSource(tx, row.id, files, input.blobs, opts);
				await syncServed(tx, row);
				return await reload(tx, row.id);
			},
		});

		/**
		 * Finds a component by id or by its `(course, slug)` natural key.
		 *
		 * Returns `null` if it does not exist.
		 *
		 * @throws {@link NotAllowed} If the actor may not write the course's contents.
		 */
		const findOne = op({
			transaction: false,
			args: [componentPK],
			returns: componentSchema.nullable(),
			run: async (
				tx: PrismaTx,
				filter: ComponentPK,
				opts: ServiceOptsWithoutTx,
			): Promise<Component | null> => {
				const row = await writableRow(tx, filter, opts, "component.read");
				return row && fromDb(row, (await buildsOf(tx, [row])).get(row.id));
			},
		});

		/**
		 * Lists the components of a course by slug.
		 *
		 * @throws {@link NotAllowed} If the actor may not write the course's contents.
		 */
		const findMany = op({
			transaction: false,
			args: [componentFilter],
			returns: componentSchema.array(),
			run: async (
				tx: PrismaTx,
				filter: ComponentFilter,
				opts: ServiceOptsWithoutTx,
			): Promise<Component[]> => {
				const course = await courseInfo(tx, filter.course, {
					actor: opts.actor,
					action: "component.read",
				});
				const rows = await tx.component.findMany({
					where: {
						courseId: course.id,
						...(filter.slugs && { slug: { in: filter.slugs } }),
					},
					include: componentInclude,
					orderBy: { slug: "asc" },
				});
				const builds = await buildsOf(tx, rows);
				return rows.map((row) => fromDb(row, builds.get(row.id)));
			},
		});

		/**
		 * Replaces the source tree and the revision marker of a component.
		 *
		 * A source with the hash the component already has writes nothing and
		 * queues no build.
		 *
		 * @throws {@link NotFound} If the component does not exist or a file names a hash with no blob.
		 * @throws {@link NotAllowed} If the actor may not write the course's contents.
		 */
		const update = op({
			args: [componentPK, componentWriteUpdate],
			returns: componentSchema,
			run: async (
				tx: PrismaTx,
				filter: ComponentPK,
				fields: ComponentUpdate,
				opts: ServiceOptsWithoutTx,
			): Promise<Component> => {
				const found = await writableRow(tx, filter, opts, "component.update");
				if (!found) checkExpectedUpdatedAt(null, opts.expectedUpdatedAt);
				const target = valueOrNotFound("component", found);
				// Before any blob is stored: a stale caller must not write blobs.
				await checkVersion(tx, "component", { id: target.id }, opts);

				const files = fields.files
					? await prepareSource(tx, fields.files, fields.blobs, opts)
					: undefined;
				const sourceHash = files && componentSourceHash(files);
				const sourceChanged =
					sourceHash !== undefined && sourceHash !== target.sourceHash;
				const revChanged =
					fields.rev !== undefined && fields.rev !== target.rev;

				let row = target;
				if (sourceChanged || revChanged) {
					row = await guardedUpdate(
						tx,
						"component",
						{ id: target.id },
						{
							...(sourceChanged && {
								sourceHash,
								files: JSON.stringify(files),
							}),
							rev: fields.rev,
						},
						opts,
						{ include: componentInclude },
					);
				}
				if (sourceChanged && files) {
					await attachSource(tx, row.id, files, fields.blobs, opts);
				}
				await syncServed(tx, row);
				return await reload(tx, row.id);
			},
		});

		/**
		 * Upserts a component keyed on `{course, slug}`.
		 *
		 * PUT semantics: gated on `course.update-contents` whether creating or updating.
		 */
		const upsert = op({
			args: [componentWriteCreate],
			returns: componentSchema,
			run: async (
				tx: PrismaTx,
				input: ComponentCreate,
				opts: ServiceOptsWithoutTx,
			): Promise<Component> => {
				const pk = {
					course: input.course,
					slug: input.slug,
				} satisfies ComponentPK;
				let existing: DbComponent | null;
				try {
					existing = await writableRow(tx, pk, opts, "component.create");
				} catch (error) {
					throw error instanceof NotAllowed
						? error.as("component.create")
						: error;
				}
				if (!existing) {
					checkExpectedUpdatedAt(null, opts.expectedUpdatedAt);
					return create(tx, input, opts);
				}
				const { course: _course, slug: _slug, ...fields } = input;
				return update(tx, pk, fields, opts);
			},
		});

		/**
		 * Removes a component and releases the blobs of its source.
		 *
		 * Idempotent: a component that is already gone is not an error. Its
		 * builds stay until the garbage collector finds no component with that
		 * source.
		 *
		 * @throws {@link NotAllowed} If the actor may not write the course's contents.
		 */
		const remove = op({
			args: [componentPK],
			run: async (
				tx: PrismaTx,
				filter: ComponentPK,
				opts: ServiceOptsWithoutTx,
			): Promise<void> => {
				const current = await writableRow(tx, filter, opts, "component.delete");
				if (!current) {
					checkExpectedUpdatedAt(null, opts.expectedUpdatedAt);
					return;
				}
				await guardedDelete(tx, "component", { id: current.id }, opts);
				await attachment.detach("COMPONENT", current.id, {
					tx,
					actor: SYSTEM,
				});
			},
		});

		/**
		 * What a page does with each component name of a course.
		 *
		 * For anyone who can read the course's contents: `ready` with the tag
		 * and URLs of the served build; otherwise `pending` (not built yet) or
		 * `failed` for who can write the course, and `unknown` for the rest. A
		 * name with no component is `unknown` for everyone.
		 *
		 * @throws {@link NotAllowed} If the actor may not read the course's contents.
		 */
		const resolve = op({
			transaction: false,
			args: [componentResolveInput],
			returns: z.map(z.string(), resolvedComponent),
			run: async (
				tx: PrismaTx,
				input: ComponentResolveInput,
				opts: ServiceOptsWithoutTx,
			): Promise<Map<string, ResolvedComponent>> => {
				const course = await courseInfo(tx, input.course, {
					actor: opts.actor,
					action: "component.read",
					perms: "read",
				});
				const canWrite = hasPerm(opts.actor, "course.update-contents", course);
				const names = [...new Set(input.names)];
				const rows =
					names.length === 0
						? []
						: await tx.component.findMany({
								where: { courseId: course.id, slug: { in: names } },
								include: componentInclude,
							});
				const bySlug = new Map(rows.map((row) => [row.slug, row]));
				const builds = canWrite ? await buildsOf(tx, rows) : new Map();

				const result = new Map<string, ResolvedComponent>();
				for (const name of names) {
					const row = bySlug.get(name);
					const served = row?.servedBuild;
					if (served?.state === "OK" && served.tag && served.scriptHash) {
						result.set(name, {
							kind: "ready",
							tag: served.tag,
							scriptUrl: componentScriptUrl(served.scriptHash),
							assetBase: componentAssetBase(served.scriptHash),
						});
					} else if (row && canWrite) {
						const failed = builds.get(row.id)?.state === "FAILED";
						result.set(name, { kind: failed ? "failed" : "pending" });
					} else {
						result.set(name, { kind: "unknown" });
					}
				}
				return result;
			},
		});

		return {
			create,
			findOne,
			findMany,
			update,
			upsert,
			delete: remove,
			resolve,
		};
	})(client);
}

/** The component service, as built by {@link makeComponentService}. */
export type ComponentService = ReturnType<typeof makeComponentService>;

// Private utilities -------------------------------------------------------

/// The last segment of a source path.
function basename(path: string): string {
	return path.slice(path.lastIndexOf("/") + 1);
}

/// `files` sorted by path, the order the column and the source hash use.
function sortFiles<F extends { path: string }>(files: readonly F[]): F[] {
	return [...files].sort((a, b) =>
		a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
	);
}

/// The build of `sourceHash` by the installed builder, queued if it does not exist; `null` when no builder is installed.
async function ensureBuild(
	tx: PrismaTx,
	sourceHash: string,
): Promise<ServedBuildCandidate | null> {
	if (installedBuilder === null) return null;
	return tx.componentBuild.upsert({
		where: { sourceHash_builder: { sourceHash, builder: installedBuilder } },
		create: { sourceHash, builder: installedBuilder },
		update: {},
		select: { id: true, state: true },
	});
}

/// The builds of the installed builder for the sources of `rows`, by component id.
async function buildsOf(
	tx: PrismaTx,
	rows: Pick<DbComponent, "id" | "sourceHash">[],
): Promise<Map<number, DbBuild>> {
	const found = new Map<number, DbBuild>();
	if (installedBuilder === null || rows.length === 0) return found;
	const builds = await tx.componentBuild.findMany({
		where: {
			builder: installedBuilder,
			sourceHash: { in: [...new Set(rows.map((r) => r.sourceHash))] },
		},
	});
	const bySource = new Map(builds.map((b) => [b.sourceHash, b]));
	for (const row of rows) {
		const build = bySource.get(row.sourceHash);
		if (build) found.set(row.id, build);
	}
	return found;
}

/// The public component `id`, read back after the writes of an operation.
async function reload(tx: PrismaTx, id: DbComponent["id"]): Promise<Component> {
	const row = await tx.component.findUniqueOrThrow({
		where: { id },
		include: componentInclude,
	});
	return fromDb(row, (await buildsOf(tx, [row])).get(row.id));
}

/// The row `filter` names, or `null`, refusing an actor who may not write its course's contents.
async function writableRow(
	tx: PrismaTx,
	filter: ComponentPK,
	opts: ServiceOptsWithoutTx,
	action:
		| "component.read"
		| "component.create"
		| "component.update"
		| "component.delete",
): Promise<DbComponent | null> {
	let row: DbComponent | null;
	if ("id" in filter) {
		row = await tx.component.findUnique({
			where: { id: filter.id },
			include: componentInclude,
		});
	} else {
		const course = await courseInfo(tx, filter.course, {
			actor: opts.actor,
			action,
		});
		row = await tx.component.findUnique({
			where: { courseId_slug: { courseId: course.id, slug: filter.slug } },
			include: componentInclude,
		});
	}
	if (row) {
		ensureAllowed({
			value: row.course,
			action,
			pred: (course) => hasPerm(opts.actor, "course.update-contents", course),
		});
	}
	return row;
}

/// The course `ref` names, requiring that the actor can write its contents, or read them with `perms: "read"`.
async function courseInfo(
	tx: PrismaTx,
	ref: CourseRef,
	check: {
		actor: ServiceOptsWithoutTx["actor"];
		action:
			| "component.read"
			| "component.create"
			| "component.update"
			| "component.delete";
		perms?: "read" | "write";
	},
) {
	const course = valueOrNotFound(
		"course",
		await tx.course.findUnique({
			where: courseRefWhere(ref),
			select: {
				id: true,
				instructor: { select: { username: true } },
				enrollments: {
					where: { status: "ACTIVE" as const },
					select: { username: true },
				},
			},
		}),
	);
	const perm =
		check.perms === "read" ? "course.read-contents" : "course.update-contents";
	return valueOrNotAllowed(check.action, course, (c) =>
		hasPerm(check.actor, perm, c),
	);
}

/// The public shape of `row`, with the build of the installed builder if any.
function fromDb(row: DbComponent, build?: DbBuild | null): Component {
	return {
		id: row.id,
		courseId: row.courseId,
		slug: row.slug,
		sourceHash: row.sourceHash,
		files: JSON.parse(row.files) as Component["files"],
		rev: row.rev,
		build: build
			? {
					state: build.state,
					builder: build.builder,
					tag: build.tag,
					log: build.log,
					finishedAt: build.finishedAt,
				}
			: null,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}
