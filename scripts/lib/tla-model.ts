/**
 * Reads what the model tooling needs from a TLA+ module, with no TLC run.
 *
 * The conventions it relies on, all in comments or in the shape of `Next`:
 *
 * - `Next` is a disjunction of actions, each `Name`, `Name(args)` or
 *   `\E x \in S, y \in T : Name(x, y)`.
 * - `\* @env` in the comment above an action marks one the environment
 *   takes (time passing, an end state): no code implements it.
 * - `\* @enum <PrismaEnum>` above `Name == {"A", "B"}` ties that set to an
 *   enum of `prisma/schema.prisma`.
 * - `\* @ghost a b` lists variables the database does not store.
 * - `\* @traces <file>` names the fixture `scripts/model-traces.ts` writes.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/// One disjunct of `Next`.
export interface TlaAction {
	name: string;
	/// The quantifier of the disjunct, e.g. `s \in Sessions`, or `null`.
	binders: string | null;
	/// The arguments the disjunct passes, in order.
	args: string[];
	/// Marked `@env`: taken by the environment, not by code.
	env: boolean;
	/// Line of the definition, 1-based.
	line: number;
}

/// A set of constants tied to a Prisma enum.
export interface TlaEnum {
	prisma: string;
	name: string;
	values: string[];
	line: number;
}

/// What the tooling reads from one `.tla` file.
export interface TlaModel {
	/// Path relative to the repository root.
	file: string;
	module: string;
	/// SHA-256 of the file, which a trace fixture records.
	hash: string;
	variables: string[];
	ghosts: string[];
	actions: TlaAction[];
	enums: TlaEnum[];
	/// Path of the trace fixture, relative to the repository root, or `null`.
	traces: string | null;
	text: string;
}

/** Thrown when a module does not follow the conventions above. */
export class TlaFormatError extends Error {}

/// The 1-based line of the character at `index`.
function lineAt(text: string, index: number): number {
	return text.slice(0, index).split("\n").length;
}

/// The words after `tag` in every `\* <tag> ...` comment.
function tagged(text: string, tag: string): string[] {
	const found: string[] = [];
	for (const match of text.matchAll(
		new RegExp(`^\\s*\\\\\\* ${tag}[ \\t]+(.+)$`, "gm"),
	)) {
		found.push(...(match[1] as string).trim().split(/\s+/));
	}
	return found;
}

/// The comment lines right above the line that starts at `index`.
function commentAbove(text: string, index: number): string {
	const lines = text.slice(0, index).split("\n").slice(0, -1);
	const block: string[] = [];
	for (let i = lines.length - 1; i >= 0; i--) {
		const line = lines[i] as string;
		if (!line.trimStart().startsWith("\\*")) break;
		block.unshift(line);
	}
	return block.join("\n");
}

function parseActions(file: string, text: string): TlaAction[] {
	const next = /^Next ==([\s\S]*?)(?=\n\s*\n|\n\S)/m.exec(text);
	if (!next) throw new TlaFormatError(`${file}: no "Next ==" definition.`);
	const actions: TlaAction[] = [];
	for (const raw of (next[1] as string).split("\\/")) {
		const disjunct = raw.replace(/\s+/g, " ").trim();
		if (!disjunct) continue;
		const parts = /^(?:\\E (.+?) : )?(\w+)(?:\((.*)\))?$/.exec(disjunct);
		if (!parts) {
			throw new TlaFormatError(
				`${file}: cannot read the disjunct "${disjunct}" of Next. Write each as Name, Name(args) or \\E x \\in S : Name(x).`,
			);
		}
		const name = parts[2] as string;
		const definition = new RegExp(`^${name}(?:\\([^)]*\\))? ==`, "m").exec(
			text,
		);
		if (!definition) {
			throw new TlaFormatError(
				`${file}: Next uses ${name}, which has no definition.`,
			);
		}
		actions.push({
			name,
			binders: parts[1] ?? null,
			args: parts[3] ? parts[3].split(",").map((arg) => arg.trim()) : [],
			env: /\\\* @env\b/.test(commentAbove(text, definition.index)),
			line: lineAt(text, definition.index),
		});
	}
	return actions;
}

function parseEnums(file: string, text: string): TlaEnum[] {
	const enums: TlaEnum[] = [];
	for (const tag of text.matchAll(/^\s*\\\* @enum[ \t]+(\w+)[ \t]*$/gm)) {
		const rest = text.slice(tag.index + tag[0].length);
		const set = /^\n(\w+) == \{([^}]*)\}/.exec(rest);
		if (!set) {
			throw new TlaFormatError(
				`${file}:${lineAt(text, tag.index)}: "@enum ${tag[1]}" must sit right above a definition Name == {"A", "B"}.`,
			);
		}
		enums.push({
			prisma: tag[1] as string,
			name: set[1] as string,
			values: [...(set[2] as string).matchAll(/"([^"]*)"/g)].map(
				(value) => value[1] as string,
			),
			line: lineAt(text, tag.index) + 1,
		});
	}
	return enums;
}

/**
 * Parses the module in `file`, a path relative to `root`.
 *
 * @throws {TlaFormatError} When the module does not follow the conventions.
 */
export function readTlaModel(root: string, file: string): TlaModel {
	const text = readFileSync(path.join(root, file), "utf8");
	const module = /^-{4,} MODULE (\w+) -{4,}/m.exec(text)?.[1];
	if (!module) throw new TlaFormatError(`${file}: no MODULE header.`);
	const variables = /^VARIABLES? ([\w, \t]+)$/m.exec(text)?.[1];
	if (!variables) throw new TlaFormatError(`${file}: no VARIABLES line.`);
	return {
		file,
		module,
		hash: createHash("sha256").update(text).digest("hex"),
		variables: variables.split(",").map((name) => name.trim()),
		ghosts: tagged(text, "@ghost"),
		actions: parseActions(file, text),
		enums: parseEnums(file, text),
		traces: tagged(text, "@traces")[0] ?? null,
		text,
	};
}

/** Every model under `dev/models/<name>/`, sorted by path. */
export function readTlaModels(root: string): TlaModel[] {
	const base = path.join(root, "dev", "models");
	return readdirSync(base, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.flatMap((dir) =>
			readdirSync(path.join(base, dir.name))
				.filter((name) => name.endsWith(".tla"))
				.map((name) => path.join("dev", "models", dir.name, name)),
		)
		.sort()
		.map((file) => readTlaModel(root, file));
}

/// The shape of a trace fixture. States and instances are referred to by index.
export interface TraceFixture {
	model: string;
	/// `TlaModel.hash` of the module the traces came from.
	source: string;
	/// The variables of a state: the model's, minus the ghosts.
	variables: string[];
	/// Every reachable state; the first is the initial one.
	states: Record<string, unknown>[];
	/// Every action with every choice of arguments: `[name, ...args]`.
	instances: string[][];
	/// For each state, the instances it enables, each with the state it leads to.
	enabled: [instance: number, to: number][][];
	/// Paths from the initial state that together take every step of the model.
	traces: number[][];
}
