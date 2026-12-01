/**
 * The module an Elm source declares. Apart from `elm-examples.ts` so that the
 * runner islands import it without the examples parser and `mdq`.
 */

/// The module a source declares, or null when it has no header.
export function elmModule(text: string): string | null {
	const match = /^(?:port\s+|effect\s+)?module\s+([A-Z][\w.]*)/m.exec(text);
	return match?.[1] ?? null;
}
