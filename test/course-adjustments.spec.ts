import { db } from "@/db";
import { expect, type Page, test } from "./fixtures";
import {
	type AdjustableExam,
	addExam,
	adjust,
	adjustableExam,
} from "./stories/adjustment-support";
import { logInAs, resetDatabase } from "./stories/helpers";

// The instructor's page with the adjustments of the whole course, and the badge of sanctions in the roster.
// Ana has a penalty on the first exam and a revoked one on the second, Bia a zeroed grade on the second, Caio a bonus.

test.beforeEach(resetDatabase);

/// The course with adjustments on two exams, and the instructor signed in.
async function world(page: Page, prefix: string): Promise<AdjustableExam> {
	const w = await adjustableExam(prefix);
	await addExam(w, "second-exam", ["q-one"]);
	await adjust(w, [w.ana.username], {
		op: "FACTOR",
		value: "0.5",
		reason: "Copied from a neighbour",
		notes: "Seen twice by the proctor",
	});
	const [revoked] = await adjust(w, [w.ana.username], {
		op: "FACTOR",
		value: "0.8",
		reason: "Talked during the exam",
		exam: "second-exam",
	});
	await adjust(w, [w.caio.username], { reason: "Extra credit" });
	await adjust(w, [w.bia.username], {
		op: "FACTOR",
		value: "0",
		reason: "Left with the paper",
		exam: "second-exam",
	});
	await db.examAdjustment.revoke(
		{
			course: w.course.id,
			exam: "second-exam",
			publicId: revoked?.publicId ?? "",
		},
		{ actor: w.teacher },
	);
	await logInAs(page, w.teacher);
	return w;
}

/// The data rows of the adjustments table.
const rows = (page: Page) =>
	page.getByRole("table", { name: "Course adjustments" }).locator("tbody tr");

test("the page lists the active sanctions of every exam, newest first", async ({
	page,
}) => {
	const w = await world(page, "ca-list");
	await page.goto(`${w.href}/adjustments`);

	await expect(rows(page)).toHaveCount(2);
	await expect(rows(page).nth(0)).toContainText("Bia Lima");
	await expect(rows(page).nth(0)).toContainText("second-exam");
	await expect(rows(page).nth(0)).toContainText("Zeroed");
	await expect(rows(page).nth(1)).toContainText("Ana Prado");
	await expect(rows(page).nth(1)).toContainText("Adjust exam");
	await expect(rows(page).nth(1)).toContainText("Penalty ×0.5");
	await expect(page.getByText("Caio Nunes")).toHaveCount(0);
});

test("the reason and the internal note are shown apart", async ({ page }) => {
	const w = await world(page, "ca-messages");
	await page.goto(`${w.href}/adjustments`);

	const ana = rows(page).filter({ hasText: "Ana Prado" });
	await expect(
		ana.getByRole("group", { name: "Student feedback" }),
	).toContainText("Copied from a neighbour");
	await expect(
		ana.getByRole("group", { name: "Instructor's notes" }),
	).toContainText("Seen twice by the proctor");
	const bia = rows(page).filter({ hasText: "Bia Lima" });
	await expect(
		bia.getByRole("group", { name: "Instructor's notes" }),
	).toHaveCount(0);
});

test("the filters are links that narrow the list", async ({ page }) => {
	const w = await world(page, "ca-filters");
	await page.goto(`${w.href}/adjustments`);

	await page.getByRole("link", { name: "All adjustments" }).click();
	await expect(rows(page)).toHaveCount(3);
	await expect(page.getByText("Caio Nunes")).toBeVisible();
	await expect(page.getByText("Bonus +10")).toBeVisible();

	await page.getByRole("link", { name: "Revoked" }).click();
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page).first()).toContainText("Ana Prado");
	await expect(rows(page).first()).toContainText("Talked during the exam");
	await expect(
		rows(page).first().getByRole("button", { name: "Revoke" }),
	).toHaveCount(0);

	await page.getByRole("link", { name: "All", exact: true }).click();
	await expect(rows(page)).toHaveCount(4);
});

test("the student filter keeps one student and clears", async ({ page }) => {
	const w = await world(page, "ca-student");
	await page.goto(`${w.href}/adjustments?student=${w.ana.username}&status=all`);

	await expect(rows(page)).toHaveCount(2);
	await expect(rows(page).filter({ hasText: "Bia Lima" })).toHaveCount(0);
	await expect(page.getByText("Only Ana Prado")).toBeVisible();

	await page.getByRole("link", { name: "Clear filter" }).click();
	await expect(page.getByText("Only Ana Prado")).toHaveCount(0);
	await expect(page).not.toHaveURL(/student=/);

	await page.goto(`${w.href}/adjustments?student=nobody-here`);
	await expect(rows(page)).toHaveCount(0);
	await expect(
		page.getByText("No adjustments match these filters."),
	).toBeVisible();
});

test("revoking from the page takes the row out of the default view", async ({
	page,
}) => {
	const w = await world(page, "ca-revoke");
	await page.goto(`${w.href}/adjustments`);

	await rows(page)
		.filter({ hasText: "Bia Lima" })
		.getByRole("button", { name: "Revoke" })
		.click();
	await page
		.getByRole("dialog", { name: "Revoke adjustment" })
		.getByRole("button", { name: "Revoke adjustment", exact: true })
		.click();

	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page).first()).toContainText("Ana Prado");
});

test("editing from the page changes the adjustment", async ({ page }) => {
	const w = await world(page, "ca-edit");
	await page.goto(`${w.href}/adjustments`);

	await rows(page)
		.filter({ hasText: "Ana Prado" })
		.getByRole("button", { name: "Edit" })
		.click();
	const dialog = page.getByRole("dialog", { name: "Edit adjustment" });
	await dialog.getByLabel(/^Reason/).fill("Reconsidered");
	await dialog.getByRole("button", { name: "Save" }).click();

	await expect(rows(page).filter({ hasText: "Ana Prado" })).toContainText(
		"Reconsidered",
	);
});

test("the roster badges the students with active sanctions and links to their list", async ({
	page,
}) => {
	const w = await world(page, "ca-roster");
	await page.goto(`${w.href}/roster`);

	const table = page.getByRole("table");
	await expect(
		table.getByRole("row").filter({ hasText: "Ana Prado" }),
	).toContainText("1 sanction");
	await expect(
		table.getByRole("row").filter({ hasText: "Bia Lima" }),
	).toContainText("1 sanction");
	await expect(
		table.getByRole("row").filter({ hasText: "Caio Nunes" }),
	).not.toContainText("sanction");
	await expect(
		table.getByRole("row").filter({ hasText: "Davi Rocha" }),
	).not.toContainText("sanction");

	await table.getByRole("link", { name: "1 sanction" }).first().click();
	await expect(page).toHaveURL(/\/adjustments\?student=/);
	await expect(rows(page)).toHaveCount(1);
});

test("the students card of the sidebar leads to the page", async ({ page }) => {
	const w = await world(page, "ca-nav");
	await page.goto(`${w.href}/roster`);

	await page.getByRole("link", { name: "Adjustments", exact: true }).click();
	await expect(page).toHaveURL(/\/adjustments$/);
	await expect(
		page.getByRole("heading", { name: "Course adjustments" }),
	).toBeVisible();
});

test("a student cannot open the page", async ({ page }) => {
	const w = await world(page, "ca-student-access");
	await page.context().clearCookies();
	await logInAs(page, w.ana);

	const response = await page.goto(`${w.href}/adjustments`);
	expect(response?.status()).toBe(403);
	await expect(page.getByText("Seen twice by the proctor")).toHaveCount(0);
});
