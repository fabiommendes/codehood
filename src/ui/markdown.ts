/**
 * Markdown rendering shared by every page, and the HTML policy of the
 * authored text.
 *
 * Authors may write HTML comments, which vanish from the result, and a few
 * tags. Everything the renderer produces goes through the sanitizer of this
 * module, a parser based one (`sanitize-html`), before it leaves it. Nothing
 * outside the policy below is published:
 *
 * - Tags of documents: `a`, `blockquote`, `br`, `code`, `del`, `details`,
 *   `div`, `em`, `h1` to `h6`, `hr`, `img`, `kbd`, `li`, `mark`, `ol`, `p`,
 *   `pre`, `s`, `span`, `strong`, `sub`, `summary`, `sup`, `table`, `tbody`,
 *   `td`, `th`, `thead`, `tr`, `ul`.
 * - Tags of inline fragments: the same without the blocks (`blockquote`,
 *   `details`, `div`, headings, `hr`, lists, `p`, `pre`, `summary`, tables).
 * - Attributes: `href` and `title` on `a`; `src`, `alt` and `title` on `img`;
 *   nothing on `span`, which keeps only the nonce spelled marker of an
 *   embedded component; `open` on `details`; `start` on `ol`; `text-align` (left, right, center)
 *   as the only `style` of `td` and `th`; the `language-*` class of `code`.
 * - URLs: `http`, `https`, `mailto` and relative ones. Entities, mixed case
 *   and control characters are resolved by the parser before the check.
 * - Anything else (scripts, `on*` handlers, `style`, forms, frames, SVG,
 *   MathML) is discarded together with its content.
 *
 * Texts over the size or tag count limits below skip everything that follows
 * and are rendered with `html: false`, so author HTML comes out escaped.
 * Otherwise, the order of the transformations is:
 *
 * 1. MarkdownIt renders the text with `html: true`. The runner blocks it
 *    generates carry a `class` and a `data-language` that the policy does not
 *    let an author write, so they are spelled with a random per render
 *    `nonce` inside their names (`class="<nonce>code-runner-block"`,
 *    `data-<nonce>language`). So does the marker of `![text](name.component)`,
 *    a `span` that `embedComponents` of `component-embed.ts` replaces after.
 * 2. The sanitizer runs over the whole result. It keeps only the nonce
 *    spelled names, and the author cannot know the nonce.
 * 3. The nonce is deleted from the output, and the markers have their real
 *    names back.
 */
import { randomBytes } from "node:crypto";
import MarkdownIt from "markdown-it";
import sanitizeHtml from "sanitize-html";
import { m } from "@/i18n";
import { runnerLanguage } from "@/runner/languages";
import { highlightCode } from "./highlight-code";

/// Wrapper class of a ```js run block whose language has a driver. Same
/// value as `CODE_RUNNER_BLOCK_CLASS` of `mount-blocks.ts`, which cannot be
/// imported here because it pulls in the widget.
const RUNNER_BLOCK_CLASS = "code-runner-block";

/// Wrapper class of a `run` block whose language has no driver.
const RUNNER_UNAVAILABLE_CLASS = "code-runner-unavailable";

/// Wrapper class of the marker of an embedded component. `component-embed.ts`
/// matches the same spelling.
const COMPONENT_EMBED_CLASS = "component-embed";

/// The `src` of an image that stands for an interactive component: its
/// logical name, a lowercase slug, and the `.component` suffix, with no folder,
/// query or fragment.
const COMPONENT_SOURCE = /^([a-z][a-z0-9_-]{0,63})\.component$/;

/// What `md` receives as environment: the secret of the current render, and
/// whether the render is of an inline fragment, which has no markers.
type RenderEnv = { nonce?: string; inline?: boolean };

function nonceOf(env: unknown): string {
	const nonce = (env as RenderEnv | undefined)?.nonce;
	if (nonce === undefined) throw new Error("markdown rendered without a nonce");
	return nonce;
}

/// A MarkdownIt with the project's options and the run block rule. `html` is
/// only safe when the output goes through `sanitize`.
function createParser(html: boolean): InstanceType<typeof MarkdownIt> {
	const parser = new MarkdownIt({ html, linkify: true, typographer: true });
	const defaultFence = parser.renderer.rules.fence;
	const defaultImage = parser.renderer.rules.image;

	// `![text](name.component)` becomes the marker of an embedded component
	// (the text only, in an inline fragment). Any other image is untouched, and
	// so is every image of a text that skips the sanitizer: nothing is a marker
	// there.
	parser.renderer.rules.image = (tokens, idx, options, env, self) => {
		const token = tokens[idx];
		const src = token?.attrGet("src");
		const name =
			html && typeof src === "string"
				? COMPONENT_SOURCE.exec(src)?.[1]
				: undefined;
		if (!token || name === undefined) {
			return (
				defaultImage?.(tokens, idx, options, env, self) ??
				self.renderToken(tokens, idx, options)
			);
		}
		const text = parser.utils.escapeHtml(
			self.renderInlineAsText(token.children ?? [], options, env),
		);
		if ((env as RenderEnv | undefined)?.inline) return text;
		const nonce = nonceOf(env);
		return `<span class="${nonce}${COMPONENT_EMBED_CLASS}" data-${nonce}component="${name}">${text}</span>`;
	};

	// Fenced blocks with `run` after the language become runnable placeholders,
	// or a static block with a note when no driver runs the language. The
	// language attribute comes from `runnerLanguage()`, never from the info
	// string, and the code stays escaped.
	parser.renderer.rules.fence = (tokens, idx, options, env, self) => {
		const token = tokens[idx];
		if (!token) return "";
		const [tag, ...flags] = parser.utils
			.unescapeAll(token.info)
			.trim()
			.split(/\s+/);
		if (!flags.includes("run")) {
			return (
				defaultFence?.(tokens, idx, options, env, self) ??
				self.renderToken(tokens, idx, options)
			);
		}
		const nonce = nonceOf(env);
		const code = parser.utils.escapeHtml(token.content);
		const pre = `<pre><code>${code}</code></pre>`;
		const language = runnerLanguage(tag);
		if (language === null) {
			// A plain fenced block for `highlightCodeBlocks`, in the fence's language.
			const plain = `<pre><code${tag ? ` class="language-${parser.utils.escapeHtml(tag)}"` : ""}>${code}</code></pre>`;
			return `<div class="${nonce}${RUNNER_UNAVAILABLE_CLASS}">${plain}<p class="${nonce}text-xs ${nonce}text-muted">${parser.utils.escapeHtml(m.runner_block_unavailable())}</p></div>\n`;
		}
		return `<div class="${nonce}${RUNNER_BLOCK_CLASS}" data-${nonce}language="${language}">${pre}</div>\n`;
	};
	return parser;
}

/// Renders authored text with HTML, sanitized after.
const md = createParser(true);

/// Renders text as it was before HTML was accepted: author HTML comes out
/// escaped, and there is nothing to sanitize. It takes the texts that are too
/// large for the sanitizer.
const plainMd = createParser(false);

/// Largest document, in characters, that takes the HTML path. The sanitizer
/// is quadratic in the nesting depth of its input, and past this size a
/// document of nested tags costs it seconds.
const MAX_HTML_DOCUMENT_LENGTH = 100_000;

/// Same limit for inline fragments, which are a line or a title.
const MAX_HTML_INLINE_LENGTH = 10_000;

/// Most tag openings a text may have to take the HTML path, whatever its size.
const MAX_HTML_TAGS = 2_000;

/// Whether `text` is small and flat enough for the sanitizer.
function takesHtmlPath(text: string, maxLength: number): boolean {
	if (text.length > maxLength) return false;
	let tags = 0;
	for (let at = text.indexOf("<"); at !== -1; at = text.indexOf("<", at + 1)) {
		if (++tags > MAX_HTML_TAGS) return false;
	}
	return true;
}

/// Tags of inline fragments: no block may appear where a line of text does.
const INLINE_TAGS = [
	"a",
	"br",
	"code",
	"del",
	"em",
	"img",
	"kbd",
	"mark",
	"s",
	"strong",
	"sub",
	"sup",
];

/// Tags of documents: the inline ones, what Markdown generates for blocks,
/// `details`/`summary` for the author, and the `span` of the marker of an
/// embedded component.
const BLOCK_TAGS = [
	...INLINE_TAGS,
	"span",
	"blockquote",
	"details",
	"div",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"hr",
	"li",
	"ol",
	"p",
	"pre",
	"summary",
	"table",
	"tbody",
	"td",
	"th",
	"thead",
	"tr",
	"ul",
];

/// Sanitizer options of one render. The nonce spelled names are the only
/// `class` and `data-*` that pass.
function policy(nonce: string, inline: boolean): sanitizeHtml.IOptions {
	const align = { "text-align": [/^(left|right|center)$/] };
	return {
		allowedTags: inline ? INLINE_TAGS : BLOCK_TAGS,
		allowedAttributes: {
			a: ["href", "title"],
			img: ["src", "alt", "title"],
			details: ["open"],
			ol: ["start"],
			th: ["style"],
			td: ["style"],
			code: ["class"],
			div: ["class", `data-${nonce}language`],
			p: ["class"],
			span: ["class", `data-${nonce}component`],
		},
		allowedClasses: {
			code: ["language-*"],
			div: [
				`${nonce}${RUNNER_BLOCK_CLASS}`,
				`${nonce}${RUNNER_UNAVAILABLE_CLASS}`,
			],
			p: [`${nonce}text-xs`, `${nonce}text-muted`],
			span: [`${nonce}${COMPONENT_EMBED_CLASS}`],
		},
		allowedStyles: { th: align, td: align },
		allowedSchemes: ["http", "https", "mailto"],
		allowedSchemesAppliedToAttributes: ["href", "src"],
		allowProtocolRelative: false,
		disallowedTagsMode: "discard",
	};
}

/// Sanitizes what `md` rendered, then gives the application's markers their
/// real names back.
function sanitize(html: string, nonce: string, inline: boolean): string {
	return sanitizeHtml(html, policy(nonce, inline)).replaceAll(nonce, "");
}

/// A fresh secret per render, starting with a letter so that it is a valid
/// beginning for an attribute name.
function newNonce(): string {
	return `n${randomBytes(12).toString("hex")}`;
}

const RUNNER_BLOCK_PATTERN = new RegExp(
	`<div class="${RUNNER_BLOCK_CLASS}" data-language="([a-z]+)"><pre><code>([\\s\\S]*?)</code></pre></div>`,
	"g",
);

/// Undoes `escapeHtml` of markdown-it, and nothing else.
function unescapeHtml(text: string): string {
	return text
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&amp;", "&");
}

/**
 * Highlights the code of the runnable blocks of rendered Markdown with the
 * site's code themes, the ones of the editor that replaces them.
 */
export async function highlightRunnerBlocks(html: string): Promise<string> {
	const blocks = [...html.matchAll(RUNNER_BLOCK_PATTERN)];
	const highlighted = await Promise.all(
		blocks.map(([, language, escaped]) =>
			highlightCode(unescapeHtml(escaped ?? ""), language),
		),
	);
	let index = 0;
	return html.replace(
		RUNNER_BLOCK_PATTERN,
		(_whole, language: string) =>
			`<div class="${RUNNER_BLOCK_CLASS}" data-language="${language}">${highlighted[index++]}</div>`,
	);
}

/// A code block of rendered and sanitized Markdown, with its language when
/// the fence gave one. The blocks of a runnable wrapper stay out of it.
const CODE_BLOCK_PATTERN =
	/(?<!<div class="code-runner-block"[^>]*>)<pre><code(?: class="language-([^"\s]*)")?>([\s\S]*?)<\/code><\/pre>/g;

/**
 * Highlights the code blocks of rendered Markdown with the site's code
 * themes, the way `highlightQuestionCodeBlocks` does for an island.
 */
export async function highlightCodeBlocks(html: string): Promise<string> {
	const blocks = [...html.matchAll(CODE_BLOCK_PATTERN)];
	const highlighted = await Promise.all(
		blocks.map(([, language, escaped]) =>
			highlightCode(unescapeHtml(escaped ?? "").replace(/\n$/, ""), language),
		),
	);
	let index = 0;
	return html.replace(CODE_BLOCK_PATTERN, () => highlighted[index++] ?? "");
}

/** Renders a Markdown string as a block of sanitized HTML. */
export function renderMarkdown(text: string): string {
	if (!takesHtmlPath(text, MAX_HTML_DOCUMENT_LENGTH)) {
		return plainMd.render(text, { nonce: "" });
	}
	const nonce = newNonce();
	return sanitize(md.render(text, { nonce }), nonce, false);
}

/**
 * Renders a Markdown document whose title the page already shows, dropping
 * a level-one heading that opens it.
 */
export function renderMarkdownBody(text: string): string {
	const plain = !takesHtmlPath(text, MAX_HTML_DOCUMENT_LENGTH);
	const parser = plain ? plainMd : md;
	const nonce = plain ? "" : newNonce();
	const env: RenderEnv = { nonce };
	const tokens = parser.parse(text, env);
	const opensWithTitle =
		tokens[0]?.type === "heading_open" && tokens[0].tag === "h1";
	const html = parser.renderer.render(
		opensWithTitle ? tokens.slice(3) : tokens,
		parser.options,
		env,
	);
	return plain ? html : sanitize(html, nonce, false);
}

/** Renders a Markdown string as a single inline fragment, with no wrapping `<p>`. */
export function renderMarkdownInline(text: string): string {
	if (!takesHtmlPath(text, MAX_HTML_INLINE_LENGTH)) {
		return plainMd.renderInline(text, { nonce: "" });
	}
	const nonce = newNonce();
	return sanitize(md.renderInline(text, { nonce, inline: true }), nonce, true);
}
