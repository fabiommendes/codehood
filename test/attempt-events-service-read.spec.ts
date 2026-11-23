/**
 * `db.answerEdit.events`: what the course owner reads about the events of one
 * attempt (spec `dev/specs/telemetria-e-copiar-colar.md`, R20).
 *
 *   events({ course, exam, attempt }, { actor }) -> {   (attempt is a Response.publicId)
 *     collected: boolean,
 *     eventsIncompleteAt: Date | null,
 *     clockVersion: 1,
 *     events: { kind, perfMs, pageId, serverMs, precision, maxErrorMs, data }[],
 *   }
 *
 * Events come in order of server time. Writing them is in
 * `attempt-events-service-append.spec.ts`.
 */
import { expect, test } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import { NotAllowed, NotFound } from "@/core/error";
import { db } from "@/db";
import { prisma } from "@/db/client";
import { persistedUserFactory } from "@/fixtures/user.factory";
import {
	eventBatch,
	makeWorld,
	ref,
	sendEvents,
	stampEvents,
	type World,
} from "./answer-edit-service-support";

/// Start of the arrival times these specs stamp.
const BASE = Date.UTC(2026, 2, 1, 10, 0, 0);

async function failure(call: Promise<unknown>): Promise<unknown> {
	try {
		await call;
		return null;
	} catch (error) {
		return error;
	}
}

/// The events of the world's attempt, as `actor` reads them.
function eventsOf(
	world: World,
	actor: Parameters<typeof db.answerEdit.events>[1]["actor"] = world.instructor,
) {
	return db.answerEdit.events(
		{
			course: world.course.id,
			exam: world.exam.slug,
			attempt: world.attempt.publicId,
		},
		{ actor },
	);
}

/**
 * Sends `events` as one request of page `pageId` that left at `sentPerfMs` of
 * the page clock and arrived `offset` ms after the origin of that clock, the
 * wall clock of the browser agreeing with the server.
 */
async function sendOnPage(
	world: World,
	pageId: string,
	sentPerfMs: number,
	offset: number,
	events: readonly unknown[],
	batchId: string,
) {
	await sendEvents(world, eventBatch(events, { batchId }), {
		envelope: { pageId, sentPerfMs, sentWallMs: BASE + offset + sentPerfMs },
	});
	await stampEvents(world, batchId, new Date(BASE + offset + sentPerfMs));
}

test.describe("R20: who may read", () => {
	test("the owner of the course reads", async () => {
		const world = await makeWorld();
		await sendOnPage(world, "page-A", 1000, 0, [["blur", 500]], "ev-1");

		const result = await eventsOf(world, world.instructor);

		expect(result.events).toHaveLength(1);
	});

	test("SYSTEM reads", async () => {
		const world = await makeWorld();
		await sendOnPage(world, "page-A", 1000, 0, [["blur", 500]], "ev-1");

		const result = await eventsOf(world, FULL_ACCESS.actor);

		expect(result.events).toHaveLength(1);
	});

	test("the author of the attempt may not read their own events", async () => {
		const world = await makeWorld();
		await sendOnPage(world, "page-A", 1000, 0, [["blur", 500]], "ev-1");

		expect(await failure(eventsOf(world, world.student))).toBeInstanceOf(
			NotAllowed,
		);
	});

	test("another student, an instructor of another course and an admin who does not teach it may not", async () => {
		const world = await makeWorld();
		await sendOnPage(world, "page-A", 1000, 0, [["blur", 500]], "ev-1");
		const student = await persistedUserFactory.create({ role: "STUDENT" });
		const instructor = await persistedUserFactory.create({
			role: "INSTRUCTOR",
		});
		const admin = await persistedUserFactory.create({ role: "ADMIN" });

		for (const actor of [student, instructor, admin]) {
			expect(await failure(eventsOf(world, actor))).toBeInstanceOf(NotAllowed);
		}
	});
});

test.describe("R20: addressing", () => {
	test("a missing attempt is NotFound", async () => {
		const world = await makeWorld();

		const error = await failure(
			db.answerEdit.events(
				{ ...ref(world), attempt: "no-such-attempt" },
				{ actor: world.instructor },
			),
		);

		expect(error).toBeInstanceOf(NotFound);
	});

	test("an attempt of another exam or another course is NotFound", async () => {
		const world = await makeWorld();
		const elsewhere = await makeWorld();

		const otherExam = await failure(
			db.answerEdit.events(
				{ ...ref(world), attempt: elsewhere.attempt.publicId },
				{ actor: world.instructor },
			),
		);
		const otherCourse = await failure(
			db.answerEdit.events(
				{ ...ref(world), course: elsewhere.course.id },
				{ actor: world.instructor },
			),
		);

		expect(otherExam).toBeInstanceOf(NotFound);
		expect(otherCourse).toBeInstanceOf(NotFound);
	});
});

test.describe("R20: server time", () => {
	test("each event carries its page time, its server time, its page and its data", async () => {
		const world = await makeWorld();
		// The batch left at 1000 on the page clock and arrived 400 ms later:
		// the page clock starts at BASE + 400.
		await sendEvents(
			world,
			eventBatch(
				[
					["blur", 500],
					[
						"copy",
						900,
						{ source: "statement", length: 12, blocked: true, question: "q1" },
					],
					["resize", 950, { width: 800, height: 600 }],
				],
				{ batchId: "ev-1" },
			),
			{
				envelope: {
					pageId: "page-A",
					sentPerfMs: 1000,
					sentWallMs: BASE + 1000,
				},
			},
		);
		await stampEvents(world, "ev-1", new Date(BASE + 1400));

		const result = await eventsOf(world);

		expect(result.clockVersion).toBe(1);
		expect(result.collected).toBe(true);
		expect(result.eventsIncompleteAt).toBeNull();
		expect(result.events).toEqual([
			{
				kind: "blur",
				perfMs: 500,
				pageId: "page-A",
				serverMs: BASE + 900,
				precision: "exact",
				maxErrorMs: 0,
				data: null,
			},
			{
				kind: "copy",
				perfMs: 900,
				pageId: "page-A",
				serverMs: BASE + 1300,
				precision: "exact",
				maxErrorMs: 0,
				data: {
					source: "statement",
					length: 12,
					blocked: true,
					question: "q1",
				},
			},
			{
				kind: "resize",
				perfMs: 950,
				pageId: "page-A",
				serverMs: BASE + 1350,
				precision: "exact",
				maxErrorMs: 0,
				data: { width: 800, height: 600 },
			},
		]);
	});

	test("the fastest request of a page sets the offset of all its events", async () => {
		const world = await makeWorld();
		await sendOnPage(world, "page-A", 1000, 400, [["blur", 800]], "ev-1");
		await sendOnPage(world, "page-A", 5000, 30, [["focus", 4000]], "ev-2");

		const result = await eventsOf(world);

		expect(result.events.map((e) => [e.kind, e.serverMs])).toEqual([
			["blur", BASE + 30 + 800],
			["focus", BASE + 30 + 4000],
		]);
	});

	test("events are ordered by server time across pages, not by perfMs or by arrival", async () => {
		const world = await makeWorld();
		// Page A: offset 0. blur at 900, focus at 950.
		await sendOnPage(
			world,
			"page-A",
			1000,
			0,
			[
				["blur", 900],
				["focus", 950],
			],
			"ev-a",
		);
		// Page B: offset 820, so its perfMs 100 and 200 land at 920 and 1020.
		await sendOnPage(
			world,
			"page-B",
			300,
			820,
			[
				["hidden", 100],
				["visible", 200],
			],
			"ev-b",
		);

		const result = await eventsOf(world);

		expect(result.events.map((e) => [e.kind, e.pageId, e.serverMs])).toEqual([
			["blur", "page-A", BASE + 900],
			["hidden", "page-B", BASE + 920],
			["focus", "page-A", BASE + 950],
			["visible", "page-B", BASE + 1020],
		]);
	});

	test("events with the same server time keep the order of the batch, then of the batches", async () => {
		const world = await makeWorld();
		await sendOnPage(
			world,
			"page-A",
			500,
			0,
			[
				["blur", 100],
				["focus", 100],
			],
			"ev-1",
		);
		await sendOnPage(
			world,
			"page-A",
			600,
			0,
			[
				["hidden", 100],
				["visible", 100],
			],
			"ev-2",
		);

		const result = await eventsOf(world);

		expect(result.events.map((e) => e.kind)).toEqual([
			"blur",
			"focus",
			"hidden",
			"visible",
		]);
	});
});

test.describe("R20: collected and incomplete", () => {
	test("a record that stopped at its limit says when", async () => {
		const world = await makeWorld();
		await sendOnPage(world, "page-A", 1000, 0, [["blur", 500]], "ev-1");
		const stopped = new Date(BASE + 60_000);
		await prisma.answerEditHistory.update({
			where: { responseId: world.attempt.id },
			data: { eventsIncompleteAt: stopped },
		});

		const result = await eventsOf(world);

		expect(result.eventsIncompleteAt).toEqual(stopped);
		expect(result.events).toHaveLength(1);
	});

	test("history on and nothing sent: collected, with no events", async () => {
		const world = await makeWorld();

		const result = await eventsOf(world);

		expect(result).toEqual({
			collected: true,
			eventsIncompleteAt: null,
			clockVersion: 1,
			events: [],
		});
	});

	test("history off and nothing sent: not collected", async () => {
		const world = await makeWorld();
		await prisma.exam.update({
			where: { id: world.exam.id },
			data: { answerHistory: false },
		});

		const result = await eventsOf(world);

		expect(result.collected).toBe(false);
		expect(result.events).toEqual([]);
		expect(result.eventsIncompleteAt).toBeNull();
	});

	test("history switched off after events were stored: still collected, and the events are read", async () => {
		const world = await makeWorld();
		await sendOnPage(world, "page-A", 1000, 0, [["blur", 500]], "ev-1");
		await prisma.exam.update({
			where: { id: world.exam.id },
			data: { answerHistory: false },
		});

		const result = await eventsOf(world);

		expect(result.collected).toBe(true);
		expect(result.events.map((e) => e.kind)).toEqual(["blur"]);
	});
});
