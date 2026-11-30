/**
 * The names of every `[segment]` in an Astro route pattern, in order.
 */
export function segmentNames(pattern: string): string[] {
	// `([^\]]+)` is a mandatory group, so every match has it.
	return [...pattern.matchAll(/\[([^\]]+)\]/g)].flatMap(
		(match) => match[1] ?? [],
	);
}

/**
 * Rewrites an Astro route pattern (`/api/x/[id]`) as an OpenAPI one.
 */
export function toOpenApiPath(pattern: string): string {
	return pattern.replace(/\[([^\]]+)\]/g, "{$1}");
}
