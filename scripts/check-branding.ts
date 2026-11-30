/**
 * Checks that every id and foreign key of the Prisma schema has a branded
 * type in `BRANDING` (src/db/branding.ts), or a reasoned entry in `UNBRANDED`.
 *
 * Usage: `tsx scripts/check-branding.ts`
 *
 * A field needs a brand when it is:
 *
 * - the model's `@id`;
 * - a relation scalar, i.e. listed in some `@relation(fields: [...])`;
 * - named `id` or `*Id` (catches ids the schema does not declare as relations).
 *
 * It also checks each `BRANDING` entry: the field exists, `from` matches the
 * type Prisma generates, `to` is a type exported by src/core/schemas/base.ts,
 * and a foreign key carries the same brand as the field it references. A
 * mismatch there is an id of one table typed as the id of another.
 *
 * Runs in `pnpm run lint` and at the end of `pnpm run db:generate`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { BRANDING, UNBRANDED } from "@/db/branding";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

interface Field {
	name: string;
	type: string;
	isId: boolean;
	/// Set when the field is a relation scalar: the model and field it points at.
	references?: { model: string; field: string };
}

const TS_TYPES: Record<string, string> = {
	Int: "number",
	String: "string",
	BigInt: "bigint",
};

/// Parses models and their scalar fields from the Prisma schema. Relation
/// info comes from `@relation(fields: [...], references: [...])`.
function parseSchema(source: string): Map<string, Map<string, Field>> {
	const models = new Map<string, Map<string, Field>>();
	const blocks = source.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm);
	for (const [, model = "", body = ""] of blocks) {
		const fields = new Map<string, Field>();
		const relations: { fields: string[]; target: string; refs: string[] }[] =
			[];
		for (const raw of body.split("\n")) {
			const line = raw.replace(/\/\/.*$/, "").trim();
			const m = line.match(/^(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$/);
			if (!m) continue;
			const [, name = "", type = "", isList, , attrs = ""] = m;
			if (isList) continue;
			// `fields` and `references` may come in either order.
			const relation = attrs.match(/@relation\(([^)]*)\)/)?.[1] ?? "";
			const list = (key: string) =>
				relation
					.match(new RegExp(`${key}:\\s*\\[([^\\]]*)\\]`))?.[1]
					?.split(",")
					.map((x) => x.trim());
			const relFields = list("fields");
			if (relFields) {
				relations.push({
					fields: relFields,
					target: type,
					refs: list("references") ?? [],
				});
				continue;
			}
			if (!(type in TS_TYPES)) continue;
			fields.set(name, { name, type, isId: /@id\b/.test(attrs) });
		}
		for (const rel of relations) {
			rel.fields.forEach((name, i) => {
				const field = fields.get(name);
				const ref = rel.refs[i];
				if (field && ref) field.references = { model: rel.target, field: ref };
			});
		}
		models.set(model, fields);
	}
	return models;
}

/// Names of `export type X` and `export type { X, Y } from ...`.
function exportedTypes(source: string): Set<string> {
	const names = new Set<string>();
	for (const [, name] of source.matchAll(/^export type (\w+)/gm))
		if (name) names.add(name);
	for (const [, list = ""] of source.matchAll(/^export type \{([^}]*)\}/gm))
		for (const name of list.split(",")) names.add(name.trim());
	return names;
}

const models = parseSchema(read("prisma/schema.prisma"));
const baseTypes = exportedTypes(read("src/core/schemas/base.ts"));
const problems: string[] = [];

const brandOf = (model: string, field: string) =>
	BRANDING[model]?.find((entry) => entry.field === field)?.to;

for (const [model, entries] of Object.entries(BRANDING)) {
	const fields = models.get(model);
	if (!fields) {
		problems.push(`BRANDING.${model}: no such model in prisma/schema.prisma`);
		continue;
	}
	for (const { field, from, to } of entries) {
		const where = `BRANDING.${model}.${field}`;
		const scalar = fields.get(field);
		if (!scalar) {
			problems.push(`${where}: no such scalar field`);
			continue;
		}
		if (TS_TYPES[scalar.type] !== from)
			problems.push(
				`${where}: from "${from}", but Prisma generates ${TS_TYPES[scalar.type]}`,
			);
		if (!baseTypes.has(to))
			problems.push(`${where}: ${to} is not exported by core/schemas/base.ts`);
		if (scalar.references) {
			const { model: target, field: targetField } = scalar.references;
			const expected = brandOf(target, targetField);
			if (expected && expected !== to)
				problems.push(
					`${where}: branded ${to}, but it references ${target}.${targetField} (${expected})`,
				);
		}
	}
}

for (const [model, entries] of Object.entries(UNBRANDED)) {
	for (const field of Object.keys(entries)) {
		if (!models.get(model)?.has(field))
			problems.push(`UNBRANDED.${model}.${field}: no such scalar field`);
		if (brandOf(model, field))
			problems.push(`UNBRANDED.${model}.${field}: also listed in BRANDING`);
	}
}

for (const [model, fields] of models) {
	for (const field of fields.values()) {
		const why = field.isId
			? "@id"
			: field.references
				? `references ${field.references.model}.${field.references.field}`
				: /^id$|Id$/.test(field.name)
					? "named like an id"
					: undefined;
		if (!why) continue;
		if (brandOf(model, field.name) || UNBRANDED[model]?.[field.name]) continue;
		const target = field.references
			? brandOf(field.references.model, field.references.field)
			: undefined;
		const hint = target ? `, should be ${target}` : "";
		problems.push(
			`${model}.${field.name} (${why}${hint}): not in BRANDING nor UNBRANDED`,
		);
	}
}

for (const problem of problems) console.error(`error: ${problem}`);
if (problems.length > 0) {
	console.error(
		`\n${problems.length} problem(s). Brand the field in src/db/branding.ts, ` +
			"or list it in UNBRANDED with the reason it stays a plain type.",
	);
	process.exit(1);
}
