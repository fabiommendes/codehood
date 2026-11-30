/**
 * Prints the mutation report (`reports/mutation/mutation.json`) as Markdown:
 * the score of each file and every surviving mutant, with the line it is on
 * and what it changed. CI appends it to the job summary.
 *
 *   pnpm exec tsx scripts/mutation/summary.ts [report.json]
 */
import { readFileSync } from "node:fs";

interface Mutant {
	id: string;
	mutatorName: string;
	replacement?: string;
	status: string;
	location: { start: { line: number; column: number } };
}

interface Report {
	files: Record<string, { source: string; mutants: Mutant[] }>;
}

/// Statuses that count against the score; the rest are left out of it.
const DETECTED = new Set(["Killed", "Timeout"]);
const UNDETECTED = new Set(["Survived", "NoCoverage"]);

/// Survivors listed per file before the rest are only counted.
const LISTED = 40;

const reportPath = process.argv[2] ?? "reports/mutation/mutation.json";
const report = JSON.parse(readFileSync(reportPath, "utf8")) as Report;

function score(mutants: Mutant[]): string {
	const detected = mutants.filter((m) => DETECTED.has(m.status)).length;
	const valid =
		detected + mutants.filter((m) => UNDETECTED.has(m.status)).length;
	return valid === 0 ? "n/a" : `${((100 * detected) / valid).toFixed(1)}%`;
}

function count(mutants: Mutant[], status: string): number {
	return mutants.filter((m) => m.status === status).length;
}

/// One line of code, cut short and safe inside a Markdown table cell.
function cell(text: string, max = 80): string {
	const flat = text.replace(/\s+/g, " ").trim();
	const cut = flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
	return `\`${cut.replaceAll("`", "'").replaceAll("|", "\\|")}\``;
}

const files = Object.entries(report.files).sort(([a], [b]) =>
	a.localeCompare(b),
);
const all = files.flatMap(([, file]) => file.mutants);

const out: string[] = [];
out.push(`## Mutation score: ${score(all)}`);
out.push("");
out.push(
	`${all.length} mutants: ${count(all, "Killed")} killed, ${count(all, "Survived")} survived, ` +
		`${count(all, "Timeout")} timed out, ${count(all, "NoCoverage")} without coverage, ` +
		`${count(all, "CompileError") + count(all, "RuntimeError")} invalid, ${count(all, "Ignored")} ignored.`,
);
out.push("");
out.push("| File | Score | Killed | Survived | Timeout |");
out.push("| :--- | ---: | ---: | ---: | ---: |");
for (const [name, file] of files) {
	const m = file.mutants;
	out.push(
		`| \`${name}\` | ${score(m)} | ${count(m, "Killed")} | ${count(m, "Survived")} | ${count(m, "Timeout")} |`,
	);
}

for (const [name, file] of files) {
	const survivors = file.mutants
		.filter((m) => UNDETECTED.has(m.status))
		.sort((a, b) => a.location.start.line - b.location.start.line);
	if (survivors.length === 0) continue;
	const lines = file.source.split("\n");
	out.push("");
	out.push(
		`<details><summary><code>${name}</code>: ${survivors.length} surviving</summary>`,
	);
	out.push("");
	out.push("| Line | Mutator | Original | Replacement |");
	out.push("| ---: | :--- | :--- | :--- |");
	for (const m of survivors.slice(0, LISTED)) {
		const line = m.location.start.line;
		out.push(
			`| ${line} | ${m.mutatorName} | ${cell(lines[line - 1] ?? "")} | ${cell(m.replacement ?? "")} |`,
		);
	}
	if (survivors.length > LISTED) {
		out.push("");
		out.push(`…and ${survivors.length - LISTED} more in the HTML report.`);
	}
	out.push("");
	out.push("</details>");
}

console.log(out.join("\n"));
