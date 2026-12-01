/**
 * Serving the attachment files of an MDQ document (a question or an exam):
 * a fenced attachment from its text, a link from its blob.
 */

import { SYSTEM } from "@/auth/actor";
import { NotFound } from "@/core/error";
import type { PrismaTx } from "@/db/client";
import type { BlobService } from "@/db/services/blob.service";
import type {
	AttachmentFiles,
	WithAttachments,
} from "@/services/attachment-files";
import { mimeFor } from "@/utils/mime";

/**
 * The bytes of the attachment `name` among `attachments`: a fenced one comes
 * from its text, a link from the blob `files` maps its name to.
 *
 * @throws {@link NotFound} If there is no such attachment or its blob is gone.
 */
export async function serveAttachmentFile(
	blob: BlobService,
	tx: PrismaTx,
	attachments: WithAttachments["attachments"] | null | undefined,
	files: AttachmentFiles | null | undefined,
	name: string,
): Promise<{ bytes: Buffer; mimeType: string; filename: string }> {
	const entry = attachments?.find((a) => a.name === name);
	if (!entry) throw new NotFound("attachment");

	if (entry.text !== undefined) {
		return {
			bytes: Buffer.from(entry.text, "utf-8"),
			mimeType: "text/plain; charset=utf-8",
			filename: entry.name,
		};
	}
	const hash = files?.[name];
	const stored = hash
		? await blob.findOne({ hash }, { tx, actor: SYSTEM })
		: null;
	const bytes = stored && (await blob.readBlob(stored));
	if (!bytes) throw new NotFound("attachment");
	return { bytes, mimeType: mimeFor(entry.name), filename: entry.name };
}
