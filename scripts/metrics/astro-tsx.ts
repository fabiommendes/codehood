/**
 * FTA reads TypeScript and TSX only. Each `.astro` file is converted with
 * `convertToTSX` from `@astrojs/compiler`, the same conversion the Astro
 * language server type-checks: the frontmatter as top-level code, then the
 * template as one JSX expression, so its branches and `.map`s count. The
 * conversion adds a fixed tail per file (an empty component function and the
 * `Astro` global), which is why the snapshot keeps `.astro` as its own type.
 */

import { convertToTSX } from "@astrojs/compiler";
import ts from "typescript-6";

/// Static imports and side-effect imports, possibly spanning several lines.
const IMPORT =
	/^[ \t]*import\s+(?:[^;]*?\sfrom\s*)?["'][^"'\n]+["'];?[ \t]*$/gm;

/**
 * A bundled `<script>` becomes `{() => { … }}` inside the template, imports
 * included, and an `import` inside a function does not parse. Those imports
 * are hoisted to the top of the file, where they add no complexity.
 */
function hoistScriptImports(code: string): string {
	const template = code.indexOf("\n<Fragment>");
	if (template < 0) return code;
	const hoisted: string[] = [];
	const body = code.slice(template).replace(IMPORT, (statement) => {
		hoisted.push(statement.trim());
		return "";
	});
	return [...hoisted, code.slice(0, template) + body].join("\n");
}

/**
 * Astro lets the frontmatter `return` (a redirect), which no parser accepts
 * at the top level of a module. Each such `return` becomes a `throw`, an exit
 * of the same complexity.
 */
function topLevelReturnsToThrow(code: string): string {
	const file = ts.createSourceFile(
		"x.tsx",
		code,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TSX,
	);
	const returns: ts.ReturnStatement[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
		if (ts.isReturnStatement(node)) returns.push(node);
		ts.forEachChild(node, visit);
	};
	visit(file);
	let out = code;
	for (const node of returns.reverse()) {
		const start = node.getStart(file);
		const keyword = node.expression ? "throw" : "throw 0";
		out = out.slice(0, start) + keyword + out.slice(start + "return".length);
	}
	return out;
}

/**
 * The TSX of an Astro source. With `frontmatterOnly`, the template is left
 * out: the fallback for the few templates whose TSX does not parse (an
 * expression with several root elements is valid Astro, not valid JSX).
 */
export async function astroToTsx(
	source: string,
	filename: string,
	frontmatterOnly = false,
): Promise<string> {
	const converted = (await convertToTSX(source, { filename })).code;
	const template = converted.indexOf("\n<Fragment>");
	const code =
		frontmatterOnly && template >= 0 ? converted.slice(0, template) : converted;
	return topLevelReturnsToThrow(
		hoistScriptImports(code.replace(/\n\/\/# sourceMappingURL=\S+\s*$/, "\n")),
	);
}
