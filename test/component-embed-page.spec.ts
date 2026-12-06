import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import { prisma } from "@/db/client";
import { persistedAssignmentFactory } from "@/fixtures/assignment.factory";
import { persistedCalendarEventFactory } from "@/fixtures/calendar-event.factory";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedTimeSlotFactory } from "@/fixtures/time-slot.factory";
import { courseHref } from "@/urls";
import { installBuild } from "./component-artifact-world";
import { expect, test } from "./fixtures";
import { logInAs, resetDatabase, seedUser } from "./stories/helpers";

/// Interactive components embedded in the texts of a course: the element that
/// mounts under the page's CSP, the placeholders, and every surface that takes
/// the marker.

test.beforeEach(resetDatabase);

const TAG = "codehood-u-test";

/// A `component.js` that defines the custom element, the way the build's wrapper does.
const SCRIPT = `(function () {
class C extends HTMLElement {
	connectedCallback() {
		if (this.shadowRoot) return;
		const root = this.attachShadow({ mode: "open" });
		root.innerHTML = '<p id="mounted"></p>';
		root.getElementById("mounted").textContent = "mounted " + this.getAttribute("asset-base");
	}
}
if (!customElements.get("${TAG}")) customElements.define("${TAG}", C);
})();
`;

/// A course with a student and a built, served component `sorting`.
async function setup() {
	const student = await seedUser({ role: "STUDENT" });
	const course = await persistedCourseFactory.create();
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const scriptHash = await installBuild({
		"component.js": `${SCRIPT}// ${Math.random()}`,
	});
	const build = await prisma.componentBuild.findFirstOrThrow({
		where: { scriptHash },
	});
	await prisma.component.create({
		data: {
			courseId: course.id,
			slug: "sorting",
			sourceHash: build.sourceHash,
			files: "[]",
			servedBuildId: build.id,
		},
	});
	// Built nowhere: pending for who writes, text for everyone else.
	await prisma.component.create({
		data: {
			courseId: course.id,
			slug: "waiting",
			sourceHash: "0".repeat(64),
			files: "[]",
		},
	});
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	return { student, course, href, scriptHash };
}

/// The `script-src` of the policy Astro sent with `response`.
function scriptSrc(policies: string): string {
	return (
		policies
			.split(/;\s*/)
			.find((directive) => directive.startsWith("script-src ")) ?? ""
	);
}

test("a resource page mounts the component under the CSP, loading its script once", async ({
	page,
}) => {
	const { student, course, href, scriptHash } = await setup();
	await db.resource.create(
		{
			course: course.id,
			slug: "demo",
			title: "Demo",
			data: {
				type: "MD",
				content:
					"Before.\n\n![Sorting demo](sorting.component)\n\nAnd again: ![Same](sorting.component)\n\n![Waiting](waiting.component)\n\n![Nobody](nobody.component)",
			},
		},
		FULL_ACCESS,
	);
	await logInAs(page, student);
	const response = await page.goto(`${href}/resources/demo`);

	const policy = (await response?.headerValue("content-security-policy")) ?? "";
	const directive = scriptSrc(policy);
	expect(directive).toContain("/_astro/");
	expect(directive).toContain("/components/");
	expect(directive).not.toContain("'self'");
	expect(directive).not.toContain("'strict-dynamic'");

	const elements = page.locator(TAG);
	await expect(elements).toHaveCount(2);
	await expect(elements.first()).toHaveAttribute("aria-label", "Sorting demo");
	expect(await elements.first().evaluate((el) => el.shadowRoot !== null)).toBe(
		true,
	);
	await expect(elements.first().locator("#mounted")).toHaveText(
		`mounted /components/${scriptHash}/assets/`,
	);
	await expect(page.locator(`script[src^="/components/"]`)).toHaveCount(1);

	// A student sees the text of a component that is not built, or does not exist.
	await expect(page.getByText("Waiting", { exact: true })).toBeVisible();
	await expect(page.getByText("Nobody", { exact: true })).toBeVisible();
	await expect(page.getByText("build pending")).toHaveCount(0);
	await expect(page.getByText("build pendente")).toHaveCount(0);
});

test("an instructor sees that a component is waiting for its build", async ({
	page,
}) => {
	const { course, href } = await setup();
	await db.resource.create(
		{
			course: course.id,
			slug: "demo",
			title: "Demo",
			data: { type: "MD", content: "![Waiting](waiting.component)" },
		},
		FULL_ACCESS,
	);
	await logInAs(page, { username: course.instructor.username });
	await page.goto(`${href}/resources/demo`);

	await expect(
		page.getByText(
			/Component waiting: build pending|Componente waiting: build pendente/,
		),
	).toBeVisible();
	await expect(page.locator(TAG)).toHaveCount(0);
	await expect(page.locator(`script[src^="/components/"]`)).toHaveCount(0);
});

test("a forged marker in the HTML of a resource does not mount a component", async ({
	page,
}) => {
	const { student, course, href } = await setup();
	await db.resource.create(
		{
			course: course.id,
			slug: "forged",
			title: "Forged",
			data: {
				type: "MD",
				content: [
					'<span class="component-embed" data-component="sorting">forged span</span>',
					"",
					`<${TAG} asset-base="https://evil.example/">forged element</${TAG}>`,
				].join("\n"),
			},
		},
		FULL_ACCESS,
	);
	await logInAs(page, student);
	await page.goto(`${href}/resources/forged`);

	await expect(page.getByText("forged span")).toBeVisible();
	await expect(page.locator(TAG)).toHaveCount(0);
	await expect(page.locator(`script[src^="/components/"]`)).toHaveCount(0);
});

test("the description of a meeting and the statement of an assignment embed components", async ({
	page,
}) => {
	const { student, course, href } = await setup();
	const timeSlot = await persistedTimeSlotFactory.create({ course: course.id });
	await persistedCalendarEventFactory.create({
		course: course.id,
		timeSlot: timeSlot.id,
		week: 1,
		description: "Look at ![Event demo](sorting.component) together.",
	});
	await persistedAssignmentFactory.create({
		course: course.id,
		slug: "with-demo",
		title: "With demo",
		body: "Play with ![Assignment demo](sorting.component) first.",
	});
	await logInAs(page, student);

	await page.goto(`${href}/schedule`);
	await expect(page.locator(TAG)).toHaveAttribute("aria-label", "Event demo");
	await expect(page.locator(`${TAG} >> #mounted`)).toBeVisible();

	await page.goto(`${href}/assignments/with-demo`);
	await expect(page.locator(TAG)).toHaveAttribute(
		"aria-label",
		"Assignment demo",
	);
	await expect(page.locator(`${TAG} >> #mounted`)).toBeVisible();
	await expect(page.locator(`script[src^="/components/"]`)).toHaveCount(1);
});
