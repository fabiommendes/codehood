import { z } from "zod";
import { buffer, componentId, courseId, rev } from "./base";
import { blobHash } from "./blob";
import { courseRef } from "./course";

/// The most levels of folders and the most characters a source path has.
const MAX_PATH_DEPTH = 8;
const MAX_PATH_LENGTH = 200;

/// The most files a component's source has.
export const MAX_COMPONENT_FILES = 500;

/// The most bytes the files of a component's source add up to.
export const MAX_COMPONENT_SOURCE_BYTES = 20 * 1024 * 1024;

/// The manifest every source has at its root.
export const COMPONENT_MANIFEST = "component.json";

const PATH_SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

/// The logical name of a component, the manifest's `name`.
export const componentSlug = z
	.string()
	.regex(
		/^[a-z][a-z0-9_-]{0,63}$/,
		"A component name starts with a lowercase letter and has up to 64 of [a-z0-9_-].",
	)
	.openapi({ example: "sorting" });

/// A path inside a component's source: relative, at most 8 levels, no `.`, `..`,
/// leading or doubled slash.
export const componentPath = z
	.string()
	.max(MAX_PATH_LENGTH)
	.refine(
		(value) => {
			const segments = value.split("/");
			return (
				segments.length <= MAX_PATH_DEPTH &&
				segments.every((segment) => PATH_SEGMENT.test(segment))
			);
		},
		{
			message: `A component path has up to ${MAX_PATH_DEPTH} segments of [A-Za-z0-9_][A-Za-z0-9._-]* between single slashes.`,
		},
	);

/// One file of a component's source: its path and the hash of its blob.
export const componentFile = z.object({
	path: componentPath,
	hash: blobHash,
});

/// The source tree of a component: no repeated path, the manifest at the root.
export const componentFiles = z
	.array(componentFile)
	.max(MAX_COMPONENT_FILES)
	.superRefine((files, ctx) => {
		const seen = new Set<string>();
		for (const [index, { path }] of files.entries()) {
			if (seen.has(path)) {
				ctx.addIssue({
					code: "custom",
					path: [index, "path"],
					message: `The path ${path} is repeated.`,
				});
			}
			seen.add(path);
		}
		if (!seen.has(COMPONENT_MANIFEST)) {
			ctx.addIssue({
				code: "custom",
				message: `The source has no ${COMPONENT_MANIFEST} at its root.`,
			});
		}
	});

export const componentBuildState = z.enum([
	"QUEUED",
	"RUNNING",
	"OK",
	"FAILED",
]);

/// What an instructor sees of the build of a component's source.
export const componentBuildSummary = z.object({
	state: componentBuildState,
	/// Version of `codehood-components` that ran, or will run, the build.
	builder: z.string(),
	tag: z.string().nullable(),
	log: z.string().nullable(),
	finishedAt: z.date().nullable(),
});

/// The read model of a component: its source tree, never the build's files.
export const componentSchema = z.object({
	id: componentId,
	courseId: courseId,
	slug: componentSlug,
	/// sha-256 of the sorted `(path, hash)` pairs of `files`.
	sourceHash: z.string().min(1),
	files: z.array(z.object({ path: z.string().min(1), hash: blobHash })),
	rev: rev.nullable(),
	/// The build of the installed `codehood-components`, null when there is none.
	build: componentBuildSummary.nullable(),
	createdAt: z.date(),
	updatedAt: z.date(),
});

export const componentCreate = componentSchema.pick({ slug: true }).extend({
	course: courseRef,
	files: componentFiles,
	rev: rev.nullish(),
});

/// The slug and the course are the key: an update only moves the source.
export const componentUpdate = componentCreate
	.omit({ slug: true, course: true })
	.partial();

/// What a component write carries about its bytes. `blobs` (sha256 to bytes) is
/// for the REST hook that reads multipart parts.
const componentWriteFields = {
	blobs: z.record(blobHash, buffer).optional(),
};

/// The `componentCreate` the service takes: the bytes of new files on top.
export const componentWriteCreate =
	componentCreate.extend(componentWriteFields);

/// The `componentUpdate` the service takes: the bytes of new files on top.
export const componentWriteUpdate =
	componentUpdate.extend(componentWriteFields);

export const componentPK = z.union([
	z.object({ id: componentId }),
	z.object({ course: courseRef, slug: componentSlug }),
]);

export const componentFilter = z.object({
	course: courseRef,
	slugs: z.array(componentSlug).optional(),
});

/// The components of a course that markdown cites by name.
export const componentResolveInput = z.object({
	course: courseRef,
	names: z.array(componentSlug),
});

/// What a page does with a component name: embed it, wait for it, say it
/// failed, or leave it as text.
export const resolvedComponent = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("ready"),
		/// The custom element of the build.
		tag: z.string(),
		scriptUrl: z.string(),
		assetBase: z.string(),
	}),
	z.object({ kind: z.literal("pending") }),
	z.object({ kind: z.literal("failed") }),
	z.object({ kind: z.literal("unknown") }),
]);
