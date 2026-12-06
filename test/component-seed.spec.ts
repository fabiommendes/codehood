import { expect, test } from "./fixtures";
import { logInAs } from "./stories/helpers";

/// The interactive components of the seed, on the pages that embed them: the
/// built `sorting`, the `broken` one whose build failed, and a name nobody pushed.

test.use({ seeded: true });

const COURSE = "/cs101/ada_2026-2";

/// The script-src directive of the policy a page was served with.
function scriptSrc(policies: string): string {
	return (
		policies
			.split(/;\s*/)
			.find((directive) => directive.startsWith("script-src ")) ?? ""
	);
}

test("a student sees the sorting component mounted under the CSP", async ({
	page,
}) => {
	await logInAs(page, { username: "student" });
	const response = await page.goto(`${COURSE}/resources/sorting-demo`);

	const policy = (await response?.headerValue("content-security-policy")) ?? "";
	const directive = scriptSrc(policy);
	expect(directive).toContain("/_astro/");
	expect(directive).toContain("/components/");
	expect(directive).not.toContain("'self'");
	expect(directive).not.toContain("'strict-dynamic'");

	const element = page.locator(`[aria-label="Sorting algorithms"]`);
	await expect(element).toHaveCount(1);
	const tag = await element.evaluate((el) => el.localName);
	expect(tag).toMatch(/^codehood-u-[0-9a-f]+$/);
	expect(
		await page.evaluate((name) => customElements.get(name) !== undefined, tag),
		"the component script defined its element",
	).toBe(true);
	expect(await element.evaluate((el) => el.shadowRoot !== null)).toBe(true);
	// Ten values, ten bars. Playwright locators go through open shadow roots.
	await expect(element.locator("g.bar")).toHaveCount(10);
	await expect(page.locator(`script[src^="/components/"]`)).toHaveCount(1);
});

test("the lecture notes embed the component too", async ({ page }) => {
	await logInAs(page, { username: "student" });
	await page.goto(`${COURSE}/resources/w04-recursion-notes`);
	await expect(
		page.locator(`[aria-label="Sorting algorithms, step by step"] g.bar`),
	).toHaveCount(10);
});

test("a student sees only the text of a failed or unknown component", async ({
	page,
}) => {
	await logInAs(page, { username: "student" });
	await page.goto(`${COURSE}/resources/component-states`);
	await expect(page.getByText("Broken counter", { exact: true })).toBeVisible();
	await expect(page.getByText("Missing chart", { exact: true })).toBeVisible();
	await expect(page.getByText(/Component broken:/)).toHaveCount(0);
});

test("the instructor is told why the broken component shows nothing", async ({
	page,
}) => {
	await logInAs(page, { username: "ada" });
	await page.goto(`${COURSE}/resources/component-states`);
	// A server with no builder installed cannot tell a failed build from one that
	// waits, so the note is "pending" there and "failed" with the builder.
	await expect(
		page.getByText(/Component broken: build (pending|failed)/),
	).toBeVisible();
	await expect(page.getByText(/Component missing:/)).toHaveCount(0);
});
