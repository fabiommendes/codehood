import { expect, type Page, takeCspViolations, test } from "./fixtures";
import { logInAs } from "./stories/helpers";

// A signed-in page carries an island (the report dialog), so it defines `astro-island`.
test.use({ seeded: true });

/// Opens a page of the seed that carries an island.
async function openIslandPage(page: Page): Promise<void> {
	await logInAs(page, { username: "student" });
	await page.goto("/home");
}

/// A same-origin file that is not in `/_astro/`, like a resource an instructor named `x.js`.
const PROBE_PATH = "/files/0000/probe.js";

/// Serves {@link PROBE_PATH} as a module that records that it ran.
async function serveProbe(page: Page): Promise<void> {
	await page.route(`**${PROBE_PATH}`, (route) =>
		route.fulfill({
			contentType: "text/javascript",
			body: "window.__probe = (window.__probe ?? 0) + 1; export default () => () => {};",
		}),
	);
}

/// Adds an `astro-island` that points at {@link PROBE_PATH}, as markup an author could inject.
async function injectIsland(page: Page): Promise<void> {
	await page.evaluate((url) => {
		const island = document.createElement("astro-island");
		island.setAttribute("uid", "injected");
		island.setAttribute("component-url", url);
		island.setAttribute("renderer-url", url);
		island.setAttribute("before-hydration-url", url);
		island.setAttribute("component-export", "default");
		island.setAttribute("client", "load");
		island.setAttribute("opts", JSON.stringify({ name: "X", value: true }));
		island.setAttribute("props", "{}");
		document.body.append(island);
	}, PROBE_PATH);
}

test("the policy of a page names /_astro/ and hashes, never 'self' or 'strict-dynamic'", async ({
	page,
}) => {
	const response = await page.goto("/login");
	const policies =
		(await response?.headerValue("content-security-policy")) ?? "";
	const astro =
		policies.split(/,\s*(?=[a-z-]+-src|base-uri|frame-ancestors)/)[0] ?? "";
	const scriptSrc =
		astro
			.split(/;\s*/)
			.find((directive) => directive.startsWith("script-src ")) ?? "";

	expect(scriptSrc).toContain("/_astro/");
	expect(scriptSrc).toMatch(/ http\S*\/components\/(?= |$)/);
	expect(scriptSrc).toContain("'sha256-");
	expect(scriptSrc).not.toContain("'self'");
	expect(scriptSrc).not.toContain("'strict-dynamic'");
	expect(policies).toContain("object-src 'none'");
	expect(policies).toContain("base-uri 'self'");
});

test("an injected astro-island does not import a module from outside /_astro/", async ({
	page,
}) => {
	await serveProbe(page);
	await openIslandPage(page);
	expect(
		await page.evaluate(() => customElements.get("astro-island") !== undefined),
		"the page defines the island element, or the test proves nothing",
	).toBe(true);

	await injectIsland(page);
	// The loader retries a refused import after a second.
	await page.waitForTimeout(1500);

	expect(
		await page.evaluate(() => (window as { __probe?: number }).__probe),
	).toBe(undefined);
	const violations = takeCspViolations();
	expect(violations.length).toBeGreaterThan(0);
	expect(violations.join("\n")).toContain("script-src");
});

test("control: the same island imports the module when script-src allows 'self'", async ({
	page,
}) => {
	await serveProbe(page);
	await page.route("**/home", async (route) => {
		const response = await route.fetch();
		const headers = response.headers();
		const policy = headers["content-security-policy"] ?? "";
		await route.fulfill({
			response,
			headers: {
				...headers,
				"content-security-policy": policy.replace(
					/script-src [^ ]*\/_astro\//,
					"script-src 'self'",
				),
			},
		});
	});
	await openIslandPage(page);
	expect(
		await page.evaluate(() => customElements.get("astro-island") !== undefined),
	).toBe(true);

	await injectIsland(page);

	await expect
		.poll(() => page.evaluate(() => (window as { __probe?: number }).__probe))
		.toBeGreaterThan(0);
	expect(takeCspViolations()).toEqual([]);
});
