import { m } from "@/i18n";

/** Whether copying and pasting are blocked on an exam. */
export interface ClipboardPolicy {
	blockCopy: boolean;
	blockPaste: boolean;
}

/** An exception that releases the copy, the paste or both for one student. */
export interface ClipboardException {
	allowCopy: boolean;
	allowPaste: boolean;
}

/** What `markerFinding` found in an answer. */
export type MarkerFinding = "marker" | "pasted-warning";

/** Resolves what is blocked for a student: the exam blocks and the exception does not release. */
export function clipboardPolicy(
	exam: ClipboardPolicy,
	exception?: ClipboardException | null,
): ClipboardPolicy {
	return {
		blockCopy: exam.blockCopy && !exception?.allowCopy,
		blockPaste: exam.blockPaste && !exception?.allowPaste,
	};
}

/** Returns the two warnings that surround copied text, in the language of the instance. */
export function copyWarnings(marker: string): { start: string; end: string } {
	return {
		start: m.exams_copy_warning_start({ marker }),
		end: m.exams_copy_warning_end({ marker }),
	};
}

/**
 * Wraps copied text with the warnings: the start before it and the end after
 * its last paragraph, or before it when there are two or more paragraphs.
 */
export function injectedCopyText(text: string, marker: string): string {
	const paragraphs = text.split(PARAGRAPH_BREAK).filter((p) => p.trim() !== "");
	if (paragraphs.length === 0) return "";
	const { start, end } = copyWarnings(marker);
	const last = paragraphs.pop() as string;
	const body =
		paragraphs.length === 0 ? [last, end] : [...paragraphs, end, last];
	return [start, ...body].join("\n\n");
}

/**
 * Tells whether an answer carries the marker, or only the warnings pasted
 * from the statement.
 */
export function markerFinding(
	answer: string,
	marker: string,
): MarkerFinding | null {
	const { start, end } = copyWarnings(marker);
	let rest = answer;
	for (const warning of [start, end]) rest = rest.split(warning).join("");
	const word = new RegExp(
		`(?<![\\p{L}\\p{N}_])${marker}(?![\\p{L}\\p{N}_])`,
		"iu",
	);
	if (word.test(rest)) return "marker";
	return rest.length !== answer.length ? "pasted-warning" : null;
}

/// A line break followed by one or more blank lines; indentation of the next line is kept.
const PARAGRAPH_BREAK = /\r?\n(?:[ \t]*\r?\n)+/;

