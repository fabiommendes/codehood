import {
	OpenAPIRegistry,
	type RouteConfig,
} from "@asteasolutions/zod-to-openapi";
import type { APIContext, AstroCookies } from "astro";
import { ZodObject, type ZodType, z } from "zod";
import type { UserActor } from "@/auth/actor";
import { SESSION_COOKIE } from "@/config/instance";
import { InvalidData, NotAllowed, TooManyRequests } from "@/core/error";
import { responseFromException } from "@/core/error-server";
import { buffer } from "@/core/schemas/base";
import { m } from "@/i18n";
import { createSlots } from "@/utils/concurrency";
import { coerceForSchema, collectSearchParams } from "@/utils/query-coerce";
import {
	etagOf,
	etagResponseHeader,
	type Precondition,
	preconditionFailedSchema,
	preconditionHeaders,
	readPrecondition,
} from "./conditional";
import { readJsonMultipart, readMultipart } from "./multipart";
import { segmentNames, toOpenApiPath } from "./util";

type ActionAPIContext = APIContext;

/// Actor = User? or User depending if API is public or not.
type MaybeActor<IsPublic> = IsPublic extends false
	? UserActor
	: UserActor | undefined;

export type HttpMethods<T = unknown> = {
	get?: T;
	post?: T;
	put?: T;
	delete?: T;
	patch?: T;
};

/**
 * Options for the route/get/post functions and friends.
 */
export type RouteOptions<In, Out, IsPublic extends boolean = false> = {
	isPublic?: IsPublic;
	operationId?: string;
	in?: ZodType<In>;
	/// `true` reads `in` from a `multipart/form-data` body (see
	/// `readMultipart`) instead of JSON. `"json"` takes either a JSON body or
	/// a multipart one with the JSON in a `json` part and files named by
	/// sha-256 (see `readJsonMultipart`), handed to the handler as `files`.
	/// Only for POST, PUT and PATCH.
	inMultipart?: boolean | "json";
	out: ZodType<Out>;
	summary?: string;
	description?: string;
	tags?: string[];
	errors?: {
		[status: number]: { description: string; schema: ZodType<unknown> };
	};
	/// The route reads or writes one row that has an `updatedAt` (ADR 0013):
	/// a `PUT`, `PATCH` or `DELETE` reads `If-Match` and `If-None-Match` into
	/// the handler's `precondition`, and a response that returns the row
	/// carries its `ETag`. Without it, either header is refused with a 400.
	versioned?: boolean;
	/// The handler answers an `AsyncIterable<string>` of lines, sent as a
	/// stream of this content type, one `\n` after each line. It checks what
	/// the actor may read before returning the iterable, since an error after
	/// the first line cannot change the status. Only for GET; the route is
	/// not batchable.
	stream?: { contentType: string; description: string };
	handler: HandlerFunction<In, Out, MaybeActor<IsPublic>>;
};

/// Arguments for the handler function
type HandlerArgs<In, Actor> = Actor extends Actor
	? {
			actor: Actor;
			body: In;
			params: Record<string, string>;
			cookies: AstroCookies;
			/// The API key the request authenticated with, if any.
			apiKey?: App.Locals["apiKey"];
			/// File parts by sha-256, empty unless `inMultipart: "json"`.
			files: Record<string, Buffer>;
			/// The `expectedUpdatedAt` the request's headers ask for, if any.
			precondition: Precondition;
		}
	: {
			actor?: Actor;
			body: In;
			params: Record<string, string>;
			cookies: AstroCookies;
			/// The API key the request authenticated with, if any.
			apiKey?: App.Locals["apiKey"];
			/// File parts by sha-256, empty unless `inMultipart: "json"`.
			files: Record<string, Buffer>;
			/// The `expectedUpdatedAt` the request's headers ask for, if any.
			precondition: Precondition;
		};

/// The Handler function itself
type HandlerFunction<In, Out, Actor> = (
	args: HandlerArgs<In, Actor>,
) => Promise<Out>;

/**
 * The return value of the route/get/post functions and friends.
 *
 * If is a regular function with the same signature as the handler, but also
 * has two additional methods:
 *
 * 	- `action`: returns a function that can be used as an action in Astro.
 *  - `view`: returns a function that can be used as a view in Astro.
 *
 */
export type Route<In, Out, Actor> = HandlerFunction<In, Out, Actor> & {
	action: (input: In, context: ActionAPIContext) => unknown;
	view: (ctx: APIContext) => Promise<Response>;
	batchable: boolean;
};

/**
 * The `request` part of a route's OpenAPI entry, or `undefined` when the route
 * takes no input and has no path parameters.
 *
 * GET and DELETE document `in` as query parameters; the other methods as a
 * body, `multipart/form-data` when `options.inMultipart` is set and
 * `application/json` otherwise. Every dynamic segment of `path` becomes a
 * string path parameter.
 *
 * @throws {Error} If `inMultipart` is set on GET or DELETE, or without `in`.
 */
export function openApiRequest(
	method: keyof HttpMethods,
	path: string,
	options: Pick<RouteOptions<unknown, unknown, boolean>, "in" | "inMultipart">,
): RouteConfig["request"] | undefined {
	const readsQueryString = method === "get" || method === "delete";
	if (options.inMultipart && (readsQueryString || !options.in)) {
		throw new Error(
			"inMultipart needs an `in` schema and a POST, PUT or PATCH route",
		);
	}

	// Astro spells a dynamic segment `[id]`; OpenAPI spells it `{id}`. Each
	// segment also has to be declared as a path parameter or the document
	// describes an endpoint nobody can call.
	const pathParams = segmentNames(path);
	if (!options.in && !pathParams.length) return undefined;

	const contentOf = (schema: ZodType<unknown>) =>
		options.inMultipart === "json"
			? {
					"application/json": { schema },
					"multipart/form-data": {
						schema: z
							.object({
								json: z.string().openapi({
									description: "The `application/json` body, as text.",
								}),
							})
							.catchall(buffer)
							.openapi({
								description:
									"Every other part is a file named after the sha-256 of its bytes.",
							}),
					},
				}
			: {
					[options.inMultipart ? "multipart/form-data" : "application/json"]: {
						schema,
					},
				};
	return {
		...(options.in
			? readsQueryString
				? { query: querySchema(options.in) }
				: { body: { content: contentOf(options.in) } }
			: {}),
		...(pathParams.length
			? {
					params: z.object(
						Object.fromEntries(pathParams.map((name) => [name, z.string()])),
					),
				}
			: {}),
	};
}

/// The `in` schema of a GET or DELETE, which OpenAPI documents field by field
/// as query parameters, so it has to be an object schema.
///
/// @throws {Error} If `schema` is not a `z.object()`.
function querySchema(schema: ZodType): ZodObject {
	if (!(schema instanceof ZodObject)) {
		throw new Error("The `in` schema of a GET or DELETE must be a z.object()");
	}
	return schema;
}

/// Multipart bodies in flight. Each one is buffered whole in memory until its
/// handler returns, so the pool bounds the memory uploads can take: `total`
/// times `MAX_UPLOAD_BYTES`.
const uploadSlots = createSlots({ perKey: 2, total: 6 });

/// Takes an upload slot for the actor, or throws when they or the server
/// already have too many uploads in flight.
function acquireUploadSlot(actor: UserActor | undefined): () => void {
	const release = uploadSlots.acquire(actor?.username ?? "");
	if (!release) throw new TooManyRequests();
	return release;
}

/// The ETag of a response body that is one row with an `updatedAt`.
function etagOfBody(body: unknown): string | undefined {
	if (typeof body !== "object" || body === null || Array.isArray(body)) {
		return undefined;
	}
	const { updatedAt } = body as { updatedAt?: unknown };
	if (updatedAt instanceof Date || typeof updatedAt === "string") {
		return etagOf(updatedAt);
	}
	return undefined;
}

/// Whether the request declares a `multipart/form-data` body.
function isMultipart(request: Request): boolean {
	return (request.headers.get("content-type") ?? "")
		.toLowerCase()
		.startsWith("multipart/form-data");
}

/// A `200` that sends each line of `lines` followed by `\n`, pulling the next only when the client has taken the last.
function streamResponse(
	lines: AsyncIterable<string>,
	contentType: string,
): Response {
	const iterator = lines[Symbol.asyncIterator]();
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				const next = await iterator.next();
				if (next.done) controller.close();
				else controller.enqueue(encoder.encode(`${next.value}\n`));
			} catch (error) {
				controller.error(error);
			}
		},
		async cancel() {
			await iterator.return?.();
		},
	});
	return new Response(body, {
		status: 200,
		headers: { "Content-Type": contentType },
	});
}

//
// Route registration
//
export function route<In, Out, IsPublic extends boolean = false>(
	method: keyof HttpMethods,
	path: string,
	options: RouteOptions<In, Out, IsPublic>,
): Route<In, Out, MaybeActor<IsPublic>> {
	const action = options.handler;

	const readsQueryString = method === "get" || method === "delete";
	const request = openApiRequest(method, path, options);
	const writes = method === "put" || method === "patch" || method === "delete";
	const conditional = options.versioned && writes;
	const requestOpts =
		request || conditional
			? {
					request: {
						...request,
						...(conditional ? { headers: preconditionHeaders(method) } : {}),
					},
				}
			: {};
	const returnsEtag = options.versioned && method !== "delete";

	registry.registerPath({
		method,
		path: toOpenApiPath(path),
		operationId: options.operationId ?? action.name,
		...(options.summary !== undefined && { summary: options.summary }),
		...(options.description !== undefined && {
			description: options.description,
		}),
		...(options.tags !== undefined && { tags: options.tags }),
		...(options.isPublic ? { security: [] } : {}),
		...requestOpts,
		responses: {
			200: {
				description: options.stream?.description ?? "Success",
				...(returnsEtag ? { headers: etagResponseHeader } : {}),
				content: options.stream
					? { [options.stream.contentType]: { schema: z.string() } }
					: { "application/json": { schema: options.out } },
			},
			...(conditional
				? {
						412: {
							description:
								"The row is not at the version the request expected.",
							content: {
								"application/json": { schema: preconditionFailedSchema },
							},
						},
					}
				: {}),
			// Do it for non-public routes
			// 401: { schema: ApiError, description: "Invalid credentials" },
			...Object.fromEntries(
				Object.entries(options.errors ?? {}).map(
					([status, { description, schema }]) => [
						status,
						{ description, content: { "application/json": { schema } } },
					],
				),
			),
		},
	});

	// Catches some errors and return an object { value, error } instead of
	// throwing an exception.
	//
	// The error is serialized with `responseFromException`, the same function
	// `dynamicHandler.ts` uses for anything thrown outside the handler, so a
	// `NotFound` raised by a route reaches the client as a 404 with
	// `code: "not-found"` rather than as a stack trace under a blanket 400.
	const safeAction = async (thunk: () => Promise<Out>) => {
		try {
			const value = await thunk();
			return { value, isError: false };
		} catch (error) {
			return { error: responseFromException(error, true), isError: true };
		}
	};

	const batchable =
		!options.inMultipart && !options.stream && !path.startsWith("/api/auth/");

	const astroAction = async (_input: In, _context: ActionAPIContext) => {
		throw new Error("not implemented");
	};

	// This is the exported view function used by astro when routing
	// API requests
	const view = async ({ locals, request, params, cookies }: APIContext) => {
		const user = locals.actor;

		const result = await safeAction(async () => {
			// A non-public route requires a logged-in actor. Without this check,
			// an unauthenticated request falls through to the handler with
			// `actor: undefined`, which typically blows up as an unhandled
			// TypeError deep in a service and surfaces as a bare 500 instead of
			// the 401 the client needs to distinguish "log in" from "we're broken".
			// r2: adr-0008
			if (!options.isPublic && !user) {
				throw new NotAllowed("auth.authenticated", {
					message: m.errors_authentication_required(),
					status: 401,
				});
			}

			// Before the body: a refused header must not cost an upload.
			const precondition = readPrecondition(
				method,
				request.headers,
				options.versioned === true,
			);
			let files: Record<string, Buffer> = {};
			let raw: unknown;
			let release: (() => void) | undefined;
			let value: Out;
			try {
				if (!options.in) raw = undefined;
				else if (readsQueryString) {
					raw = coerceForSchema(
						options.in,
						collectSearchParams(new URL(request.url).searchParams),
					);
				} else if (options.inMultipart === "json" && isMultipart(request)) {
					release = acquireUploadSlot(user);
					({ json: raw, files } = await readJsonMultipart(request));
				} else if (options.inMultipart === true) {
					release = acquireUploadSlot(user);
					raw = await readMultipart(request, options.in);
				} else raw = await request.json();
				const validated = options.in?.safeParse(raw);
				if (validated?.error)
					throw InvalidData.fromZodError(validated.error, validated.data);

				// TypeScript cannot tie the checks above to the generic arguments:
				// `user` is set unless `options.isPublic` (the 401 above), and
				// `body` is `In` once `options.in` parsed it (it is only
				// `undefined` for a route without `in`, whose `In` is unused).
				value = await action({
					actor: user,
					body: validated?.data,
					params: params as Record<string, string>,
					cookies,
					apiKey: locals.apiKey,
					files,
					precondition,
				} as HandlerArgs<In, MaybeActor<IsPublic>>);
			} finally {
				release?.();
			}

			// `out` is not just documentation: parsing the handler's return value
			// through it strips anything the schema doesn't declare (e.g. a raw
			// Prisma row's FK columns) before it ever reaches `Response.json`, the
			// same way `options.in` already strips unknown request fields.
			return options.out.parse(value);
		});

		// The error response is returned flat, not wrapped in the internal
		// `{ error, isError }` envelope, so that an error raised inside a
		// handler is shaped exactly like one `dynamicHandler.ts` catches
		// outside it. Nothing reads `isError` past this line.
		if (result.isError) {
			const error = result.error as { status?: number };
			return Response.json(error, { status: error?.status ?? 400 });
		}
		if (options.stream) {
			return streamResponse(
				result.value as AsyncIterable<string>,
				options.stream.contentType,
			);
		}
		const etag = returnsEtag ? etagOfBody(result.value) : undefined;
		return Response.json(result.value, {
			status: 200,
			...(etag ? { headers: { ETag: etag } } : {}),
		});
	};

	const result: Route<In, Out, MaybeActor<IsPublic>> = Object.assign(
		(args: HandlerArgs<In, MaybeActor<IsPublic>>) => action(args),
		{ batchable, action: astroAction, view },
	);

	// We register the route in the global ROUTES object for later use.
	if (!ROUTES[path]) {
		ROUTES[path] = {};
	}
	ROUTES[path][method] = result as Route<unknown, unknown, unknown>;

	return result;
}

/**
 * Convenience function that performs `route("get", ...)`.
 */
export function GET<In, Out, IsPublic extends boolean = false>(
	path: string,
	options: RouteOptions<In, Out, IsPublic>,
) {
	return route("get", path, options);
}

/**
 * Conveniece function that performs `route("post", ...)`.
 */
export function POST<In, Out, IsPublic extends boolean = false>(
	path: string,
	options: RouteOptions<In, Out, IsPublic>,
) {
	return route("post", path, options);
}

/**
 * Conveniece function that performs `route("put", ...)`.
 */
export function PUT<In, Out, IsPublic extends boolean = false>(
	path: string,
	options: RouteOptions<In, Out, IsPublic>,
) {
	return route("put", path, options);
}

/**
 * Conveniece function that performs `route("delete", ...)`.
 */
export function DELETE<In, Out, IsPublic extends boolean = false>(
	path: string,
	options: RouteOptions<In, Out, IsPublic>,
) {
	return route("delete", path, options);
}

/**
 * Conveniece function that performs `route("patch", ...)`.
 */
export function PATCH<In, Out, IsPublic extends boolean = false>(
	path: string,
	options: RouteOptions<In, Out, IsPublic>,
) {
	return route("patch", path, options);
}

//
// Route registry
//

const ROUTES: Record<
	string,
	HttpMethods<Route<unknown, unknown, unknown>>
> = {};

// Registry is used internally and to generate the OpenAPI document.
export const registry = new OpenAPIRegistry();

registry.registerComponent("securitySchemes", "SessionCookie", {
	type: "apiKey",
	in: "cookie",
	name: SESSION_COOKIE,
	description:
		"Browser session. Mutually exclusive with Bearer authentication.",
});

registry.registerComponent("securitySchemes", "BearerAuth", {
	type: "http",
	scheme: "bearer",
	description:
		"An API key for the CLI or a grading bot. Issued by POST /api/auth/login, or created on /profile.",
});

/**
 * Return an object mapping every registered route to its handler function. This is
 * used by the dynamic API router to dispatch requests to the correct handler.
 */
export function getRouteMapping() {
	return { ...ROUTES };
}

export function readPattern(pattern: string) {
	return ROUTES[pattern];
}
