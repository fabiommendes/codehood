import { Command } from "commander";
import { FULL_ACCESS } from "@/auth/actor";
import { db, type JsonCheckReport, type ServiceOpts } from "@/db";

export const checkJsonCommand = new Command("check-json")
	.description(
		"Validate every Json column against the shape the code stores; exits 1 when a row fails",
	)
	.action(async () => {
		const { exitCode, output } = await checkJson(FULL_ACCESS);
		console.log(output);
		if (exitCode !== 0) process.exitCode = exitCode;
	});

/** Whether every row of every column fits its schema. */
export function jsonCheckPassed(report: JsonCheckReport): boolean {
	return report.columns.every((c) => c.failed === 0);
}

/**
 * One line per column with its count of rows and failures, then one line per
 * failing row listed, as `Model.field #id: path: message`.
 */
export function renderJsonCheckReport(report: JsonCheckReport): string {
	const lines = report.columns.map(
		(c) => `${c.column}  ${c.rows} row(s)  ${c.failed} failed`,
	);
	for (const f of report.failures) {
		lines.push(`${f.column} #${f.id}: ${f.issue}`);
	}
	for (const c of report.columns) {
		const listed = report.failures.filter((f) => f.column === c.column).length;
		if (c.failed > listed) {
			lines.push(
				`${c.column}: ${c.failed - listed} more failing row(s) not listed`,
			);
		}
	}
	const failed = report.columns.reduce((n, c) => n + c.failed, 0);
	lines.push(
		failed === 0 ? "Every Json column is valid." : `${failed} row(s) failed.`,
	);
	return lines.join("\n");
}

/// The command's run, for a test: validates the database `opts` reaches and
/// returns the exit code with the text it prints.
export async function checkJson(
	opts: ServiceOpts,
): Promise<{ exitCode: 0 | 1; output: string }> {
	const report = await db.jsonColumn.check({}, opts);
	return {
		exitCode: jsonCheckPassed(report) ? 0 : 1,
		output: renderJsonCheckReport(report),
	};
}
