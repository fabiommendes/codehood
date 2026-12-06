import { installBuild } from "./component-artifact-world";
import { expect, test } from "./fixtures";

/// `/components/<hash>/...` over HTTP: no session, no redirect, the headers of the route.

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';

test("the route serves a build with its headers and answers 404 elsewhere", async ({
	request,
}) => {
	const script = `window.x = ${Math.random()};`;
	const hash = await installBuild({
		"component.js": script,
		"assets/img/p.png": "png-bytes",
		"assets/p.svg": SVG,
		"assets/p.html": "<b>x</b>",
	});

	const js = await request.get(`/components/${hash}/component.js`, {
		maxRedirects: 0,
	});
	expect(js.status()).toBe(200);
	expect(await js.text()).toBe(script);
	expect(js.headers()).toMatchObject({
		"content-type": "text/javascript; charset=utf-8",
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer",
		"cache-control": "public, max-age=31536000, immutable",
	});
	expect(js.headers()["content-disposition"]).toBeUndefined();
	// The middleware adds the app-wide policy to every response; only the SVG
	// carries the route's own `sandbox`.
	expect(js.headers()["content-security-policy"] ?? "").not.toContain(
		"sandbox",
	);

	const png = await request.get(`/components/${hash}/assets/img/p.png`);
	expect(png.status()).toBe(200);
	expect(png.headers()["content-type"]).toBe("image/png");

	const svg = await request.get(`/components/${hash}/assets/p.svg`);
	expect(svg.status()).toBe(200);
	expect(svg.headers()["content-type"]).toBe("image/svg+xml");
	expect(svg.headers()["content-security-policy"]).toContain("sandbox");

	for (const path of [
		`${hash}/assets/p.html`,
		`${hash}/assets/missing.png`,
		`${hash}/assets`,
		`${hash}/assets/`,
		`${hash}/assets/..%2Fcomponent.js`,
		`${hash}`,
		`${"0".repeat(64)}/component.js`,
		"nothex/component.js",
	]) {
		const response = await request.get(`/components/${path}`, {
			maxRedirects: 0,
		});
		expect(response.status(), path).toBe(404);
		expect(response.headers()["x-content-type-options"], path).toBe("nosniff");
	}
});
