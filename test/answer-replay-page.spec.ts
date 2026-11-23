/**
 * The replay of one answer (RFC
 * `dev/rfc/replay-de-uma-resposta-e-registro-de-suspeitas.md`, "A tela"), on
 * the histories the seed leaves in `test-02`: hopper (exact times, paste,
 * full wipe, code that starts from unseen text), hamilton (marker, rebase,
 * saved answer that differs, events) and liskov (old batches, a limit).
 */
import { prisma } from "@/db/client";
import { urls } from "@/urls";
import { expect, type Page, test } from "./fixtures";
import { logInAs } from "./stories/helpers";

const exam = urls
	.course({ discipline: "cs101", instructor: "ada", edition: "2026-2" })
	.exam("test-02");
const ESSAY = "prolog-caso-base";
const JS = "js-double-it";
const PY = "py-count-up";

async function attemptOf(username: string): Promise<string> {
	const response = await prisma.response.findFirstOrThrow({
		where: {
			author: { username },
			exam: {
				slug: "test-02",
				course: {
					edition: { slug: "2026-2" },
					instructor: { username: "ada" },
				},
			},
		},
		select: { publicId: true },
	});
	return response.publicId;
}

async function open(
	page: Page,
	username: string,
	question: string,
	query?: { t?: number; present?: boolean },
) {
	await logInAs(page, { username: "ada" });
	await page.goto(exam.replay(await attemptOf(username), question, query));
}

function segments(page: Page, type?: string) {
	const all = page.getByTestId("replay-segment");
	return type ? all.and(page.locator(`[data-type="${type}"]`)) : all;
}

test("the attempt page links an answer with a history to its replay", async ({
	page,
}) => {
	await logInAs(page, { username: "ada" });
	await page.goto(exam.attempt("hopper"));
	const link = page.getByTestId("answer-edit-history-replay").first();
	await link.locator("xpath=ancestor::details").locator("summary").click();
	await link.click();
	await expect(page).toHaveURL(exam.replay(await attemptOf("hopper"), ESSAY));
	await expect(page.getByTestId("answer-replay")).toBeVisible();
});

test("a typed, pasted and wiped essay matches its saved answer on exact times", async ({
	page,
}) => {
	await open(page, "hopper", ESSAY);
	await expect(page.getByTestId("replay-check")).toHaveAttribute(
		"data-check",
		"matches",
	);
	await expect(page.getByTestId("replay-precision")).toHaveAttribute(
		"data-precision",
		"exact",
	);
	// The paste is large, so it is listed as a large insertion that is also a paste.
	const paste = page
		.getByTestId("replay-segment")
		.and(page.locator('[data-attention~="paste"]'));
	await expect(paste).toHaveCount(1);
	await expect(segments(page, "wipe")).toHaveCount(1);
	await expect(segments(page, "wipe")).toHaveAttribute(
		"data-attention",
		"wipe",
	);

	// The paste segment shows the text with the pasted block shaded.
	await paste.click();
	await expect(page.getByTestId("replay-text").locator("mark")).toContainText(
		"encerra a recursão",
	);
	// After the wipe the text is empty, and the next segment brings it back.
	await segments(page, "wipe").click();
	await expect(page.getByTestId("replay-text")).toHaveText("");
	await page.getByTestId("replay-next").click();
	await expect(page.getByTestId("replay-text")).toContainText(
		"encerra a recursão",
	);
});

test("the player plays to the end and the bar seeks", async ({ page }) => {
	await open(page, "hopper", ESSAY, { t: 0 });
	const position = page.getByTestId("replay-position");
	await expect(position).toHaveAttribute("data-applied", "0");
	await page.getByTestId("answer-replay").locator("select").selectOption("16");
	await page.getByTestId("replay-play").click();
	await expect(position).not.toHaveAttribute("data-applied", "0");
	await page.getByTestId("replay-play").click();
	await page.getByTestId("replay-seek").fill("0");
	await expect(position).toHaveAttribute("data-applied", "0");
});

test("a saved answer that differs, a marker and a rebase are shown as such, with the events", async ({
	page,
}) => {
	await open(page, "hamilton", ESSAY);
	await expect(page.getByTestId("replay-check")).toHaveAttribute(
		"data-check",
		"differs",
	);
	// The page's marker arrived before the rebase, so the two are one gap.
	await expect(segments(page, "gap:marker")).toHaveCount(0);
	await expect(segments(page, "gap:rebase")).toContainText("input-lost");
	await expect(segments(page, "gap:final")).toHaveCount(1);
	const events = page.getByTestId("replay-event");
	await expect(events.and(page.locator('[data-type="paste"]'))).toHaveCount(1);
	await expect(events.and(page.locator('[data-type="blur"]'))).toHaveCount(1);
});

test("old batches give approximate times, and a limit is marked at the end", async ({
	page,
}) => {
	await open(page, "liskov", ESSAY);
	await expect(page.getByTestId("replay-precision")).toHaveAttribute(
		"data-precision",
		"approximate",
	);
	await expect(page.getByTestId("replay-state")).toHaveAttribute(
		"data-state",
		"incomplete",
	);
	// The batch over the limit was refused, so what was recorded is the saved answer.
	await expect(page.getByTestId("replay-check")).toHaveAttribute(
		"data-check",
		"matches",
	);
	await expect(segments(page, "gap:limit")).toHaveCount(1);
});

test("code opens in the read-only editor and starts with the unseen text as a gap", async ({
	page,
}) => {
	await open(page, "hopper", JS);
	await expect(segments(page, "gap:start")).toHaveCount(1);
	await expect(page.getByTestId("replay-code")).toHaveAttribute(
		"data-code",
		/console\.log\(n \* 2\);/,
	);
	await expect(page.locator(".cm-content")).toHaveAttribute(
		"aria-readonly",
		"true",
	);
	// The chips lead to the other answers of the attempt with a history.
	await page.getByRole("link", { name: "Q5" }).click();
	await expect(page).toHaveURL(exam.replay(await attemptOf("hopper"), ESSAY));
});

test("an answer with no history says so", async ({ page }) => {
	await open(page, "hopper", PY);
	await expect(page.getByTestId("replay-none")).toBeVisible();
	await expect(page.getByTestId("answer-replay")).toHaveCount(0);
});

test("the presentation mode is kept in the URL", async ({ page }) => {
	await open(page, "hopper", ESSAY);
	await page.getByTestId("replay-present").click();
	await expect(page).toHaveURL(/present=1/);
	await expect(page.getByTestId("replay-present-note")).toBeVisible();
	await page.getByTestId("replay-present").click();
	await expect(page).not.toHaveURL(/present=1/);
});

test("a student cannot open a replay", async ({ page }) => {
	await logInAs(page, { username: "hopper" });
	const response = await page.goto(
		exam.replay(await attemptOf("hopper"), ESSAY),
	);
	expect(response?.status()).not.toBe(200);
	await expect(page.getByTestId("answer-replay")).toHaveCount(0);
});
