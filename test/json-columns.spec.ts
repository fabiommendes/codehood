import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { JSON_COLUMNS, jsonColumnIssue } from "@/db/json-columns";
import { LEGACY } from "./legacy-questions";

/// Every `Json` column of the Prisma schema, as `Model.field`, with whether it is optional.
function schemaJsonColumns(): Map<string, boolean> {
	const text = readFileSync("prisma/schema.prisma", "utf8");
	const columns = new Map<string, boolean>();
	let model: string | null = null;
	for (const line of text.split("\n")) {
		const start = /^model\s+(\w+)\s*\{/.exec(line);
		if (start) model = start[1] as string;
		else if (/^\}/.test(line)) model = null;
		const field = model && /^\s+(\w+)\s+Json(\?)?(\s|$)/.exec(line);
		if (field) columns.set(`${model}.${field[1]}`, field[2] === "?");
	}
	return columns;
}

test("every Json column of the schema has a schema, and every entry is a Json column", () => {
	const columns = schemaJsonColumns();
	expect(columns.size).toBeGreaterThan(0);
	expect(Object.keys(JSON_COLUMNS).sort()).toEqual([...columns.keys()].sort());
});

test("the optional Json columns accept null", () => {
	for (const [column, optional] of schemaJsonColumns()) {
		if (!optional) continue;
		expect(
			jsonColumnIssue(column as keyof typeof JSON_COLUMNS, null),
			column,
		).toBeNull();
	}
});

test("the private half a 0.2 version stored is not a question document", () => {
	for (const legacy of Object.values(LEGACY)) {
		expect(
			jsonColumnIssue("QuestionData.privatePayload", legacy.privatePayload),
		).not.toBeNull();
	}
});

test("a version keeps its initial rubric beside the document, but nothing else", () => {
	const document = {
		type: "essay",
		id: "e",
		title: "E",
		stem: "Explique.",
		tags: [],
	};
	expect(jsonColumnIssue("QuestionData.privatePayload", document)).toBeNull();
	expect(
		jsonColumnIssue("QuestionData.privatePayload", {
			...document,
			rubric: [{ text: "Explica", value: "1" }],
		}),
	).toBeNull();
	expect(
		jsonColumnIssue("QuestionData.privatePayload", { ...document, extra: 1 }),
	).not.toBeNull();
});

test("an issue names the path of the first problem", () => {
	expect(jsonColumnIssue("Feedback.blanks", { cabeca: { score: 2 } })).toMatch(
		/^cabeca\.score: /,
	);
	expect(jsonColumnIssue("Feedback.blanks", { cabeca: { score: 1 } })).toBe(
		null,
	);
});
