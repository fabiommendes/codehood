import { expect, test } from "@playwright/test";
import type { ResolvedComponent } from "@/db";
import {
	claimScripts,
	componentNames,
	embedComponents,
} from "@/ui/component-embed";
import {
	renderMarkdown,
	renderMarkdownBody,
	renderMarkdownInline,
} from "@/ui/markdown";

/// A component of the course, built and served.
const READY: ResolvedComponent = {
	kind: "ready",
	tag: "codehood-u-abc123",
	scriptUrl: "/components/aa/component.js",
	assetBase: "/components/aa/assets/",
};

/// The names a rendered text embeds.
function embeds(markdown: string): string[] {
	return componentNames(renderMarkdown(markdown));
}

test.describe("the marker", () => {
	test("![text](name.component) becomes a marker with the escaped text", () => {
		const html = renderMarkdown('![A <b> & "q"](pendulo.component)');
		expect(html).toBe(
			'<p><span class="component-embed" data-component="pendulo">A &lt;b&gt; &amp; "q"</span></p>\n',
		);
		expect(componentNames(html)).toEqual(["pendulo"]);
	});

	test("the body renderer, which a resource page uses, has the marker too", () => {
		expect(
			componentNames(renderMarkdownBody("# Title\n\n![a](x_1-y.component)")),
		).toEqual(["x_1-y"]);
	});

	test("names come once each, in order of appearance", () => {
		expect(
			embeds("![a](b.component) ![c](a.component) ![d](b.component)"),
		).toEqual(["b", "a"]);
	});

	test("an image with another source stays an image", () => {
		for (const src of [
			"../x.component",
			"x.component?y",
			"x.component#y",
			"dir/x.component",
			"/x.component",
			"X.component",
			"1x.component",
			"x.component.png",
			"https://example.com/x.component",
			"x.png",
		]) {
			const html = renderMarkdown(`![a](${src})`);
			expect(componentNames(html), src).toEqual([]);
			expect(html, src).toContain("<img ");
		}
		expect(embeds(`![a](${"a".repeat(65)}.component)`)).toEqual([]);
		expect(embeds(`![a](${"a".repeat(64)}.component)`)).toEqual([
			"a".repeat(64),
		]);
	});

	test("an inline fragment has no marker, only the text", () => {
		expect(renderMarkdownInline("see ![the <demo>](x.component)")).toBe(
			"see the &lt;demo&gt;",
		);
	});

	test("a text too large for the sanitizer has no marker, and the image is an image", () => {
		const html = renderMarkdown(
			`![a](x.component)\n\n${"filler ".repeat(20_000)}`,
		);
		expect(componentNames(html)).toEqual([]);
		expect(html).toContain('<img src="x.component"');
	});
});

test.describe("an author cannot forge a marker", () => {
	const FORGED = [
		'<span class="component-embed" data-component="x">t</span>',
		'<span class="component-embed">t</span>',
		'<span data-component="x">t</span>',
		'<p class="component-embed" data-component="x">t</p>',
		'<div class="component-embed" data-component="x">t</div>',
		'<codehood-u-abc123 asset-base="https://evil.example/">t</codehood-u-abc123>',
		'<script src="/components/aa/component.js"></script>',
		'<astro-island component-url="/components/aa/component.js"></astro-island>',
	];

	test("raw HTML keeps neither the class nor the attribute, and no name comes out", () => {
		for (const raw of FORGED) {
			for (const html of [
				renderMarkdown(raw),
				renderMarkdownBody(raw),
				renderMarkdown(`before\n\n${raw}\n\nafter`),
				renderMarkdown(`> ${raw}`),
			]) {
				expect(componentNames(html), raw).toEqual([]);
				expect(html, raw).not.toContain("component-embed");
				expect(html, raw).not.toContain("data-component");
				expect(html, raw).not.toContain("codehood-u-");
				expect(html, raw).not.toContain("<script");
				expect(html, raw).not.toContain("astro-island");
			}
		}
	});

	test("the text of a forged span survives as plain text", () => {
		const html = renderMarkdown(
			'<span class="component-embed" data-component="x">visible</span>',
		);
		expect(html).toBe("<p><span>visible</span></p>\n");
	});

	test("the marker spelled in code, a link title or an alt stays escaped", () => {
		const marker = '<span class="component-embed" data-component="x">t</span>';
		for (const markdown of [
			`\`${marker}\``,
			`\`\`\`html\n${marker}\n\`\`\``,
			`[a](https://example.com "${marker.replaceAll('"', "&quot;")}")`,
			`![${marker}](x.png)`,
			`    ${marker}`,
		]) {
			expect(embeds(markdown), markdown).toEqual([]);
		}
	});

	test("the text path of an oversized document escapes the markup", () => {
		const html = renderMarkdown(
			`<span class="component-embed" data-component="x">t</span>\n\n${"filler ".repeat(20_000)}`,
		);
		expect(componentNames(html)).toEqual([]);
	});

	test("a guessed nonce does not help", () => {
		const html = renderMarkdown(
			'<span class="n00component-embed" data-n00component="x">t</span>',
		);
		expect(componentNames(html)).toEqual([]);
	});

	test("no nonce is left in a finished render", () => {
		const html = renderMarkdown("![a](x.component)");
		expect(html).not.toMatch(/n[0-9a-f]{24}/);
	});
});

test.describe("embedComponents", () => {
	const KIT = "/_astro/component-kit.AbC123.css";
	const html = (text: string, name = "x") =>
		`<p><span class="component-embed" data-component="${name}">${text}</span></p>`;

	test("a ready component becomes its element, with the text inside until it mounts", () => {
		const out = embedComponents(html("Pendulum"), new Map([["x", READY]]), KIT);
		expect(out.html).toBe(
			'<p><codehood-u-abc123 aria-label="Pendulum" asset-base="/components/aa/assets/" kit-href="/_astro/component-kit.AbC123.css">Pendulum</codehood-u-abc123></p>',
		);
		expect(out.scripts).toEqual(["/components/aa/component.js"]);
	});

	test("the aria-label is escaped, and the text keeps the markup it came with", () => {
		const out = embedComponents(
			html('a &lt;b&gt; &amp; "q"'),
			new Map([["x", READY]]),
			KIT,
		);
		expect(out.html).toContain('aria-label="a &lt;b&gt; &amp; &quot;q&quot;"');
		expect(out.html).toContain('>a &lt;b&gt; &amp; "q"</codehood-u-abc123>');
	});

	test("a value from the resolver cannot break out of its attribute or name a foreign tag", () => {
		const hostile = embedComponents(
			html("t"),
			new Map<string, ResolvedComponent>([
				["x", { ...READY, assetBase: '"><script>alert(1)</script>' }],
			]),
			KIT,
		);
		expect(hostile.html).not.toContain("<script");
		expect(hostile.html).toContain("&quot;&gt;&lt;script&gt;");
		for (const tag of ["script", "codehood-u-a b", "div", "codehood-u-<x>"]) {
			const out = embedComponents(
				html("t"),
				new Map<string, ResolvedComponent>([["x", { ...READY, tag }]]),
				KIT,
			);
			expect(out.html).toBe("<p>t</p>");
			expect(out.scripts).toEqual([]);
		}
	});

	test("the kit URL is escaped into its attribute and only ready components get it", () => {
		const out = embedComponents(
			html("t") + html("p", "p"),
			new Map<string, ResolvedComponent>([
				["x", READY],
				["p", { kind: "pending" }],
			]),
			'/a.css" onload="alert(1)',
		);
		expect(out.html).toContain('kit-href="/a.css&quot; onload=&quot;alert(1)"');
		expect(out.html).not.toContain(' onload="');
		expect(out.html.match(/kit-href=/g)).toHaveLength(1);
	});

	test("scripts come once per script, whatever the number of markers", () => {
		const out = embedComponents(
			html("a", "x") + html("b", "y") + html("c", "x"),
			new Map<string, ResolvedComponent>([
				["x", READY],
				["y", { ...READY, tag: "codehood-u-other" }],
			]),
			KIT,
		);
		expect(out.scripts).toEqual(["/components/aa/component.js"]);
		expect(out.html.match(/<codehood-u-/g)).toHaveLength(3);
	});

	test("pending and failed leave the text and a note, unknown only the text", () => {
		const resolved = new Map<string, ResolvedComponent>([
			["p", { kind: "pending" }],
			["f", { kind: "failed" }],
			["u", { kind: "unknown" }],
		]);
		const out = embedComponents(
			html("P", "p") + html("F", "f") + html("U", "u") + html("N", "none"),
			resolved,
			KIT,
		);
		expect(out.scripts).toEqual([]);
		expect(out.html).toContain("P <em");
		expect(out.html).toMatch(
			/Component p: build pending|Componente p: build pendente/,
		);
		expect(out.html).toMatch(
			/Component f: build failed|Componente f: o build falhou/,
		);
		expect(out.html).toContain("<p>U</p>");
		expect(out.html).toContain("<p>N</p>");
		expect(out.html).not.toContain("component-embed");
	});

	test("a page loads each script once, though several surfaces embed it", () => {
		const page = {};
		expect(claimScripts(page, ["a", "b"])).toEqual(["a", "b"]);
		expect(claimScripts(page, ["b", "c"])).toEqual(["c"]);
		expect(claimScripts({}, ["a"])).toEqual(["a"]);
	});
});
