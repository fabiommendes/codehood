/**
 * Checks that the TLA+ models of `dev/models/` and the code they describe
 * still name the same things. It reads files only: no TLC run.
 *
 * It fails when:
 *
 * - an action of a model has no `@model <Module>.<Action>` anchor in `src/`
 *   (actions marked `\* @env` need none);
 * - an anchor names a module or an action that does not exist;
 * - a set marked `\* @enum <PrismaEnum>` differs from that enum in
 *   `prisma/schema.prisma`;
 * - a trace fixture (`\* @traces <file>`) was generated from another
 *   version of its model.
 *
 * It does not prove that code and model behave the same. That is the job
 * of the path tests (`test/model-paths-*.spec.ts`).
 *
 * Usage: `tsx scripts/check-models.ts`
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./lib/mdq-snapshot";
import {
	readTlaModels,
	TlaFormatError,
	type TlaModel,
	type TraceFixture,
} from "./lib/tla-model";

/// Where anchors may live.
const CODE_DIR = "src";
const CODE_FILE = /\.(ts|tsx|astro)$/;
const SKIPPED_DIRS = new Set(["generated", "node_modules"]);
const ANCHOR = /@model\s+(\w+)\.(\w+)/g;

interface Anchor {
	module: string;
	action: string;
	file: string;
	line: number;
}

function codeFiles(dir: string): string[] {
	return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(
		(entry) => {
			const relative = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				return SKIPPED_DIRS.has(entry.name) ? [] : codeFiles(relative);
			}
			return CODE_FILE.test(entry.name) ? [relative] : [];
		},
	);
}

function readAnchors(): Anchor[] {
	const anchors: Anchor[] = [];
	for (const file of codeFiles(CODE_DIR)) {
		const text = readFileSync(path.join(ROOT, file), "utf8");
		if (!text.includes("@model")) continue;
		text.split("\n").forEach((content, index) => {
			for (const match of content.matchAll(ANCHOR)) {
				anchors.push({
					module: match[1] as string,
					action: match[2] as string,
					file,
					line: index + 1,
				});
			}
		});
	}
	return anchors;
}

/// The values of every enum of the Prisma schema.
function readPrismaEnums(): Map<string, string[]> {
	const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8");
	const enums = new Map<string, string[]>();
	for (const match of schema.matchAll(/^enum (\w+) \{([\s\S]*?)^\}/gm)) {
		const values = (match[2] as string)
			.split("\n")
			.map((line) => /^\s*(\w+)\b/.exec(line)?.[1])
			.filter((value) => value !== undefined);
		enums.set(match[1] as string, values);
	}
	return enums;
}

function anchorProblems(models: TlaModel[], anchors: Anchor[]): string[] {
	const problems: string[] = [];
	const byModule = new Map(models.map((model) => [model.module, model]));
	for (const anchor of anchors) {
		const at = `${anchor.file}:${anchor.line}`;
		const model = byModule.get(anchor.module);
		if (!model) {
			problems.push(
				`${at}: @model ${anchor.module}.${anchor.action} names a model that does not exist in dev/models/.`,
			);
		} else if (!model.actions.some((action) => action.name === anchor.action)) {
			problems.push(
				`${at}: @model ${anchor.module}.${anchor.action} names an action that ${model.file} does not have.`,
			);
		}
	}
	for (const model of models) {
		for (const action of model.actions) {
			const anchored = anchors.some(
				(anchor) =>
					anchor.module === model.module && anchor.action === action.name,
			);
			if (action.env || anchored) continue;
			problems.push(
				`${model.file}:${action.line}: the action ${action.name} has no "@model ${model.module}.${action.name}" anchor in ${CODE_DIR}/. Anchor the code that implements it, or mark it "\\* @env".`,
			);
		}
	}
	return problems;
}

function enumProblems(models: TlaModel[]): string[] {
	const problems: string[] = [];
	const prisma = readPrismaEnums();
	for (const model of models) {
		for (const set of model.enums) {
			const at = `${model.file}:${set.line}`;
			const values = prisma.get(set.prisma);
			if (!values) {
				problems.push(
					`${at}: ${set.name} is tied to the enum ${set.prisma}, which prisma/schema.prisma does not have.`,
				);
				continue;
			}
			const missing = values.filter((value) => !set.values.includes(value));
			const extra = set.values.filter((value) => !values.includes(value));
			if (missing.length === 0 && extra.length === 0) continue;
			const details = [
				missing.length > 0 && `the model lacks ${missing.join(", ")}`,
				extra.length > 0 && `the enum lacks ${extra.join(", ")}`,
			].filter(Boolean);
			problems.push(
				`${at}: ${set.name} differs from the enum ${set.prisma}: ${details.join("; ")}.`,
			);
		}
	}
	return problems;
}

function traceProblems(models: TlaModel[]): string[] {
	const problems: string[] = [];
	for (const model of models) {
		if (!model.traces) continue;
		const file = path.join(ROOT, model.traces);
		const fixture = existsSync(file)
			? (JSON.parse(readFileSync(file, "utf8")) as TraceFixture)
			: null;
		if (fixture?.source === model.hash) continue;
		problems.push(
			`${model.traces}: ${fixture ? "generated from another version of" : "missing for"} ${model.file}. Run "pnpm run models:traces".`,
		);
	}
	return problems;
}

function main(): number {
	let models: TlaModel[];
	try {
		models = readTlaModels(ROOT);
	} catch (error) {
		if (!(error instanceof TlaFormatError)) throw error;
		console.error(`error: ${error.message}`);
		return 1;
	}
	const problems = [
		...anchorProblems(models, readAnchors()),
		...enumProblems(models),
		...traceProblems(models),
	];
	for (const problem of problems) console.error(`error: ${problem}`);
	return problems.length > 0 ? 1 : 0;
}

process.exit(main());
