/**
 * The texts a student copied, cut or dragged out of the answers of an exam
 * page, so pasting one of them back into an answer counts as moving their own
 * text and not as bringing text in from outside.
 *
 * Lives as long as the page: nothing is stored, and a reload forgets it.
 */

/// How many copied texts the page remembers; an older one is forgotten first.
export const INTERNAL_COPY_LIMIT = 20;

/**
 * A text with its line endings as `\n`.
 *
 * The clipboard of the system may give back `\r\n` (Windows) or `\r` for a
 * text copied with `\n`; nothing else of the text is changed, so a paste
 * that differs in spaces, even trailing ones, is not the same text.
 */
export function clipboardKey(text: string): string {
	return text.replace(/\r\n?/g, "\n");
}

/** The most recent texts copied from the answers of the page. */
export class InternalCopies {
	private readonly texts: string[] = [];

	constructor(private readonly limit = INTERNAL_COPY_LIMIT) {}

	/** Remembers `text`, copied from an answer; an empty text is ignored. */
	remember(text: string): void {
		if (text === "") return;
		const key = clipboardKey(text);
		const known = this.texts.indexOf(key);
		if (known >= 0) this.texts.splice(known, 1);
		this.texts.push(key);
		if (this.texts.length > this.limit) this.texts.shift();
	}

	/** Whether `text` is one the page remembers, its line endings aside. */
	has(text: string): boolean {
		return text !== "" && this.texts.includes(clipboardKey(text));
	}
}
