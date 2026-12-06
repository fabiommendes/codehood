/**
 * The style kit of the interactive components, built the way the server's
 * build does it, and the record that ties a copy of it to its source.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { build } from "vite";

/// What `src/fixtures/components/kit.json` holds: which kit the copies of it
/// elsewhere (the `codehood-components` checkout) must have.
export interface KitRecord {
	sha256: string;
	bytes: number;
	daisyui: string;
}

/**
 * The final CSS of `src/styles/component-kit.css`: imports inlined, minified.
 *
 * It is the stylesheet that the page build emits as a hashed asset, so a copy
 * of it can be compared with what the server serves.
 */
export async function buildComponentKit(root: string): Promise<string> {
	const result = await build({
		configFile: false,
		logLevel: "warn",
		root,
		build: {
			write: false,
			cssMinify: "lightningcss",
			rollupOptions: {
				input: path.join(root, "src/styles/component-kit.css"),
			},
		},
	});
	const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) =>
		"output" in item ? item.output : [],
	);
	const asset = outputs.find(
		(output) => output.type === "asset" && output.fileName.endsWith(".css"),
	);
	if (asset?.type !== "asset") {
		throw new Error("the build of component-kit.css emitted no stylesheet");
	}
	return typeof asset.source === "string"
		? asset.source
		: Buffer.from(asset.source).toString("utf8");
}

/// The record of `css`, with the version of daisyUI installed under `root`.
export function kitRecord(root: string, css: string): KitRecord {
	const daisyui = JSON.parse(
		readFileSync(path.join(root, "node_modules/daisyui/package.json"), "utf8"),
	) as { version: string };
	return {
		sha256: createHash("sha256").update(css).digest("hex"),
		bytes: Buffer.byteLength(css),
		daisyui: daisyui.version,
	};
}
