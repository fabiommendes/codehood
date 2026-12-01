import type { ZodObject } from "astro:schema";
import { type ZodType, z } from "zod";
import type { UserActor } from "@/auth/actor";
import {
	ImproperBehavior,
	InvalidData,
	type JSONValue,
	NotFound,
} from "@/core/error";
import { type Page, pageOf, pageParams } from "@/core/schemas/page";
import type {
	Create,
	Delete,
	FindMany,
	FindOne,
	FindPage,
	Update,
	Upsert,
} from "@/db/base-service";
import { prisma } from "@/db/client";
import { courseRefWhere, valueOrNotFound } from "@/db/utils";
import { m } from "@/i18n";
import { parseCourseParams } from "@/urls";
import { coerceForSchema } from "@/utils/query-coerce";
import { slugify } from "@/utils/slugify";
import { declaresUpdatedAt, type Precondition } from "./conditional";
import { DELETE, GET, PATCH, POST, PUT } from "./route";

export type CrudRouteOptions<
	EntityT,
	CreateT,
	FilterT,
	KeyT,
	UpdateT,
	ScopeT,
	CreateExtra = Record<string, unknown>,
> = {
	/**
	 * The dynamic part of the path that addresses one entity. Defaults to `/[id]`,
	 * but can be overridden to implement natural keys or other schemes.
	 */
	keySegment?: string;

	/**
	 * Turns the dynamic segments into the primary-key filter the service wants.
	 */
	parseKeyParams?: (params: Record<string, string>) => KeyT;

	/// Get additional parameters to include when creating or upserting an entity from the path.
	parseCreateParams?: (params: Record<string, string>) => CreateExtra;

	/// Turns the dynamic segments of a scoped collection path to.
	/// Useful for scoping list views to a parent resource.
	parseListParams?: (params: Record<string, string>) => Record<string, unknown>;

	/// Reused by Filter, Create and Upsert
	parseScopeParams?: (params: Record<string, string>) => CreateExtra;

	name: string;
	plural?: string;

	entity: ZodType<EntityT>;
	create: ZodType<CreateT> | null;
	/// `false` withholds the `PUT` route; by default an upsert is generated
	/// and takes the same body as `create`.
	upsert?: false;
	update: ZodType<UpdateT> | null;

	/// Filter type for list views
	filter: ZodType<FilterT> | null;
	scope?: (ZodType<ScopeT> & ZodObject) | null;

	/// Natural key or primary key for the entity.
	key: ZodType<KeyT> | null;

	/**
	 * Extra fields a single-item `GET` reads from the query string and merges
	 * into the key parsed from the path — e.g. a `public` flag that forces the
	 * restricted view even for an actor who could see more. `null` (the
	 * default) means the query string carries nothing for `findOne`.
	 */
	findOneQuery?: ZodType<Record<string, unknown>> | null;

	tags: string[];

	errors?: {
		[status: number]: { description: string; schema: ZodType<unknown> };
	};

	skipDelete?: boolean;
	skipFindOne?: boolean;

	/**
	 * Lets create, upsert and update also take a multipart body (see
	 * `readJsonMultipart`), and puts the file parts in the parsed body before
	 * the service sees it.
	 *
	 * `files` holds the bytes by sha-256, already checked against it.
	 */
	withFiles?: <B>(body: B, files: Record<string, Buffer>) => B;

	service: FindOne<KeyT, EntityT> &
		FindMany<FilterT & ScopeT, EntityT> &
		Partial<FindPage<FilterT & ScopeT, EntityT>> &
		Create<CreateT & CreateExtra, EntityT> &
		Update<KeyT, UpdateT, EntityT> &
		Delete<KeyT> &
		Upsert<CreateT & CreateExtra, EntityT>;
};

/**
 * RESTful CRUD interface.
 *
 * It receives a complex options object that specifies how the CRUD api endpoints
 * are built.
 *
 * Important notes:
 * 	- Define the entity, create, upsert, update and filter schemas. Thoese
 *    schemas can be subtypes of the underlying model.
 *  - The key schema usually maps to a subtype of entityPK schema that uses
 *    Natural Keys.
 *  - When using natural keys, you often need to set `parseKey` to read the
 *    path segments and return the expected natural key. `parseKey` is used
 *    by the findOne, update and delete operations.
 *
 */
// r2: adr-0007
export function CRUD<
	Entity,
	CreateSchema extends ZodType | null,
	Filter,
	Key,
	UpdateSchema extends ZodType | null,
	Scope,
	CreateExtra,
	UpsertFlag extends false | undefined = undefined,
	SkipDelete extends boolean | undefined = undefined,
>(
	path: `/api/${string}`,
	options: CrudOptions<
		Entity,
		CreateSchema,
		Filter,
		Key,
		UpdateSchema,
		Scope,
		CreateExtra,
		UpsertFlag,
		SkipDelete
	>,
) {
	// `create: null` withholds every route that would call `create` or
	// `upsert`, and `update: null` the one that would call `update`, so the
	// service only needs an operation when a route calls it. The cast drops
	// that conditional typing of `service`: `CRUDApi.generate` only builds a
	// route when its schema is set (`has`), so it never calls an operation
	// that `CrudOptions` left out.
	const api = new CRUDApi(
		path,
		options as unknown as CrudRouteOptions<
			Entity,
			OutputOf<CreateSchema>,
			Filter,
			Key,
			OutputOf<UpdateSchema>,
			Scope,
			CreateExtra
		>,
	);
	return api.generate();
}

/// The output type of a body schema, `never` when the route has none.
type OutputOf<Schema> = Schema extends ZodType<infer T> ? T : never;

/// The options `CRUD()` takes. The service only needs the operations the
/// routes call: `create: null` drops `create` and `upsert`, `upsert: false`
/// drops `upsert`, `skipDelete: true` drops `delete`, and `update: null` drops
/// `update`.
type CrudOptions<
	EntityT,
	CreateSchema extends ZodType | null,
	FilterT,
	KeyT,
	UpdateSchema extends ZodType | null,
	ScopeT,
	CreateExtra,
	UpsertFlag extends false | undefined = undefined,
	SkipDelete extends boolean | undefined = undefined,
> = Omit<
	CrudRouteOptions<
		EntityT,
		OutputOf<CreateSchema>,
		FilterT,
		KeyT,
		OutputOf<UpdateSchema>,
		ScopeT,
		CreateExtra
	>,
	"create" | "update" | "service" | "upsert" | "skipDelete"
> & {
	skipDelete?: SkipDelete;
	create: CreateSchema;
	update: UpdateSchema;
	upsert?: UpsertFlag;
	service: FindOne<KeyT, EntityT> &
		FindMany<FilterT & ScopeT, EntityT> &
		Partial<FindPage<FilterT & ScopeT, EntityT>> &
		([SkipDelete] extends [true] ? unknown : Delete<KeyT>) &
		// Not distributed over `ZodX | null`, and `CreateExtra` comes from the
		// path parsers only, never inferred from the service it should check.
		([UpdateSchema] extends [null]
			? unknown
			: Update<KeyT, OutputOf<UpdateSchema>, EntityT>) &
		([CreateSchema] extends [null]
			? unknown
			: Create<OutputOf<CreateSchema> & NoInfer<CreateExtra>, EntityT> &
					([UpsertFlag] extends [false]
						? unknown
						: Upsert<OutputOf<CreateSchema> & NoInfer<CreateExtra>, EntityT>));
};

class CRUDApi<Entity, Create, Filter, Key, Update, Scope, CreateExtra> {
	path: string;
	options: CrudRouteOptions<
		Entity,
		Create,
		Filter,
		Key,
		Update,
		Scope,
		CreateExtra
	>;
	private name: string;
	private namePlural: string;
	private slug: string;
	private slugTitle: string;
	private pathWithKey: string;
	private has: { [key: string]: true | undefined };
	private filterSchema: ZodType<Filter & Scope> | null;
	/// The query string of the list: the filter, and `limit` and `after` when the service pages.
	private querySchema: ZodType<Filter> | null;
	/// Whether the service answers the list one page at a time.
	private paged: boolean;
	/// Whether the entity has an `updatedAt`: its single-row routes then read
	/// `If-Match`/`If-None-Match` and answer an `ETag` (ADR 0013).
	private versioned: boolean;

	// Properties
	get service() {
		return this.options.service;
	}

	constructor(
		path: string,
		options: CrudRouteOptions<
			Entity,
			Create,
			Filter,
			Key,
			Update,
			Scope,
			CreateExtra
		>,
	) {
		this.path = path;
		this.options = options;

		this.name = options.name;
		this.namePlural = options.plural ?? `${this.name}s`;

		this.slug = slugify(this.name);
		this.slugTitle = this.slug?.charAt(0).toUpperCase() + this.slug?.slice(1);

		// By default a resource is addressed by a single `[id]` segment
		const itemPath = options.keySegment ?? "/[id]";
		this.pathWithKey = `${path}${itemPath}`;

		// Declare if methods exist
		this.has = {
			create: this.options.create !== null || undefined,
			findOne: !this.options.skipFindOne || undefined,
			findMany: this.options.filter !== null || undefined,
			upsert:
				(this.options.upsert !== false &&
					this.options.create !== null &&
					this.options.update !== null) ||
				undefined,
			update: this.options.update !== null || undefined,
			delete: !this.options.skipDelete || undefined,
		};

		// Create schemas merging the scoped data in the URL with the
		// additional data required by the schema
		const { filter, scope } = this.options;
		this.paged = typeof this.options.service.findPage === "function";
		const query =
			filter && this.paged
				? objectSchema(filter, "filter").extend(pageParams.shape)
				: filter;
		// `extend` builds a schema whose output TypeScript cannot tie back to
		// `Filter`: it is `Filter` plus the page parameters, and then the scope.
		this.querySchema = query as ZodType<Filter> | null;
		this.filterSchema = (
			query && scope ? objectSchema(query, "filter").extend(scope.shape) : query
		) as ZodType<Filter & Scope> | null;
		this.versioned = declaresUpdatedAt(options.entity);
	}

	/**
	 * Parse url + query parameters to a primary key of type `Key`.
	 */
	parseKey(params: Record<string, string>): Key {
		if (this.options.parseKeyParams) return this.options.parseKeyParams(params);

		if (this.options.key === null) throw new ImproperBehavior();

		const validated = this.options.key.safeParse(
			coerceForSchema(this.options.key, params),
		);

		if (validated.error)
			throw InvalidData.fromZodError(validated.error, params);

		return validated.data;
	}

	/**
	 * We try options in the order:
	 *
	 * - parseFilterParams
	 * - parseScopedParams
	 * - empty object
	 */
	parseListUrlParams(params: Record<string, string>): Record<string, unknown> {
		return (
			this.options?.parseListParams?.(params) ??
			this.options?.parseScopeParams?.(params) ??
			{}
		);
	}

	/**
	 * We try options in the order:
	 *
	 * - parseCreateParams
	 * - parseScopedParams
	 * - empty object
	 */
	parseCreateUrlParams(
		params: Record<string, string>,
	): Record<string, unknown> {
		return (
			this.options?.parseCreateParams?.(params) ??
			this.options?.parseScopeParams?.(params) ??
			{}
		);
	}

	/// The `errors` route option of `_method`, spread into its options.
	errors(_method: string) {
		// TODO: insert errors for different methods, if needed
		const { errors } = this.options;
		return errors !== undefined ? { errors } : {};
	}

	/**
	 * Generate all API methods and return the corresponding route handlers.
	 */
	generate() {
		const self = this;

		return {
			__factory: this,

			create:
				this.options.create &&
				POST(this.path, {
					operationId: this.operationId("create"),
					in: this.options.create.openapi(`${this.name}Create`),
					inMultipart: this.inMultipart,
					out: this.options.entity.openapi(this.name),
					summary: `Creates a new ${this.name}.`,
					tags: this.options.tags,
					...this.errors("create"),
					handler({ actor, body, params, files }) {
						return self.createHandler({
							actor,
							body: self.withFiles(body, files),
							params,
						});
					},
				}),

			findOne:
				this.has.findOne &&
				GET(this.pathWithKey, {
					operationId: this.operationId("read"),
					...(this.options.findOneQuery && { in: this.options.findOneQuery }),
					out: this.options.entity,
					summary: `Find a single ${this.name}.`,
					tags: this.options.tags,
					...this.errors("read"),
					versioned: this.versioned,
					handler: async ({ actor, body, params }) => {
						return self.findOneHandler({ actor, params, query: body });
					},
				}),

			findMany:
				this.options.filter &&
				GET(this.path, {
					operationId: this.operationId("list"),
					...(this.querySchema && { in: this.querySchema }),
					out: pageOf(this.options.entity),
					summary: `Find multiple ${this.namePlural}.`,
					tags: this.options.tags,
					...this.errors("list"),
					handler: async ({ actor, body, params }) => {
						return self.findManyHandler({
							actor,
							body,
							params,
						});
					},
				}),

			update:
				this.options.update &&
				PATCH(this.pathWithKey, {
					operationId: this.operationId("update"),
					in: this.options.update,
					inMultipart: this.inMultipart,
					out: this.options.entity,
					summary: `Update a single ${this.name}.`,
					tags: this.options.tags,
					...this.errors("update"),
					versioned: this.versioned,
					handler: async ({ actor, body, params, files, precondition }) => {
						return self.updateHandler({
							actor,
							body: self.withFiles(body, files),
							params,
							precondition,
						});
					},
				}),

			upsert:
				this.has.upsert &&
				PUT(this.path, {
					operationId: this.operationId("upsert"),
					in: this.options.create as ZodType<Create>,
					inMultipart: this.inMultipart,
					out: this.options.entity,
					summary: `Upsert a single ${this.name}. Creates if it does not exist, update otherwise.`,
					tags: this.options.tags,
					...this.errors("upsert"),
					versioned: this.versioned,
					handler: async ({ actor, body, params, files, precondition }) => {
						return self.upsertHandler({
							actor,
							body: self.withFiles(body, files),
							params,
							precondition,
						});
					},
				}),

			delete:
				this.has.delete &&
				DELETE(this.pathWithKey, {
					operationId: this.operationId("delete"),
					out: z
						.object({
							success: z.boolean(),
							message: z.string(),
							deleted: z.boolean(),
						})
						.openapi("Deleted"),
					summary: `Delete a single ${this.name} by primary key.`,
					tags: this.options.tags,
					...this.errors("delete"),
					versioned: this.versioned,
					handler: async ({ actor, params, precondition }) => {
						return self.deleteHandler({ actor, params, precondition });
					},
				}),
		};
	}

	/**
	 * Handler method for the create method.
	 */
	async createHandler(args: {
		actor: UserActor;
		body: Partial<Create>;
		params: Record<string, string>;
	}): Promise<Entity> {
		const { actor, body, params } = args;
		const extra = this.parseCreateUrlParams(params);

		// Merge the request body with any extra fields derived from the route parameters.
		const input = { ...body, ...extra } as Create & CreateExtra;
		return this.service.create(input, { actor });
	}

	/**
	 * Handler method for the findOne method.
	 */
	async findOneHandler(args: {
		actor: UserActor;
		params: Record<string, string>;
		query?: Record<string, unknown>;
	}): Promise<Entity | null> {
		const { actor, params, query } = args;

		const key = { ...this.parseKey(params), ...query };
		const found = await this.service.findOne(key, { actor });

		// Service returns null when we should throw a 404.
		if (!found) throw new NotFound(this.slug, { context: key as JSONValue });

		return found;
	}

	/**
	 * Handle the findMany method.
	 *
	 * - body => the query params passed in the URL
	 * - params => extra params parsed from url fragments.
	 */
	async findManyHandler(args: {
		actor: UserActor;
		body: Filter;
		params: Record<string, string>;
	}): Promise<Page<Entity>> {
		const { actor, body, params } = args;

		const fromUrl = this.parseListUrlParams(params);
		const rawFilter = { ...body, ...fromUrl };

		if (this.filterSchema === null)
			throw new ImproperBehavior(
				"this should never be called if filter is not set",
			);

		const validated = InvalidData.zodValidate(
			this.filterSchema.safeParse(rawFilter),
		);

		// The query schema leaves out what the path already fixes (the parent
		// of a nested collection), so parsing drops it: put it back.
		const filter = { ...fromUrl, ...validated };
		if (this.service.findPage) return this.service.findPage(filter, { actor });
		return {
			items: await this.service.findMany(filter, { actor }),
			next: null,
			prev: null,
		};
	}

	/**
	 * Handle the update method.
	 */
	async updateHandler(args: {
		actor: UserActor;
		body: Update;
		params: Record<string, string>;
		precondition?: Precondition;
	}): Promise<Entity> {
		const { actor, body, params, precondition } = args;

		const key = this.parseKey(params);
		return this.service.update(key, body as Update, {
			actor,
			...precondition,
		});
	}

	/**
	 * Handle the delete method.
	 */
	async deleteHandler(args: {
		actor: UserActor;
		params: Record<string, string>;
		precondition?: Precondition;
	}): Promise<{ success: boolean; message: string; deleted: boolean }> {
		const { actor, params, precondition } = args;
		const key = this.parseKey(params);
		let deleted = true;
		let message = m.errors_deleted_successfully({ name: this.name });

		try {
			await this.service.delete(key, { actor, ...precondition });
		} catch (error) {
			if (error instanceof NotFound) {
				await this.assertScopeExists(params);
				deleted = false;
				message = m.errors_not_present({ name: this.name });
			} else throw error;
		}

		return {
			success: true,
			message,
			deleted,
		};
	}

	/// Throws `NotFound` when the route lives under a course that does not
	/// exist, so a missing parent is not mistaken for a missing entity.
	private async assertScopeExists(
		params: Record<string, string>,
	): Promise<void> {
		if (!this.path.startsWith("/api/course/[discipline]/[course]/")) return;
		valueOrNotFound(
			"course",
			await prisma.course.findUnique({
				where: courseRefWhere(parseCourseParams(params)),
				select: { id: true },
			}),
		);
	}

	/**
	 * Handle the upsert method.
	 */
	async upsertHandler(args: {
		actor: UserActor;
		body: Create;
		params: Record<string, string>;
		precondition?: Precondition;
	}): Promise<Entity> {
		const { actor, body, params, precondition } = args;
		const extra = this.parseCreateUrlParams(params);

		// Merge the request body with any extra fields derived from the route parameters.
		const input = { ...body, ...extra } as Create & CreateExtra;

		return this.service.upsert(input, { actor, ...precondition });
	}

	// Private helpers

	/// `"json"` on the write routes when the options take files.
	private get inMultipart(): "json" | false {
		return this.options.withFiles ? "json" : false;
	}

	/// Runs the `withFiles` hook, if any, when the request sent files.
	private withFiles<B>(body: B, files: Record<string, Buffer> = {}): B {
		const hook = this.options.withFiles;
		return hook && Object.keys(files).length ? hook(body, files) : body;
	}

	private operationId(action: string) {
		return `${action}${this.slugTitle}`;
	}
}

/// `schema` as a `ZodObject`, which `extend` needs.
///
/// @throws {Error} If `schema` is not an object schema.
function objectSchema(schema: ZodType, what: string): z.ZodObject {
	if (!(schema instanceof z.ZodObject)) {
		throw new Error(`CRUD: the ${what} schema must be a z.object()`);
	}
	return schema;
}
