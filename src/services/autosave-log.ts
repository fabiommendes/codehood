import { type FileHandle, mkdir, open } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { AUTOSAVE_ROOT } from "@/config/instance";
import type { ExamId } from "@/core/schemas/base";
import { logEvent } from "@/utils/log";

/// One line of an exam's autosave log.
export interface AutosaveLogLine {
	/// ISO 8601 UTC.
	at: string;
	/// `publicId` of the attempt.
	response: string;
	/// Username of the attempt's author.
	author: string;
	/// Slug of the question.
	question: string;
	kind: "AUTOSAVE" | "SUBMIT";
	/// `publicId` the submission had when it was saved.
	submission: string;
	payload: unknown;
}

export interface AutosaveLogOptions {
	/// Directory of the log files, created on the first write.
	root: string;
	/// How long a file stays open without a write. Defaults to five minutes.
	idleMs?: number;
}

export interface AutosaveLog {
	/** Queues one line of an exam and returns at once, never throwing. */
	append(examId: ExamId, line: AutosaveLogLine): void;
	/** Waits until the queue of an exam, or of all of them, reached the operating system. Never rejects. */
	flush(examId?: ExamId): Promise<void>;
	/** Flushes and `fsync`s the file of an exam. Rejects if a write of that exam failed since the last sync. */
	sync(examId: ExamId): Promise<void>;
	/** Closes every open file. */
	close(): Promise<void>;
}

/// How long a file stays open without a write, unless the options say otherwise.
const DEFAULT_IDLE_MS = 5 * 60 * 1000;

/// What the writer keeps for each exam it wrote to.
interface ExamStream {
	/// Everything queued so far; never rejects, so a failed write does not stop the next.
	queue: Promise<void>;
	handle: FileHandle | null;
	timer: NodeJS.Timeout | null;
	/// A write failed since the last {@link AutosaveLog.sync}.
	failed: boolean;
}

/** Builds a log that writes under `opts.root`. */
export function createAutosaveLog(opts: AutosaveLogOptions): AutosaveLog {
	const idleMs = opts.idleMs ?? DEFAULT_IDLE_MS;
	const streams = new Map<ExamId, ExamStream>();

	const streamOf = (examId: ExamId): ExamStream => {
		let stream = streams.get(examId);
		if (!stream) {
			stream = {
				queue: Promise.resolve(),
				handle: null,
				timer: null,
				failed: false,
			};
			streams.set(examId, stream);
		}
		return stream;
	};

	/// Runs `task` after everything queued for the exam, recording a failure instead of rejecting.
	const enqueue = (
		examId: ExamId,
		stream: ExamStream,
		task: () => Promise<void>,
	): void => {
		stream.queue = stream.queue.then(task).catch((error: unknown) => {
			stream.failed = true;
			logEvent("autosave-log.failed", {
				examId,
				error: error instanceof Error ? error.message : String(error),
			});
		});
	};

	const closeHandle = async (stream: ExamStream): Promise<void> => {
		const handle = stream.handle;
		stream.handle = null;
		await handle?.close().catch(() => undefined);
	};

	const armIdleTimer = (examId: ExamId, stream: ExamStream): void => {
		if (stream.timer) clearTimeout(stream.timer);
		stream.timer = setTimeout(() => {
			stream.timer = null;
			enqueue(examId, stream, () => closeHandle(stream));
		}, idleMs);
		stream.timer.unref();
	};

	const write = async (
		examId: ExamId,
		stream: ExamStream,
		text: string,
	): Promise<void> => {
		let bytes = Buffer.from(text);
		if (!stream.handle) {
			await mkdir(opts.root, { recursive: true });
			stream.handle = await open(autosaveLogPath(opts.root, examId), "a+");
			if (!(await endsWithNewline(stream.handle))) {
				bytes = Buffer.concat([Buffer.from("\n"), bytes]);
			}
		}
		try {
			await writeAll(stream.handle, bytes);
		} catch (error) {
			await closeHandle(stream);
			throw error;
		}
	};

	const flush = async (examId?: ExamId): Promise<void> => {
		const targets =
			examId === undefined
				? [...streams.values()]
				: [streams.get(examId)].filter((s) => s !== undefined);
		await Promise.all(targets.map((stream) => stream.queue));
	};

	return {
		append(examId, line) {
			try {
				const text = `${JSON.stringify(line)}\n`;
				const stream = streamOf(examId);
				armIdleTimer(examId, stream);
				enqueue(examId, stream, () => write(examId, stream, text));
			} catch (error) {
				logEvent("autosave-log.failed", {
					examId,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		},
		flush,
		async sync(examId) {
			const stream = streams.get(examId);
			if (!stream) return;
			enqueue(examId, stream, async () => {
				if (stream.handle) {
					await stream.handle.sync();
					return;
				}
				// Closed for being idle: closing does not make the data durable.
				const handle = await open(
					autosaveLogPath(opts.root, examId),
					"r",
				).catch((error: NodeJS.ErrnoException) => {
					if (error.code === "ENOENT") return null;
					throw error;
				});
				try {
					await handle?.sync();
				} finally {
					await handle?.close().catch(() => undefined);
				}
			});
			await stream.queue;
			const failed = stream.failed;
			stream.failed = false;
			if (failed) {
				throw new Error(`autosave log of exam ${examId} failed to write`);
			}
		},
		async close() {
			for (const stream of streams.values()) {
				if (stream.timer) clearTimeout(stream.timer);
				stream.timer = null;
			}
			await flush();
			await Promise.all([...streams.values()].map(closeHandle));
		},
	};
}

/// Whether the file is empty or its last byte is a newline, so the next line does not join a line a crash cut short.
async function endsWithNewline(handle: FileHandle): Promise<boolean> {
	const { size } = await handle.stat();
	if (size === 0) return true;
	const last = Buffer.alloc(1);
	await handle.read(last, 0, 1, size - 1);
	return last[0] === 0x0a;
}

/// Writes every byte, going on after a partial write.
async function writeAll(handle: FileHandle, bytes: Buffer): Promise<void> {
	let rest = bytes;
	while (rest.length > 0) {
		const { bytesWritten } = await handle.write(rest);
		if (bytesWritten <= 0)
			throw new Error("autosave log write made no progress");
		rest = rest.subarray(bytesWritten);
	}
}

/// The log of this process, rooted at `AUTOSAVE_ROOT`.
export const autosaveLog: AutosaveLog = createAutosaveLog({
	root: AUTOSAVE_ROOT,
});

/** The file of an exam under `root`: `<root>/<examId>.jsonl`. */
export function autosaveLogPath(root: string, examId: ExamId): string {
	return path.join(root, `${examId}.jsonl`);
}

export interface AutosaveLogFilter {
	/// `publicId` to author of the attempts that still exist, as `response.autosaveLog` returns them.
	attempts: ReadonlyMap<string, string>;
	author?: string;
	question?: string;
}

/** Yields the raw lines (no newline) of an exam's file in file order, keeping those of a listed attempt that match the filters; a missing file yields none and a line that is not JSON is skipped. */
export async function* readAutosaveLog(
	root: string,
	examId: ExamId,
	filter: AutosaveLogFilter,
): AsyncIterable<string> {
	let handle: FileHandle;
	try {
		handle = await open(autosaveLogPath(root, examId), "r");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}
	const lines = createInterface({
		input: handle.createReadStream({ encoding: "utf8" }),
		crlfDelay: Number.POSITIVE_INFINITY,
	});
	try {
		for await (const raw of lines) {
			if (raw === "") continue;
			let parsed: Partial<AutosaveLogLine> | null;
			try {
				parsed = JSON.parse(raw);
			} catch {
				continue;
			}
			if (parsed === null || typeof parsed !== "object") continue;
			if (typeof parsed.response !== "string") continue;
			if (!filter.attempts.has(parsed.response)) continue;
			if (filter.author !== undefined && parsed.author !== filter.author) {
				continue;
			}
			if (
				filter.question !== undefined &&
				parsed.question !== filter.question
			) {
				continue;
			}
			yield raw;
		}
	} finally {
		lines.close();
		await handle.close().catch(() => undefined);
	}
}
