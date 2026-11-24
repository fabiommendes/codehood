import { spawnSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/// The repository root, where `biome.json` and `tools/lint/` live.
const ROOT = fileURLToPath(new URL("..", import.meta.url));

interface Diagnostic {
	category: string;
	message: string;
	location: { path: string; start: { line: number } };
}

/// Lints `files` (path to source) with the repository's Biome config, in a copy of it outside the checkout, and returns the plugin diagnostics.
function lint(files: Record<string, string>): Diagnostic[] {
	const dir = mkdtempSync(path.join(tmpdir(), "codehood-lint-"));
	try {
		const config = JSON.parse(
			readFileSync(path.join(ROOT, "biome.json"), "utf8"),
		);
		// The copy is not a git checkout.
		config.vcs = { enabled: false };
		writeFileSync(path.join(dir, "biome.json"), JSON.stringify(config));
		cpSync(path.join(ROOT, "tools/lint"), path.join(dir, "tools/lint"), {
			recursive: true,
		});
		for (const [file, source] of Object.entries(files)) {
			mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
			writeFileSync(path.join(dir, file), source);
		}
		const run = spawnSync(
			path.join(ROOT, "node_modules/.bin/biome"),
			["lint", "--reporter=json", "."],
			{ cwd: dir, encoding: "utf8" },
		);
		const report = run.stdout
			.split("\n")
			.find((line) => line.startsWith('{"summary"'));
		if (!report)
			throw new Error(`biome printed no report:\n${run.stdout}${run.stderr}`);
		return (JSON.parse(report).diagnostics as Diagnostic[]).filter(
			(d) => d.category === "plugin",
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/// The files with at least one plugin diagnostic whose message contains `marker`.
function flagged(diagnostics: Diagnostic[], marker: string): string[] {
	return [
		...new Set(
			diagnostics
				.filter((d) => d.message.includes(marker))
				.map((d) => d.location.path),
		),
	].sort();
}

test("the grant module is refused outside src/db whether imported by alias or by a relative path", () => {
	const importing = (from: string) =>
		`import { grantedDocument } from "${from}";\nexport const f = grantedDocument;\n`;
	const diagnostics = lint({
		"src/pages/alias.ts": importing("@/db/services/exam-questions"),
		"src/pages/relative.ts": importing("../db/services/exam-questions"),
		"src/utils/extension.ts": importing("../db/services/exam-questions.ts"),
		"src/actions/dynamic.ts":
			'export const load = () => import("../db/services/exam-questions");\n',
		"src/api/reexport.ts":
			'export { grantedDocument } from "../db/services/exam-questions";\n',
		"src/db/services/inside.ts": importing("./exam-questions"),
		"src/pages/other.ts": importing("@/db/services/my-exam-questions"),
	});
	expect(flagged(diagnostics, "exam-questions")).toEqual([
		"src/actions/dynamic.ts",
		"src/api/reexport.ts",
		"src/pages/alias.ts",
		"src/pages/relative.ts",
		"src/utils/extension.ts",
	]);
});

test("latest: is refused with any value, not only true", () => {
	const diagnostics = lint({
		"src/utils/flag.ts": "export const q = { latest: true };\n",
		"src/utils/select.ts":
			"export const q = { latest: { select: { title: true } } };\n",
		"src/utils/include.ts": "export const q = { latest: {} };\n",
		"src/utils/other.ts": "export const q = { newest: true };\n",
	});
	expect(flagged(diagnostics, "Question content")).toEqual([
		"src/utils/flag.ts",
		"src/utils/include.ts",
		"src/utils/select.ts",
	]);
});

test("db.question with the system actor written in the call is refused in request handlers, and one passed through a variable is a known gap", () => {
	const diagnostics = lint({
		"src/pages/direct.ts":
			'import { FULL_ACCESS } from "@/auth/actor";\nimport { db } from "@/db";\nexport const q = db.question.findOne({ slug: "a" }, FULL_ACCESS);\n',
		"src/pages/indirect.ts":
			'import { FULL_ACCESS } from "@/auth/actor";\nimport { db } from "@/db";\nconst opts = FULL_ACCESS;\nexport const q = db.question.findOne({ slug: "a" }, opts);\n',
	});
	expect(flagged(diagnostics, "bypasses question permissions")).toEqual([
		"src/pages/direct.ts",
	]);
});
