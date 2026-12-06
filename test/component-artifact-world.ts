import { createHash } from "node:crypto";
import { SYSTEM } from "@/auth/actor";
import { db } from "@/db";
import { prisma } from "@/db/client";

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/// The folder, in URLs, of a build with `component.js` of `script`.
export function scriptHashOf(script: string): string {
	return sha(Buffer.from(script));
}

/**
 * Stores the files of an artifact as blobs and a build in `state` that lists
 * them, as the build loop leaves one; returns the hash of its script.
 */
export async function installBuild(
	files: Record<string, string>,
	state: "OK" | "FAILED" | "QUEUED" = "OK",
): Promise<string> {
	const listed = [];
	for (const [path, text] of Object.entries(files)) {
		const bytes = Buffer.from(text);
		const blob = await db.blob.storeBytes(bytes, { actor: SYSTEM });
		listed.push({ path, hash: blob.hash, bytes: bytes.length });
	}
	const salt = Math.random().toString(36).slice(2);
	const scriptHash = scriptHashOf(files["component.js"] ?? "");
	await prisma.componentBuild.create({
		data: {
			sourceHash: sha(Buffer.from(`source${salt}`)),
			builder: `test-${salt}`,
			state,
			tag: "codehood-u-test",
			scriptHash,
			files: JSON.stringify(listed),
		},
	});
	return scriptHash;
}
