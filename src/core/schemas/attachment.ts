import { z } from "zod";
import {
	attachmentId,
	buffer,
	componentBuildId,
	componentId,
	examId,
	mimeType,
	publicId,
	reportId,
	repositoryId,
	resourceId,
	responseId,
	slug,
	username,
} from "./base";
import { blobHash } from "./blob";
import { userInfo } from "./user";

export const attachmentSchema = z.object({
	id: attachmentId,
	hash: blobHash,
	filename: z.string().min(1),
	size: z.number().int(),
	mimeType: mimeType,
	uploader: userInfo.nullable(),
	attachedTo: z.union([
		z.lazy(() => attachedToResource),
		z.lazy(() => attachedToQuestion),
		z.lazy(() => attachedToExam),
		z.lazy(() => attachedToReport),
		z.lazy(() => attachedToRepository),
		z.lazy(() => attachedToResponse),
		z.lazy(() => attachedToComponent),
		z.lazy(() => attachedToComponentBuild),
	]),
	createdAt: z.date(),
});

export const attachmentToType = z.enum([
	"RESOURCE",
	"QUESTION",
	"EXAM",
	"REPORT",
	"REPOSITORY",
	"RESPONSE",
	"COMPONENT",
	"COMPONENT_BUILD",
]);

/// Owners whose files never get a name beside the blob's bytes, so the proxy
/// cannot serve them as `/files/<hash>/<name>`: a student's file in an attempt,
/// a component's source and its built artifact.
export const UNNAMED_OWNER_TYPES = [
	"RESPONSE",
	"COMPONENT",
	"COMPONENT_BUILD",
] as const satisfies readonly z.infer<typeof attachmentToType>[];

export const attachedToResource = z.object({
	type: z.literal("RESOURCE"),
	title: z.string().min(1),
	slug: z.string().min(1),
	id: resourceId,
});

export const attachedToQuestion = z.object({
	type: z.literal("QUESTION"),
	title: z.string().min(1),
	id: z.number().int(), //TODO: questionId
	slug: z.string().min(1),
});

export const attachedToExam = z.object({
	type: z.literal("EXAM"),
	title: z.string().min(1),
	id: examId,
	slug: z.string().min(1),
});

export const attachedToReport = z.object({
	type: z.literal("REPORT"),
	id: reportId,
	publicId: publicId,
});

export const attachedToRepository = z.object({
	type: z.literal("REPOSITORY"),
	id: repositoryId,
	slug: slug,
});

export const attachedToResponse = z.object({
	type: z.literal("RESPONSE"),
	id: responseId,
	publicId: publicId,
});

export const attachedToComponent = z.object({
	type: z.literal("COMPONENT"),
	id: componentId,
	slug: z.string().min(1),
});

export const attachedToComponentBuild = z.object({
	type: z.literal("COMPONENT_BUILD"),
	id: componentBuildId,
});

export const attachmentCreate = attachmentSchema
	.pick({ filename: true })
	.extend({
		buffer: buffer,
		// Only honoured for SYSTEM callers, which have no actor to derive it
		// from; any other caller gets `uploaderId` from `opts.actor` instead.
		uploaderId: username.optional(),
		attachedTo: z.union([
			attachedToResource.pick({ type: true, id: true }),
			attachedToQuestion.pick({ type: true, id: true }),
			attachedToExam.pick({ type: true, id: true }),
			attachedToReport.pick({ type: true, id: true }),
			attachedToRepository.pick({ type: true, id: true }),
			attachedToResponse.pick({ type: true, id: true }),
			attachedToComponent.pick({ type: true, id: true }),
			attachedToComponentBuild.pick({ type: true, id: true }),
		]),
	});

/// Attaches a blob already stored on the server, without sending its bytes.
export const attachmentAttach = attachmentCreate.omit({ buffer: true }).extend({
	hash: blobHash,
	/// The filename is stored as given: the caller already reduced it to a safe basename.
	exactFilename: z.boolean().optional(),
});

export const attachmentUpdate = attachmentSchema.pick({ filename: true });

export const attachmentPK = z.object({ id: attachmentId });

export const attachmentFilter = z.object({
	ids: z.array(attachmentId).optional(),
	hashes: z.array(blobHash).optional(),
	type: attachmentToType.optional(),
	attachedTo: z.array(z.number().int()).optional(),
	uploader: z.string().optional(),
});
