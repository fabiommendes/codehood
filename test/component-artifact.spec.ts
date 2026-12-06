import { expect, test } from "@playwright/test";
import { db } from "@/db";
import { artifactHeaders } from "@/services/component-build";
import { componentAssetBase, componentScriptUrl, RESERVED_SLUGS } from "@/urls";
import { installBuild, scriptHashOf } from "./component-artifact-world";

/// The headers and the lookup of the artifact route, without the server.

test("components is a reserved top-level name", () => {
	expect(RESERVED_SLUGS.has("components")).toBe(true);
});

test("the URL helpers write the folder of the script hash", () => {
	expect(componentScriptUrl("ab12")).toBe("/components/ab12/component.js");
	expect(componentAssetBase("ab12")).toBe("/components/ab12/assets/");
});

test("artifactHeaders: the script and the assets are typed, immutable and unsniffable", () => {
	for (const path of ["component.js", "assets/a.png", "assets/d/f.woff2"]) {
		const headers = artifactHeaders(path);
		expect(headers, path).toMatchObject({
			"X-Content-Type-Options": "nosniff",
			"Referrer-Policy": "no-referrer",
			"Cache-Control": "public, max-age=31536000, immutable",
		});
		expect(headers).not.toHaveProperty("Content-Disposition");
		expect(headers).not.toHaveProperty("Content-Security-Policy");
	}
	expect(artifactHeaders("component.js")?.["Content-Type"]).toBe(
		"text/javascript; charset=utf-8",
	);
	expect(artifactHeaders("assets/a.png")?.["Content-Type"]).toBe("image/png");
});

test("artifactHeaders: an SVG is sandboxed and a type off the list is refused", () => {
	expect(artifactHeaders("assets/a.svg")).toMatchObject({
		"Content-Type": "image/svg+xml",
		"Content-Security-Policy":
			"sandbox; default-src 'none'; style-src 'unsafe-inline'",
	});
	for (const path of ["assets/a.html", "assets/a.js", "assets/a", "x.php"]) {
		expect(artifactHeaders(path), path).toBeNull();
	}
});

test("serveComponentFile: serves a listed file and refuses everything else with a 404", async () => {
	const script = `console.log("${Math.random()}")`;
	const hash = await installBuild({
		"component.js": script,
		"assets/p.png": "png",
		"assets/p.svg": "<svg/>",
		"assets/p.html": "<script>alert(1)</script>",
	});

	const ok = await db.blob.serveComponentFile(hash, "component.js");
	expect(ok.status).toBe(200);
	expect(await ok.text()).toBe(script);
	expect(ok.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");

	const svg = await db.blob.serveComponentFile(hash, "assets/p.svg");
	expect(svg.status).toBe(200);
	expect(svg.headers.get("Content-Security-Policy")).toContain("sandbox");

	const refused: [string | undefined, string | undefined][] = [
		[hash, "assets/nope.png"], // outside the build's files
		[hash, "assets/p.html"], // listed, but a type that is never served
		[hash, "../component.js"],
		[hash, undefined],
		[scriptHashOf("unknown"), "component.js"], // no build
		["../etc", "component.js"], // malformed folder
		[hash.toUpperCase(), "component.js"],
		[undefined, "component.js"],
	];
	for (const [folder, path] of refused) {
		const response = await db.blob.serveComponentFile(folder, path);
		expect(response.status, `${folder}/${path}`).toBe(404);
		expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
	}
});

test("serveComponentFile: a build that is not OK serves nothing", async () => {
	const hash = await installBuild(
		{ "component.js": `//${Math.random()}` },
		"FAILED",
	);
	const response = await db.blob.serveComponentFile(hash, "component.js");
	expect(response.status).toBe(404);
});
