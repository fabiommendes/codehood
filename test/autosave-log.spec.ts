import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmdirSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { ExamId } from "@/core/schemas/base";
import {
	type AutosaveLogLine,
	autosaveLogPath,
	createAutosaveLog,
	readAutosaveLog,
} from "@/services/autosave-log";
import { TEST_TMP_DIR } from "./env";

// The writer and the reader of the autosave log, with no database: one JSONL
// file per exam, written in the order the lines were queued.

const exam = (n: number) => n as ExamId;

/// A directory of its own, so no spec sees the files of another.
function freshRoot(): string {
	const root = path.join(
		TEST_TMP_DIR,
		`autosave-log-${Math.random().toString(36).slice(2, 10)}`,
	);
	return root;
}

function lineOf(over: Partial<AutosaveLogLine> = {}): AutosaveLogLine {
	return {
		at: "2026-11-20T12:00:00.000Z",
		response: "resp-1",
		author: "alice",
		question: "q1",
		kind: "AUTOSAVE",
		submission: "sub-1",
		payload: { text: "hello" },
		...over,
	};
}

const linesOf = (file: string): string[] =>
	readFileSync(file, "utf8").split("\n").filter(Boolean);

async function collect(it: AsyncIterable<string>): Promise<string[]> {
	const out: string[] = [];
	for await (const line of it) out.push(line);
	return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/// Runs `fn` and returns the JSON events written to stdout meanwhile.
async function capturedEvents(
	fn: () => Promise<void>,
): Promise<Record<string, unknown>[]> {
	const original = process.stdout.write;
	let out = "";
	process.stdout.write = ((chunk: string | Uint8Array) => {
		out += chunk.toString();
		return true;
	}) as typeof process.stdout.write;
	try {
		await fn();
	} finally {
		process.stdout.write = original;
	}
	return out
		.split("\n")
		.filter((l) => l.startsWith("{"))
		.map((l) => JSON.parse(l));
}

test("the path of an exam's log is <root>/<examId>.jsonl", () => {
	expect(autosaveLogPath("/some/root", exam(42))).toBe(
		path.join("/some/root", "42.jsonl"),
	);
});

test("appended lines become one JSON object per line, in a root created on the first write", async () => {
	const root = path.join(freshRoot(), "nested", "deeper");
	const log = createAutosaveLog({ root });
	const A = exam(7_000_001);
	const first = lineOf({
		submission: "s-1",
		payload: { a: [1, 2, { b: null }] },
	});
	const second = lineOf({
		submission: "s-2",
		kind: "SUBMIT",
		payload: "plain text answer",
	});

	log.append(A, first);
	log.append(A, second);
	await log.flush();
	await log.close();

	const file = autosaveLogPath(root, A);
	expect(existsSync(file)).toBe(true);
	expect(readFileSync(file, "utf8").endsWith("\n")).toBe(true);
	expect(linesOf(file).map((l) => JSON.parse(l))).toEqual([first, second]);
});

test("many lines of two exams, queued without waiting, do not mix and keep their order", async () => {
	const root = freshRoot();
	const log = createAutosaveLog({ root });
	const A = exam(7_000_011);
	const B = exam(7_000_012);
	const filler = "x".repeat(10_000);

	for (let i = 0; i < 2000; i++) {
		log.append(
			i % 2 === 0 ? A : B,
			lineOf({ submission: `s-${i}`, payload: { i, filler } }),
		);
	}
	await log.flush();
	await log.close();

	for (const [id, parity] of [
		[A, 0],
		[B, 1],
	] as const) {
		const parsed = linesOf(autosaveLogPath(root, id)).map((l) => JSON.parse(l));
		expect(parsed.map((l) => l.submission)).toEqual(
			Array.from({ length: 1000 }, (_, k) => `s-${k * 2 + parity}`),
		);
	}
});

test("flush of one exam waits for that exam's lines", async () => {
	const root = freshRoot();
	const log = createAutosaveLog({ root });
	const A = exam(7_000_021);

	log.append(A, lineOf({ submission: "only" }));
	await log.flush(A);

	expect(linesOf(autosaveLogPath(root, A))).toHaveLength(1);
	await log.close();
});

test("a file idle for longer than idleMs is closed, and a later write opens it again", async () => {
	const root = freshRoot();
	const log = createAutosaveLog({ root, idleMs: 30 });
	const A = exam(7_000_031);
	const file = autosaveLogPath(root, A);

	log.append(A, lineOf({ submission: "old" }));
	await log.flush();
	await sleep(150);
	// A stream still open would keep writing to the unlinked file.
	unlinkSync(file);
	log.append(A, lineOf({ submission: "new" }));
	await log.flush();

	expect(existsSync(file)).toBe(true);
	expect(linesOf(file).map((l) => JSON.parse(l).submission)).toEqual(["new"]);
	await log.close();
});

/// A log where the file of exam A cannot be opened, because a folder sits there.
function brokenLog() {
	const root = freshRoot();
	const A = exam(7_000_041);
	const B = exam(7_000_042);
	mkdirSync(autosaveLogPath(root, A), { recursive: true });
	return { root, A, B, log: createAutosaveLog({ root }) };
}

test("a write that fails is logged as autosave-log.failed, never thrown, and does not touch another exam", async () => {
	const { root, A, B, log } = brokenLog();

	let events: Record<string, unknown>[] = [];
	events = await capturedEvents(async () => {
		expect(() => log.append(A, lineOf({ submission: "a-1" }))).not.toThrow();
		expect(() => log.append(B, lineOf({ submission: "b-1" }))).not.toThrow();
		expect(() => log.append(B, lineOf({ submission: "b-2" }))).not.toThrow();
		await expect(log.flush()).resolves.toBeUndefined();
	});

	const failures = events.filter((e) => e.event === "autosave-log.failed");
	expect(failures.length).toBeGreaterThan(0);
	for (const failure of failures) {
		expect(JSON.stringify(failure)).toContain(String(A));
		expect(JSON.stringify(failure)).not.toContain(String(B));
	}
	expect(
		linesOf(autosaveLogPath(root, B)).map((l) => JSON.parse(l).submission),
	).toEqual(["b-1", "b-2"]);
	await log.close();
});

test("the queue of an exam goes on after a failed write", async () => {
	const { root, A, log } = brokenLog();
	await capturedEvents(async () => {
		log.append(A, lineOf({ submission: "lost" }));
		await log.flush();
	});

	rmdirSync(autosaveLogPath(root, A));
	log.append(A, lineOf({ submission: "kept" }));
	await log.flush();

	expect(
		linesOf(autosaveLogPath(root, A)).map((l) => JSON.parse(l).submission),
	).toEqual(["kept"]);
	await log.close();
});

test("sync rejects for an exam whose write failed, and resolves for the others", async () => {
	const { A, B, log } = brokenLog();

	await capturedEvents(async () => {
		log.append(A, lineOf());
		log.append(B, lineOf());
		await expect(log.sync(A)).rejects.toBeDefined();
		await expect(log.sync(B)).resolves.toBeUndefined();
	});
	await log.close();
});

test("sync leaves the lines of the exam on disk", async () => {
	const root = freshRoot();
	const log = createAutosaveLog({ root });
	const A = exam(7_000_051);

	log.append(A, lineOf({ submission: "durable" }));
	await log.sync(A);

	expect(linesOf(autosaveLogPath(root, A))).toHaveLength(1);
	await log.close();
});

//
// Reader
//

const R1 = "resp-1";
const R2 = "resp-2";
const R3 = "resp-3";

/// A file written by hand: three attempts, two questions, a line that is not
/// JSON in the middle and a last line cut short, as a crash leaves it.
function writeLog(root: string, id: ExamId): string[] {
	const lines = [
		lineOf({ response: R1, author: "alice", question: "q1", submission: "1" }),
		lineOf({ response: R2, author: "bob", question: "q1", submission: "2" }),
		lineOf({ response: R3, author: "carol", question: "q1", submission: "3" }),
		lineOf({ response: R1, author: "alice", question: "q2", submission: "4" }),
		lineOf({ response: R2, author: "bob", question: "q2", submission: "5" }),
		lineOf({ response: R1, author: "alice", question: "q1", submission: "6" }),
	].map((l) => JSON.stringify(l));
	const raw = [
		lines[0],
		lines[1],
		lines[2],
		'{"at":"2026-11-20T12:00:00.000Z","response":"resp-1","aut',
		lines[3],
		lines[4],
		lines[5],
	];
	mkdirSync(root, { recursive: true });
	writeFileSync(
		autosaveLogPath(root, id),
		`${raw.join("\n")}\n{"at":"2026-11-20T1`,
	);
	return lines as string[];
}

const subs = (raw: string[]) => raw.map((l) => JSON.parse(l).submission);

test("the reader keeps the lines of the listed attempts in file order and skips what is not JSON", async () => {
	const root = freshRoot();
	const E = exam(7_000_061);
	writeLog(root, E);
	const attempts = new Map([
		[R1, "alice"],
		[R2, "bob"],
	]);

	const read = await collect(readAutosaveLog(root, E, { attempts }));

	expect(subs(read)).toEqual(["1", "2", "4", "5", "6"]);
});

test("the reader returns each line exactly as stored, without the newline", async () => {
	const root = freshRoot();
	const E = exam(7_000_062);
	const stored = writeLog(root, E);

	const read = await collect(
		readAutosaveLog(root, E, { attempts: new Map([[R3, "carol"]]) }),
	);

	expect(read).toEqual([stored[2]]);
});

test("the author and question filters narrow the lines and combine with AND", async () => {
	const root = freshRoot();
	const E = exam(7_000_063);
	writeLog(root, E);
	const attempts = new Map([
		[R1, "alice"],
		[R2, "bob"],
		[R3, "carol"],
	]);

	expect(
		subs(
			await collect(readAutosaveLog(root, E, { attempts, author: "alice" })),
		),
	).toEqual(["1", "4", "6"]);
	expect(
		subs(await collect(readAutosaveLog(root, E, { attempts, question: "q2" }))),
	).toEqual(["4", "5"]);
	expect(
		subs(
			await collect(
				readAutosaveLog(root, E, { attempts, author: "alice", question: "q2" }),
			),
		),
	).toEqual(["4"]);
	expect(
		await collect(
			readAutosaveLog(root, E, { attempts, author: "carol", question: "q2" }),
		),
	).toEqual([]);
});

test("with no attempts listed the reader yields nothing", async () => {
	const root = freshRoot();
	const E = exam(7_000_064);
	writeLog(root, E);

	expect(
		await collect(readAutosaveLog(root, E, { attempts: new Map() })),
	).toEqual([]);
});

test("a missing file reads as empty, without throwing", async () => {
	const root = freshRoot();

	expect(
		await collect(
			readAutosaveLog(root, exam(7_000_065), {
				attempts: new Map([[R1, "alice"]]),
			}),
		),
	).toEqual([]);
});

test("a line appended after a line cut short starts on a line of its own and is read back", async () => {
	const root = freshRoot();
	const E = exam(7_000_066);
	writeLog(root, E);
	const log = createAutosaveLog({ root });

	log.append(E, lineOf({ response: R1, submission: "7" }));
	await log.close();

	const read = await collect(
		readAutosaveLog(root, E, { attempts: new Map([[R1, "alice"]]) }),
	);
	expect(subs(read)).toEqual(["1", "4", "6", "7"]);
});

test("appending to a file that ends in a newline adds no empty line", async () => {
	const root = freshRoot();
	const E = exam(7_000_067);
	const first = createAutosaveLog({ root });
	first.append(E, lineOf({ submission: "1" }));
	await first.close();
	const second = createAutosaveLog({ root });

	second.append(E, lineOf({ submission: "2" }));
	await second.close();

	const raw = readFileSync(autosaveLogPath(root, E), "utf8");
	expect(raw.split("\n")).toEqual([
		JSON.stringify(lineOf({ submission: "1" })),
		JSON.stringify(lineOf({ submission: "2" })),
		"",
	]);
});
