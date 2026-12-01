/// Replays the paths of a TLA+ model against the code.
///
/// A fixture (`scripts/model-traces.ts`) lists the model's states, the steps
/// each state enables and paths that take every step. A `Scenario` gives the
/// two things the model does not know: how to read the model's state from the
/// database (the abstraction function) and which calls run each action (the
/// action table).

import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "@playwright/test";
import type { TraceFixture } from "../../scripts/lib/tla-model";

/// What the code did with a call: carried it out, or turned it down.
export type Outcome = "accepted" | "refused";

/// What a state that does not enable an action expects of the call:
/// - `refuse`: the code turns it down and nothing changes;
/// - `noop`: the code may answer either way, and nothing changes;
/// - `skip`: do not call. The model leaves the step out for a reason that is
///   not a rule of the code, such as its single slot being taken.
export type WhenDisabled = "refuse" | "noop" | "skip";

/// One row of the action table.
export interface ActionEntry {
	/** Runs the action with the arguments of the model's step. */
	run(...args: string[]): Promise<Outcome>;
	/** What to expect in `state`, which does not enable the action. Defaults to `refuse`. */
	whenDisabled?(state: ModelState, ...args: string[]): WhenDisabled;
}

// biome-ignore lint/suspicious/noExplicitAny: each scenario narrows the state of its own model
export type ModelState = any;

/// A fresh copy of the world a model describes, in the model's initial state.
export interface Scenario {
	/** The abstraction function: the model's state, read from the database. */
	state(): Promise<ModelState>;
	/** The action table, keyed by the model's action names. */
	actions: Record<string, ActionEntry>;
}

/// Sets come out of TLC in its own order; sorting both sides makes them comparable.
function normalize(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(normalize).sort();
	if (value && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [key, normalize(item)]),
		);
	}
	return value;
}

/** Reads `test/fixtures/models/<model>.json`. */
export function loadFixture(model: string): TraceFixture {
	const file = path.join(
		import.meta.dirname,
		"../fixtures/models",
		`${model}.json`,
	);
	const fixture = JSON.parse(readFileSync(file, "utf8")) as TraceFixture;
	fixture.states = fixture.states.map(
		(state) => normalize(state) as Record<string, unknown>,
	);
	return fixture;
}

/**
 * The first place each state shows up in the paths, as `"<path> <step>"`
 * (step 0 is the initial state). The refused steps of a state are tried
 * there and nowhere else.
 */
export function probePoints(fixture: TraceFixture): Set<string> {
	const seen = new Set<number>();
	const points = new Set<string>();
	fixture.traces.forEach((trace, index) => {
		let state = 0;
		const visit = (step: number) => {
			if (seen.has(state)) return;
			seen.add(state);
			points.add(`${index} ${step}`);
		};
		visit(0);
		trace.forEach((instance, step) => {
			state = next(fixture, state, instance);
			visit(step + 1);
		});
	});
	return points;
}

/// The state `instance` leads to from `state`.
function next(fixture: TraceFixture, state: number, instance: number): number {
	const step = fixture.enabled[state]?.find(
		([enabled]) => enabled === instance,
	);
	if (!step) {
		throw new Error(
			`The fixture of ${fixture.model} takes a step its own state does not enable. Run "pnpm run models:traces".`,
		);
	}
	return step[1];
}

/// `Name(a, b)`, as the model writes it.
function label(instance: string[] | undefined): string {
	const [name, ...args] = instance ?? ["?"];
	return args.length > 0 ? `${name}(${args.join(", ")})` : `${name}`;
}

/// Tries every step `state` does not enable and expects the code to turn each down.
async function probe(
	fixture: TraceFixture,
	scenario: Scenario,
	state: number,
	context: string,
): Promise<void> {
	const expected = fixture.states[state];
	const enabled = new Set(
		(fixture.enabled[state] ?? []).map(([instance]) => instance),
	);
	for (const [index, instance] of fixture.instances.entries()) {
		if (enabled.has(index)) continue;
		const [name, ...args] = instance as [string, ...string[]];
		const entry = scenario.actions[name] as ActionEntry;
		const policy = entry.whenDisabled?.(expected, ...args) ?? "refuse";
		if (policy === "skip") continue;
		const where = `${context}\nThe model does not enable ${label(instance)} in ${JSON.stringify(expected)}`;
		const outcome = await entry.run(...args);
		if (policy === "refuse") {
			expect(outcome, `${where}, but the code accepted it.`).toBe("refused");
		}
		expect(
			await scenario.state(),
			`${where}, and the call changed the state.`,
		).toEqual(expected);
	}
}

/**
 * Walks path number `index` of `fixture` on `scenario`.
 *
 * After each step the code must have accepted the call and the database must
 * read as the state the model predicted. At the `points` of this path (see
 * {@link probePoints}) it also tries the steps the model refuses.
 */
export async function replay(
	fixture: TraceFixture,
	index: number,
	scenario: Scenario,
	points: Set<string>,
): Promise<void> {
	for (const [name] of fixture.instances) {
		expect(
			scenario.actions[name as string],
			`The action table has no entry for ${name}, an action of ${fixture.model}.`,
		).toBeDefined();
	}
	const walked: string[] = [];
	const context = () =>
		`${fixture.model}, path ${index + 1}: ${walked.join(" -> ") || "(initial state)"}`;
	let state = 0;
	expect(await scenario.state(), context()).toEqual(fixture.states[state]);
	if (points.has(`${index} 0`))
		await probe(fixture, scenario, state, context());

	for (const [step, instance] of (fixture.traces[index] ?? []).entries()) {
		const [name, ...args] = fixture.instances[instance] as [
			string,
			...string[],
		];
		const entry = scenario.actions[name] as ActionEntry;
		const before = fixture.states[state];
		state = next(fixture, state, instance);
		walked.push(label(fixture.instances[instance]));
		expect(
			await entry.run(...args),
			`${context()}\nThe model enables the last step in ${JSON.stringify(before)}, but the code did not carry it out.`,
		).toBe("accepted");
		expect(
			await scenario.state(),
			`${context()}\nThe last step left the database in a state the model did not predict.`,
		).toEqual(fixture.states[state]);
		if (points.has(`${index} ${step + 1}`)) {
			await probe(fixture, scenario, state, context());
		}
	}
}

/**
 * Runs `call` and tells whether the code carried it out.
 *
 * A thrown error or a `null` answer is a refusal. Errors that can only be a
 * bug of the test (`TypeError`, `ReferenceError`) are thrown again.
 */
export async function attempt(call: () => Promise<unknown>): Promise<Outcome> {
	try {
		return (await call()) === null ? "refused" : "accepted";
	} catch (error) {
		if (error instanceof TypeError || error instanceof ReferenceError) {
			throw error;
		}
		return "refused";
	}
}
