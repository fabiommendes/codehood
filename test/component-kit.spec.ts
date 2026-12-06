import { expect, test } from "./fixtures";
import { logInAs } from "./stories/helpers";

/// The style kit of the interactive components: the URL on each element, the
/// stylesheet it names, and the look of a control that adopts it in a shadow root.

test.use({ seeded: true });

const PAGE = "/cs101/ada_2026-2/resources/sorting-demo";
const ELEMENT = `[aria-label="Sorting algorithms"]`;

test("the element points at the kit stylesheet, which the CSP lets a shadow root adopt", async ({
	page,
}) => {
	await logInAs(page, { username: "student" });
	await page.addInitScript(() => {
		const violations: string[] = [];
		(window as unknown as { violations: string[] }).violations = violations;
		document.addEventListener("securitypolicyviolation", (event) => {
			violations.push(`${event.violatedDirective} ${event.blockedURI}`);
		});
	});
	await page.goto(PAGE);
	const element = page.locator(ELEMENT);
	const href = await element.getAttribute("kit-href");
	expect(href).toMatch(/^\/_astro\/component-kit\.[\w-]+\.css$/);

	const response = await page.request.get(href ?? "");
	expect(response.status()).toBe(200);
	expect(response.headers()["content-type"]).toMatch(/^text\/css/);
	const css = await response.text();
	for (const rule of [
		".btn-dash",
		".card-side",
		".join-vertical",
		".select-xl",
		".toggle",
		".range",
	]) {
		expect(css, `the kit has ${rule}`).toContain(rule);
	}

	const outcome = await element.evaluate(async (host, url) => {
		const link = document.createElement("link");
		link.rel = "stylesheet";
		link.href = url;
		const loaded = new Promise((resolve) => {
			link.onload = () => resolve("load");
			link.onerror = () => resolve("error");
		});
		host.shadowRoot?.prepend(link);
		return loaded;
	}, href ?? "");
	expect(outcome).toBe("load");
	expect(
		await page.evaluate(
			() => (window as unknown as { violations: string[] }).violations,
		),
	).toEqual([]);
});

for (const scheme of ["light", "dark"] as const) {
	test(`the controls of a shadow root with the kit look like the page's, ${scheme} theme`, async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme: scheme });
		await logInAs(page, { username: "student" });
		await page.goto(PAGE);
		const href = await page.locator(ELEMENT).getAttribute("kit-href");

		const diffs = await page.evaluate(async (url) => {
			const markup = `<div class="markup">
				<button class="btn btn-primary">Run</button>
				<select class="select"><option>A</option></select>
				<input class="input" value="x">
				<input type="range" class="range" value="40">
				<input type="checkbox" class="toggle" checked>
				<input type="checkbox" class="checkbox" checked>
				<input type="radio" class="radio" checked>
				<span class="badge badge-accent">b</span>
				<kbd class="kbd">K</kbd>
				<progress class="progress" value="30" max="100"></progress>
				<div class="join"><button class="btn join-item">1</button></div>
			</div>`;
			const light = document.createElement("div");
			light.innerHTML = markup;
			document.body.append(light);
			const host = document.createElement("div");
			document.body.append(host);
			const root = host.attachShadow({ mode: "open" });
			const link = document.createElement("link");
			link.rel = "stylesheet";
			link.href = url;
			const loaded = new Promise((resolve) => {
				link.onload = resolve;
			});
			root.append(link);
			const box = document.createElement("div");
			box.innerHTML = markup;
			root.append(...box.childNodes);
			await loaded;
			// A transition in flight would report a value between two styles.
			await new Promise((resolve) => setTimeout(resolve, 600));
			const a = light.querySelectorAll(".markup *");
			const b = root.querySelectorAll(".markup *");
			const out: string[] = [];
			a.forEach((x, i) => {
				const y = b[i];
				if (!y) return;
				for (const pseudo of [null, "::before", "::after"]) {
					const cx = getComputedStyle(x, pseudo);
					const cy = getComputedStyle(y, pseudo);
					for (const property of cx) {
						// `0%` on the page, `0px` in the minified kit: the same offset.
						if (property.startsWith("background-position")) continue;
						if (cx.getPropertyValue(property) !== cy.getPropertyValue(property))
							out.push(`${x.className} ${pseudo ?? ""} ${property}`);
					}
				}
			});
			return out;
		}, href ?? "");
		expect(diffs).toEqual([]);
	});
}
