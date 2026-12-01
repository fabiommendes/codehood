import { expect, test } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedUserFactory } from "@/fixtures/user.factory";
import { installClock, type TestClock } from "./models/clock";
import { startInviteScenario } from "./models/invite-lifecycle";
import { loadFixture, probePoints, replay } from "./models/replay";

// Replays every step of dev/models/auth-lifecycle/InviteLifecycle.tla against
// the services. The paths come from test/fixtures/models/InviteLifecycle.json,
// which `pnpm run models:traces` writes from the model.

const fixture = loadFixture("InviteLifecycle");
const points = probePoints(fixture);

let clock: TestClock;
test.beforeAll(() => {
	clock = installClock();
});
test.afterAll(() => {
	clock.restore();
});

for (const index of fixture.traces.keys()) {
	test(`InviteLifecycle: the code follows path ${index + 1} of the model`, async () => {
		await replay(fixture, index, await startInviteScenario(clock), points);
	});
}

// The model takes a redemption as one step. This is what lets it: the check
// and the write of `invite.redeem` share a transaction, so uses that arrive
// together are served one after the other.
test("InviteLifecycle: redemptions that arrive together do not pass maxUses", async () => {
	const admin = await persistedUserFactory.create({ role: "ADMIN" });
	const course = await persistedCourseFactory.create();
	const invite = await db.invite.create(
		{
			kind: "CLASSROOM",
			course: course.id,
			maxUses: 1,
			invitedRole: "STUDENT",
			email: null,
		},
		{ actor: admin },
	);
	const students = await Promise.all(
		Array.from({ length: 6 }, () =>
			persistedUserFactory.create({ role: "STUDENT" }),
		),
	);

	const results = await Promise.allSettled(
		students.map((student) =>
			db.invite.redeem(
				invite.token as string,
				student.username,
				student.email,
				FULL_ACCESS,
			),
		),
	);

	expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
	const found = await db.invite.findOne({ id: invite.id }, FULL_ACCESS);
	expect(found?.redemptions).toBe(1);
});
