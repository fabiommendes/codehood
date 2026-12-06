/**
 * What the artifact route may send: the content type of a file of a build.
 */

/// The file name of the artifact's script.
const SCRIPT = "component.js";

/// Content types of the assets an artifact may carry, by lower-case extension.
const ASSET_TYPES = new Map<string, string>(
	Object.entries({
		png: "image/png",
		jpg: "image/jpeg",
		jpeg: "image/jpeg",
		gif: "image/gif",
		webp: "image/webp",
		avif: "image/avif",
		svg: "image/svg+xml",
		json: "application/json",
		woff: "font/woff",
		woff2: "font/woff2",
		ttf: "font/ttf",
		otf: "font/otf",
		mp3: "audio/mpeg",
		ogg: "audio/ogg",
		wav: "audio/wav",
		mp4: "video/mp4",
		webm: "video/webm",
	}),
);

/**
 * The `Content-Type` of a file of an artifact, or null when it may not be served.
 *
 * Only the root `component.js` is a script. Every other file is typed by its
 * extension from a closed list, so a script, a page or an unknown type is
 * never sent.
 *
 * @example
 * artifactContentType("component.js"); // "text/javascript; charset=utf-8"
 * artifactContentType("assets/logo.png"); // "image/png"
 * artifactContentType("assets/x.html"); // null
 */
export function artifactContentType(path: string): string | null {
	if (path === SCRIPT) return "text/javascript; charset=utf-8";
	const dot = path.lastIndexOf(".");
	if (dot < 0) return null;
	return ASSET_TYPES.get(path.slice(dot + 1).toLowerCase()) ?? null;
}
