import { test } from "@playwright/test";
import { startAuthScenario } from "./models/auth-lifecycle";
import { installClock, type TestClock } from "./models/clock";
import { loadFixture, probePoints, replay } from "./models/replay";

// Replays every step of dev/models/auth-lifecycle/AuthLifecycle.tla against
// the services. The paths come from test/fixtures/models/AuthLifecycle.json,
// which `pnpm run models:traces` writes from the model.

const fixture = loadFixture("AuthLifecycle");
const points = probePoints(fixture);

let clock: TestClock;
test.beforeAll(() => {
	clock = installClock();
});
test.afterAll(() => {
	clock.restore();
});

for (const index of fixture.traces.keys()) {
	test(`AuthLifecycle: the code follows path ${index + 1} of the model`, async () => {
		await replay(fixture, index, await startAuthScenario(clock), points);
	});
}
