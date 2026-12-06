import { blobSecurityHeaders } from "@/utils/blob-response";
import { artifactContentType } from "./content-type";

/// What a browser may do with an SVG of an artifact: nothing but style itself.
/// Opened on its own, the file runs in an opaque origin without scripts.
const SVG_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'";

/// A file of a build never changes under its URL: the folder is the hash of its script.
const IMMUTABLE = "public, max-age=31536000, immutable";

/**
 * The response headers of a `200` for the file `path` of an artifact, or null when that path may not be served.
 *
 * Never carries `Content-Disposition`: a component loads its files as
 * subresources, not as downloads.
 *
 * @example
 * artifactHeaders("component.js")?.["Content-Type"]; // "text/javascript; charset=utf-8"
 * artifactHeaders("assets/x.html"); // null
 */
export function artifactHeaders(path: string): Record<string, string> | null {
	const contentType = artifactContentType(path);
	if (contentType === null) return null;
	return {
		"Content-Type": contentType,
		"Cache-Control": IMMUTABLE,
		...blobSecurityHeaders(),
		...(contentType === "image/svg+xml" && {
			"Content-Security-Policy": SVG_CSP,
		}),
	};
}
