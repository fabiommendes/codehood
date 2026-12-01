/**
 * Writes the trace fixture of every model that asks for one with
 * `\* @traces <file>`: paths that together take every step of the model, for
 * the path tests (`test/model-paths-*.spec.ts`) to replay against the code.
 *
 * TLC explores the model once, with a variable added that records the action
 * and arguments of each step (TLC names a step by its action alone). The
 * ghost variables are then dropped, and a greedy walk covers every step of
 * the graph that is left. A full cover instead of `-simulate` because these
 * models are small: no step depends on a seed, and the same model always
 * gives the same file.
 *
 * Needs Java and `tla2tools.jar`: `TLA2TOOLS` and `JAVA`, or `mise` as the
 * `statechart` skill sets it up. The fixtures are committed, so the tests
 * and `pnpm run lint` need neither.
 *
 * Usage: `tsx scripts/model-traces.ts`
 */
import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./lib/mdq-snapshot";
import {
	readTlaModels,
	type TlaModel,
	type TraceFixture,
} from "./lib/tla-model";

/// The longest path of the fixture; a longer cover starts a new path.
const MAX_STEPS = 40;
/// The TLC the `statechart` skill pins.
const TLC_TOOL =
	"http:tla2tools[url=https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar,checksum=sha256:936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88]@1.7.4";

type Value = string | number | boolean | Value[] | { [key: string]: Value };
type Tlc = { jar: string; java: string };

/// Reads a value as TLC prints it: strings, numbers, booleans, sets, tuples and records.
function parseValue(text: string): Value {
	let at = 0;
	const skip = () => {
		while (/\s/.test(text[at] ?? "")) at++;
	};
	const list = (close: string): Value[] => {
		const items: Value[] = [];
		skip();
		while (!text.startsWith(close, at)) {
			items.push(value());
			skip();
			if (text[at] === ",") at++;
			skip();
		}
		at += close.length;
		return items;
	};
	const record = (): { [key: string]: Value } => {
		const fields: { [key: string]: Value } = {};
		skip();
		while (text[at] !== "]") {
			const key = /^\w+/.exec(text.slice(at))?.[0];
			if (!key) throw new Error(`Cannot read the TLC record "${text}".`);
			at = text.indexOf("|->", at) + 3;
			fields[key] = value();
			skip();
			if (text[at] === ",") at++;
			skip();
		}
		at++;
		return fields;
	};
	const value = (): Value => {
		skip();
		if (text[at] === '"') {
			const end = text.indexOf('"', at + 1);
			const string = text.slice(at + 1, end);
			at = end + 1;
			return string;
		}
		if (text.startsWith("<<", at)) {
			at += 2;
			return list(">>");
		}
		if (text[at] === "{") {
			at++;
			return list("}");
		}
		if (text[at] === "[") {
			at++;
			return record();
		}
		const word = /^-?\w+/.exec(text.slice(at))?.[0];
		if (!word) throw new Error(`Cannot read the TLC value "${text}".`);
		at += word.length;
		if (word === "TRUE") return true;
		if (word === "FALSE") return false;
		return /^-?\d+$/.test(word) ? Number(word) : word;
	};
	return value();
}

function findTlc(): Tlc {
	const { TLA2TOOLS, JAVA } = process.env;
	if (TLA2TOOLS) return { jar: TLA2TOOLS, java: JAVA || "java" };
	const where = spawnSync("mise", ["where", TLC_TOOL], { encoding: "utf8" });
	if (where.status === 0) {
		return {
			jar: path.join(where.stdout.trim(), "tla2tools.jar"),
			java: JAVA || "java",
		};
	}
	throw new Error(
		"Cannot find TLC. Set TLA2TOOLS to the path of tla2tools.jar and JAVA to a java binary, or run the statechart skill once so that mise installs them.",
	);
}

/// The module that adds `last`, the action and arguments of the step taken.
function traceModule(model: TlaModel): string {
	const tuple = (name: string, args: string[]) =>
		`<<${[`"${name}"`, ...args].join(", ")}>>`;
	const steps = model.actions.map(({ name, binders, args }) => {
		const call = args.length > 0 ? `${name}(${args.join(", ")})` : name;
		const step = `(${call} /\\ last' = ${tuple(name, args)})`;
		return binders ? `(\\E ${binders} : ${step})` : step;
	});
	const instances = model.actions.map(({ name, binders, args }) =>
		binders ? `{${tuple(name, args)} : ${binders}}` : `{${tuple(name, args)}}`,
	);
	return [
		`---- MODULE ${model.module}Trace ----`,
		`EXTENDS ${model.module}, TLC`,
		"VARIABLE last",
		"TraceInit == Init /\\ last = <<>>",
		`TraceNext == ${steps.join("\n  \\/ ")}`,
		`ASSUME PrintT(<<"INSTANCES", ${instances.join("\n  \\cup ")}>>)`,
		"====",
		"",
	].join("\n");
}

/// The states TLC reached in the trace module, and the steps between them.
interface Explored {
	/// Each node is a state of the trace module: the model's variables and `last`.
	nodes: Map<string, { vars: Record<string, Value>; start: boolean }>;
	edges: [from: string, to: string][];
	instances: string[][];
}

function readDot(text: string): Pick<Explored, "nodes" | "edges"> {
	const nodes: Explored["nodes"] = new Map();
	const edges: Explored["edges"] = [];
	for (const line of text.split("\n")) {
		const edge = /^(-?\d+) -> (-?\d+)/.exec(line);
		if (edge) {
			edges.push([edge[1] as string, edge[2] as string]);
			continue;
		}
		const node = /^(-?\d+) \[label="((?:[^"\\]|\\.)*)"(,style = filled)?/.exec(
			line,
		);
		if (!node) continue;
		const label = (node[2] as string)
			.replace(/\\n/g, "\n")
			.replace(/\\(.)/g, "$1");
		const vars: Record<string, Value> = {};
		for (const part of label.replace(/^\/\\ /, "").split("\n/\\ ")) {
			const pair = /^(\w+) = ([\s\S]*)$/.exec(part);
			if (!pair) throw new Error(`Cannot read the TLC state line "${part}".`);
			vars[pair[1] as string] = parseValue(pair[2] as string);
		}
		nodes.set(node[1] as string, { vars, start: Boolean(node[3]) });
	}
	return { nodes, edges };
}

function explore(model: TlaModel, tlc: Tlc): Explored {
	const dir = mkdtempSync(path.join(os.tmpdir(), "model-traces-"));
	try {
		const name = `${model.module}Trace`;
		copyFileSync(
			path.join(ROOT, model.file),
			path.join(dir, `${model.module}.tla`),
		);
		writeFileSync(path.join(dir, `${name}.tla`), traceModule(model));
		writeFileSync(
			path.join(dir, `${name}.cfg`),
			"INIT TraceInit\nNEXT TraceNext\n",
		);
		const run = spawnSync(
			tlc.java,
			[
				"-XX:+UseParallelGC",
				"-cp",
				tlc.jar,
				"tlc2.TLC",
				...["-workers", "1", "-deadlock", "-dump", "dot", "graph", name],
			],
			{ cwd: dir, encoding: "utf8", maxBuffer: 1 << 28 },
		);
		const dot = path.join(dir, "graph.dot");
		if (run.status !== 0 || !existsSync(dot)) {
			throw new Error(
				`TLC failed on ${model.file}:\n${run.stdout}${run.stderr}`,
			);
		}
		const printed = /<<\s*"INSTANCES",([\s\S]*?\})\s*>>/.exec(run.stdout)?.[1];
		if (!printed) {
			throw new Error(`TLC printed no instances for ${model.file}.`);
		}
		return {
			...readDot(readFileSync(dot, "utf8")),
			instances: (parseValue(printed) as string[][]).map((instance) =>
				instance.map(String),
			),
		};
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/// The step graph over the stored variables: `enabled[state]` pairs an instance with the state it leads to.
function project(model: TlaModel, explored: Explored) {
	const variables = model.variables.filter(
		(name) => !model.ghosts.includes(name),
	);
	const instances = [...explored.instances].sort((a, b) =>
		JSON.stringify(a).localeCompare(JSON.stringify(b)),
	);
	const instanceIndex = new Map(
		instances.map((instance, index) => [JSON.stringify(instance), index]),
	);
	const states: Record<string, Value>[] = [];
	const stateIndex = new Map<string, number>();
	const indexOf = (vars: Record<string, Value>) => {
		const state = Object.fromEntries(
			variables.map((name) => [name, vars[name] as Value]),
		);
		const key = JSON.stringify(state);
		let index = stateIndex.get(key);
		if (index === undefined) {
			index = states.length;
			stateIndex.set(key, index);
			states.push(state);
		}
		return index;
	};
	const start = [...explored.nodes.values()].find((node) => node.start);
	if (!start) throw new Error(`${model.file}: TLC marked no initial state.`);
	indexOf(start.vars);

	const enabled: Map<number, number>[] = [];
	for (const [fromId, toId] of explored.edges) {
		const from = explored.nodes.get(fromId);
		const to = explored.nodes.get(toId);
		if (!from || !to) throw new Error("The TLC dump has a loose step.");
		// The node a step arrives at records which action took it.
		const instance = instanceIndex.get(JSON.stringify(to.vars.last));
		if (instance === undefined) {
			throw new Error(`Unknown instance ${JSON.stringify(to.vars.last)}.`);
		}
		const source = indexOf(from.vars);
		const target = indexOf(to.vars);
		const steps = enabled[source] ?? new Map<number, number>();
		enabled[source] = steps;
		const known = steps.get(instance);
		// A ghost may record history, never decide what the stored state becomes.
		if (known !== undefined && known !== target) {
			throw new Error(
				`${model.file}: ${JSON.stringify(instances[instance])} leads from ${JSON.stringify(states[source])} to two states. A @ghost variable must not change what an action does to the others.`,
			);
		}
		steps.set(instance, target);
	}
	return {
		variables,
		instances,
		states,
		enabled: states.map((_, index) =>
			[...(enabled[index] ?? new Map<number, number>())].sort(
				(a, b) => a[0] - b[0],
			),
		),
	};
}

type Steps = [instance: number, to: number][];

/// For each state, the states it can reach, itself included.
function reachability(enabled: Steps[]): Set<number>[] {
	return enabled.map((_, from) => {
		const seen = new Set([from]);
		const queue = [from];
		for (let head = 0; head < queue.length; head++) {
			for (const [, to] of enabled[queue[head] as number] ?? []) {
				if (seen.has(to)) continue;
				seen.add(to);
				queue.push(to);
			}
		}
		return seen;
	});
}

/// The shortest run of steps from `from` that ends with a step `wanted` accepts, or `null`.
function pathToStep(
	enabled: Steps[],
	from: number,
	wanted: (state: number, instance: number, to: number) => boolean,
): Steps | null {
	const queue: number[] = [from];
	const cameBy = new Map<number, [number, number, number] | null>([
		[from, null],
	]);
	const unwind = (state: number) => {
		const steps: Steps = [];
		for (let at = cameBy.get(state); at; at = cameBy.get(at[0])) {
			steps.unshift([at[1], at[2]]);
		}
		return steps;
	};
	for (let head = 0; head < queue.length; head++) {
		const state = queue[head] as number;
		for (const [instance, to] of enabled[state] ?? []) {
			if (wanted(state, instance, to)) {
				return [...unwind(state), [instance, to]];
			}
			if (cameBy.has(to)) continue;
			cameBy.set(to, [state, instance, to]);
			queue.push(to);
		}
	}
	return null;
}

/**
 * Paths from state 0, each a list of instances, that take every step once or more.
 *
 * Greedy: from where the path stands, walk to the nearest step not yet
 * taken. A step with no way back (deleting the account, revoking the invite)
 * waits until no other is left within reach, so that a path does not end
 * while the states around it still have steps to take.
 */
function cover(enabled: Steps[]): number[][] {
	const reach = reachability(enabled);
	const taken = new Set<string>();
	const isNew = (state: number, instance: number) =>
		!taken.has(`${state} ${instance}`);
	const traces: number[][] = [];
	let trace: number[] = [];
	let state = 0;
	for (;;) {
		let steps =
			pathToStep(
				enabled,
				state,
				(from, instance, to) =>
					isNew(from, instance) && Boolean(reach[to]?.has(from)),
			) ?? pathToStep(enabled, state, isNew);
		if (steps && trace.length > 0 && trace.length + steps.length > MAX_STEPS) {
			steps = null;
		}
		if (!steps) {
			if (trace.length === 0) break;
			traces.push(trace);
			trace = [];
			state = 0;
			continue;
		}
		for (const [instance, to] of steps) {
			taken.add(`${state} ${instance}`);
			trace.push(instance);
			state = to;
		}
	}
	return traces;
}

function build(model: TlaModel, tlc: Tlc): TraceFixture {
	const graph = project(model, explore(model, tlc));
	return {
		model: model.module,
		source: model.hash,
		variables: graph.variables,
		states: graph.states,
		instances: graph.instances,
		enabled: graph.enabled,
		traces: cover(graph.enabled),
	};
}

/// One state, instance, enabled set or path per line: a diff shows what moved.
function serialize(fixture: TraceFixture): string {
	const rows = (items: unknown[]) =>
		`[\n${items.map((item) => `\t\t${JSON.stringify(item)}`).join(",\n")}\n\t]`;
	return [
		"{",
		`\t"model": ${JSON.stringify(fixture.model)},`,
		`\t"source": ${JSON.stringify(fixture.source)},`,
		`\t"variables": ${JSON.stringify(fixture.variables)},`,
		`\t"states": ${rows(fixture.states)},`,
		`\t"instances": ${rows(fixture.instances)},`,
		`\t"enabled": ${rows(fixture.enabled)},`,
		`\t"traces": ${rows(fixture.traces)}`,
		"}",
		"",
	].join("\n");
}

function main(): void {
	const tlc = findTlc();
	for (const model of readTlaModels(ROOT)) {
		if (!model.traces) continue;
		const fixture = build(model, tlc);
		const file = path.join(ROOT, model.traces);
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, serialize(fixture));
		const steps = fixture.traces.reduce((sum, trace) => sum + trace.length, 0);
		console.log(
			`${model.traces}: ${fixture.states.length} states, ${fixture.traces.length} paths, ${steps} steps.`,
		);
	}
}

main();
