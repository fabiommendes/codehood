/**
 * Replaces the markers of embedded components in rendered Markdown with the
 * elements of their builds.
 *
 * `renderMarkdown*` of `markdown.ts` turns `![text](name.component)` into a
 * marker `span` whose class and data attribute the sanitizer keeps only for
 * its own nonce spelled output, so an author's HTML cannot forge one. This
 * module runs after it, on the sanitized result, with what the database says
 * about each name.
 */
import type { ResolvedComponent } from "@/db";
import { m } from "@/i18n";

/// The marker `markdown.ts` writes: the logical name and the escaped text.
/// The text has no `<`, so the first closing tag ends it.
const MARKER =
	/<span class="component-embed" data-component="([a-z][a-z0-9_-]{0,63})">([^<]*)<\/span>/g;

/// What the build gives as the tag of the custom element.
const COMPONENT_TAG = /^codehood-u-[a-z0-9]+$/;

/// Escapes a value for a double quoted attribute.
function escapeAttribute(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll('"', "&quot;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
}

/// Undoes the escaping the sanitizer applies to text.
function unescapeText(text: string): string {
	return text
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&#39;", "'")
		.replaceAll("&amp;", "&");
}

/**
 * The logical names of the components that rendered Markdown embeds, in order of appearance and without repetition.
 *
 * @example
 * componentNames(renderMarkdown("![a](x.component) ![b](x.component)")); // ["x"]
 */
export function componentNames(html: string): string[] {
	return [...new Set([...html.matchAll(MARKER)].map(([, name]) => name ?? ""))];
}

/// What the page shows for a name that has no element to mount.
function placeholder(
	name: string,
	text: string,
	resolved: ResolvedComponent | undefined,
): string {
	if (resolved?.kind === "pending" || resolved?.kind === "failed") {
		const note =
			resolved.kind === "pending"
				? m.courses_component_pending({ name })
				: m.courses_component_failed({ name });
		return `<span>${text} <em class="text-xs text-muted">${escapeAttribute(note)}</em></span>`;
	}
	return text;
}

/**
 * Replaces each marker of rendered Markdown with the element of its component.
 *
 * A `ready` component becomes its custom element, with the text inside until
 * the script mounts it; `pending` and `failed` ones, which only a writer of
 * the course gets, leave the text and a note; any other name leaves the text.
 * `scripts` has the URL of each script the page needs, once. `kitHref` is the
 * stylesheet of the component kit, which the element adopts in its shadow root.
 */
export function embedComponents(
	html: string,
	resolved: ReadonlyMap<string, ResolvedComponent>,
	kitHref: string,
): { html: string; scripts: string[] } {
	const scripts = new Set<string>();
	const embedded = html.replace(
		MARKER,
		(_whole, name: string, text: string) => {
			const component = resolved.get(name);
			if (component?.kind !== "ready" || !COMPONENT_TAG.test(component.tag)) {
				return placeholder(name, text, component);
			}
			scripts.add(component.scriptUrl);
			const label = escapeAttribute(unescapeText(text));
			return `<${component.tag} aria-label="${label}" asset-base="${escapeAttribute(component.assetBase)}" kit-href="${escapeAttribute(kitHref)}">${text}</${component.tag}>`;
		},
	);
	return { html: embedded, scripts: [...scripts] };
}

/// The scripts each page has already emitted, by request.
const emitted = new WeakMap<object, Set<string>>();

/**
 * The scripts of `scripts` that the page of `request` has not emitted yet,
 * remembering them, so that a page with many surfaces loads each one once.
 */
export function claimScripts(
	request: object,
	scripts: readonly string[],
): string[] {
	const seen = emitted.get(request) ?? new Set<string>();
	emitted.set(request, seen);
	const fresh = scripts.filter((script) => !seen.has(script));
	for (const script of fresh) seen.add(script);
	return fresh;
}
