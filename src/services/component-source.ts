import { createHash } from "node:crypto";

/// A component's source file: its path and the hash of its blob.
export interface ComponentSourceFile {
	path: string;
	hash: string;
}

/// The states a build is in.
export type ComponentBuildStateName = "QUEUED" | "RUNNING" | "OK" | "FAILED";

/// A build as {@link chooseServedBuild} sees it.
export interface ServedBuildCandidate {
	id: number;
	state: ComponentBuildStateName;
}

/**
 * The sha-256 of the `(path, hash)` pairs of a source tree, sorted by path.
 *
 * The order of `files` does not matter, so the same tree always has the same hash.
 */
export function componentSourceHash(
	files: readonly ComponentSourceFile[],
): string {
	const lines = files
		.map(({ path, hash }) => `${path}\0${hash}`)
		.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
	return createHash("sha256").update(lines.join("\n")).digest("hex");
}

/**
 * The id of the build a page embeds, or `null` for none.
 *
 * `current` is the build of the component's source by the installed builder:
 * when it passed it is served, when it failed nothing is, and while it is
 * unfinished (or there is none, the builder being unavailable) the build
 * served so far stays if it passed.
 */
export function chooseServedBuild(
	current: ServedBuildCandidate | null,
	served: ServedBuildCandidate | null,
): number | null {
	if (current?.state === "OK") return current.id;
	if (current?.state === "FAILED") return null;
	return served?.state === "OK" ? served.id : null;
}
