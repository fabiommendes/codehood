/**
 * The queue of component builds: claiming the oldest queued build, storing
 * the result of a run, and choosing the build each component serves.
 *
 * Running a build is not this service's job (see `component-build-loop.ts`).
 * Every operation is for the server itself, so it refuses any actor but
 * `SYSTEM` and the admins.
 */

import { ensurePerm } from "@/auth/permissions";
import type { ComponentBuildId } from "@/core/schemas/base";
import { componentFiles } from "@/core/schemas/component";
import type { CourseRef } from "@/core/schemas/course";
import type { ServiceOptsWithoutTx } from "@/db/base-service";
import { writeCache } from "@/db/conditional-write";
import { defineService, op } from "@/db/define-service";
import {
	type ComponentSourceFile,
	chooseServedBuild,
	type ServedBuildCandidate,
} from "@/services/component-source";
import { type PrismaClient, type PrismaTx, prisma } from "../client";
import { courseRefMatch } from "../utils";
import type { AttachmentService } from "./attachment.service";
import { getInstalledBuilder } from "./component.service";

/// The most a build's log keeps, in bytes of text.
export const BUILD_LOG_LIMIT = 64 * 1024;

/** A build taken from the queue, with what is needed to run it. */
export interface ClaimedBuild {
	id: ComponentBuildId;
	sourceHash: string;
	builder: string;
	/// The source tree, the same for every component with `sourceHash`.
	files: ComponentSourceFile[];
	/// The distinct slugs of the components that have this source.
	slugs: string[];
}

/** One file of a build's artifact, by its path inside the artifact. */
export interface ArtifactFile {
	path: string;
	hash: string;
	bytes: number;
}

/** What a run came to, to be stored. */
export type BuildResult =
	| {
			kind: "ok";
			tag: string;
			scriptHash: string;
			files: ArtifactFile[];
			log: string;
	  }
	| { kind: "failed"; log: string };

/// The text of a log kept at its limit.
function cutLog(log: string): string {
	return log.length > BUILD_LOG_LIMIT ? log.slice(0, BUILD_LOG_LIMIT) : log;
}

/**
 * The build queue service of `client` (the shared client by default),
 * attaching the files of an artifact through `attachment`.
 */
export function makeComponentBuildService(
	attachment: AttachmentService,
	client: PrismaClient = prisma,
) {
	return defineService()(() => {
		/**
		 * Takes the oldest queued build of the installed builder and marks it running.
		 *
		 * A queued build with no component of that source is dropped on the
		 * way. Returns `null` when nothing is queued or no builder is installed.
		 */
		const claimNext = op({
			run: async (
				tx: PrismaTx,
				opts: ServiceOptsWithoutTx,
			): Promise<ClaimedBuild | null> => {
				ensurePerm(opts.actor, "system.manage");
				const builder = getInstalledBuilder();
				if (builder === null) return null;
				for (;;) {
					const next = await tx.componentBuild.findFirst({
						where: { state: "QUEUED", builder },
						orderBy: [{ createdAt: "asc" }, { id: "asc" }],
					});
					if (!next) return null;
					const holders = await tx.component.findMany({
						where: { sourceHash: next.sourceHash },
						select: { files: true, slug: true },
					});
					const first = holders[0];
					if (!first) {
						await tx.componentBuild.deleteMany({
							where: { id: next.id, servedBy: { none: {} } },
						});
						continue;
					}
					const claimed = await tx.componentBuild.updateMany({
						where: { id: next.id, state: "QUEUED" },
						data: { state: "RUNNING", startedAt: new Date() },
					});
					if (claimed.count === 0) continue;
					return {
						id: next.id,
						sourceHash: next.sourceHash,
						builder: next.builder,
						files: componentFiles.parse(JSON.parse(first.files)),
						slugs: [...new Set(holders.map((h) => h.slug))].sort(),
					};
				}
			},
		});

		/**
		 * Stores the result of running build `id` and points every component of
		 * its source at the build the rule of {@link chooseServedBuild} picks.
		 *
		 * The blobs of `result.files` must already exist. A build that is no
		 * longer running (collected, or taken back to the queue) is left alone,
		 * and so is one whose source no component has any more, which is
		 * dropped. Returns what happened.
		 */
		const complete = op({
			run: async (
				tx: PrismaTx,
				id: ComponentBuildId,
				result: BuildResult,
				opts: ServiceOptsWithoutTx,
			): Promise<"stored" | "discarded"> => {
				ensurePerm(opts.actor, "system.manage");
				const build = await tx.componentBuild.findUnique({ where: { id } });
				if (build?.state !== "RUNNING") return "discarded";
				const holders = await tx.component.count({
					where: { sourceHash: build.sourceHash },
				});
				if (holders === 0) {
					await tx.componentBuild.deleteMany({
						where: { id, servedBy: { none: {} } },
					});
					return "discarded";
				}
				await tx.componentBuild.update({
					where: { id },
					data:
						result.kind === "ok"
							? {
									state: "OK",
									tag: result.tag,
									scriptHash: result.scriptHash,
									files: JSON.stringify(result.files),
									log: cutLog(result.log),
									finishedAt: new Date(),
								}
							: {
									state: "FAILED",
									tag: null,
									scriptHash: null,
									files: null,
									log: cutLog(result.log),
									finishedAt: new Date(),
								},
				});
				if (result.kind === "ok") {
					for (const file of result.files) {
						await attachment.attach(
							{
								hash: file.hash,
								filename: basename(file.path),
								attachedTo: { type: "COMPONENT_BUILD", id },
							},
							{ tx, actor: opts.actor },
						);
					}
				}
				await recomputeServed(tx, build.sourceHash);
				return "stored";
			},
		});

		/**
		 * Puts build `id` back in the queue, for a run that could not happen.
		 *
		 * Does nothing to a build that is not running.
		 */
		const requeue = op({
			run: async (
				tx: PrismaTx,
				id: ComponentBuildId,
				opts: ServiceOptsWithoutTx,
			): Promise<void> => {
				ensurePerm(opts.actor, "system.manage");
				await tx.componentBuild.updateMany({
					where: { id, state: "RUNNING" },
					data: { state: "QUEUED", startedAt: null },
				});
			},
		});

		/**
		 * Puts every running build back in the queue: the server that was
		 * running them is gone. Returns how many.
		 */
		const recoverInterrupted = op({
			run: async (
				tx: PrismaTx,
				opts: ServiceOptsWithoutTx,
			): Promise<number> => {
				ensurePerm(opts.actor, "system.manage");
				const { count } = await tx.componentBuild.updateMany({
					where: { state: "RUNNING" },
					data: { state: "QUEUED", startedAt: null },
				});
				return count;
			},
		});

		/**
		 * Queues a build by `builder` for every source of a component that has none.
		 *
		 * Builds that are waiting for another builder are dropped, since no
		 * server runs them any more, and the components are pointed again at
		 * the build their rule picks. Returns how many builds it queued.
		 */
		const ensureCurrent = op({
			run: async (
				tx: PrismaTx,
				builder: string,
				opts: ServiceOptsWithoutTx,
			): Promise<number> => {
				ensurePerm(opts.actor, "system.manage");
				await tx.componentBuild.deleteMany({
					where: {
						builder: { not: builder },
						state: { in: ["QUEUED", "RUNNING"] },
					},
				});
				const sources = await tx.component.findMany({
					select: { sourceHash: true },
					distinct: ["sourceHash"],
				});
				const built = new Set(
					(
						await tx.componentBuild.findMany({
							where: { builder },
							select: { sourceHash: true },
						})
					).map((b) => b.sourceHash),
				);
				let queued = 0;
				for (const { sourceHash } of sources) {
					if (built.has(sourceHash)) continue;
					await tx.componentBuild.create({ data: { sourceHash, builder } });
					queued++;
				}
				await recomputeServed(tx);
				return queued;
			},
		});

		/**
		 * Queues again the failed builds of the installed builder, of one course or of all.
		 *
		 * Returns how many it queued.
		 */
		const requeueFailed = op({
			run: async (
				tx: PrismaTx,
				filter: { course?: CourseRef },
				opts: ServiceOptsWithoutTx,
			): Promise<number> => {
				ensurePerm(opts.actor, "system.manage");
				const builder = getInstalledBuilder();
				if (builder === null) return 0;
				const sources = filter.course
					? (
							await tx.component.findMany({
								where: { course: courseRefMatch(filter.course) },
								select: { sourceHash: true },
							})
						).map((c) => c.sourceHash)
					: undefined;
				const { count } = await tx.componentBuild.updateMany({
					where: {
						state: "FAILED",
						builder,
						...(sources && { sourceHash: { in: sources } }),
					},
					data: { state: "QUEUED", startedAt: null, finishedAt: null },
				});
				return count;
			},
		});

		return {
			claimNext,
			complete,
			requeue,
			recoverInterrupted,
			ensureCurrent,
			requeueFailed,
		};
	})(client);
}

/** The build queue service, as built by {@link makeComponentBuildService}. */
export type ComponentBuildService = ReturnType<
	typeof makeComponentBuildService
>;

// Private utilities -------------------------------------------------------

/// The last segment of an artifact path.
function basename(file: string): string {
	return file.slice(file.lastIndexOf("/") + 1);
}

/// Points the components of `sourceHash` (all of them when omitted) at the build the rule of {@link chooseServedBuild} picks.
async function recomputeServed(
	tx: PrismaTx,
	sourceHash?: string,
): Promise<void> {
	const builder = getInstalledBuilder();
	const components = await tx.component.findMany({
		where: sourceHash === undefined ? {} : { sourceHash },
		select: {
			id: true,
			sourceHash: true,
			servedBuild: { select: { id: true, state: true } },
		},
	});
	const current = new Map<string, ServedBuildCandidate>();
	if (builder !== null && components.length > 0) {
		const builds = await tx.componentBuild.findMany({
			where: {
				builder,
				sourceHash: { in: [...new Set(components.map((c) => c.sourceHash))] },
			},
			select: { id: true, sourceHash: true, state: true },
		});
		for (const build of builds) current.set(build.sourceHash, build);
	}
	for (const component of components) {
		const served = chooseServedBuild(
			current.get(component.sourceHash) ?? null,
			component.servedBuild,
		);
		if ((component.servedBuild?.id ?? null) === served) continue;
		await writeCache(
			tx,
			"component",
			{ id: component.id },
			{ servedBuildId: served },
		);
	}
}
