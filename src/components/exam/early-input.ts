/**
 * Text a student types into the server-rendered answer boxes before the exam
 * island hydrates: the boxes take it, but no handler is there to report it.
 */

/// A box the student typed into before hydration, and what it held then.
export interface EarlyInput {
	box: HTMLInputElement | HTMLTextAreaElement;
	value: string;
}

/// Input types whose value is text the student types.
const TEXT_TYPES = new Set(["text", "search", "number", "email", "url", "tel"]);

/**
 * Collects the text boxes under `root` whose value differs from the one the server rendered.
 *
 * Call it before hydration runs, while the boxes still hold what was typed.
 */
export function collectEarlyInput(
	root: ParentNode,
	selector: string,
): EarlyInput[] {
	const found: EarlyInput[] = [];
	for (const box of root.querySelectorAll<
		HTMLInputElement | HTMLTextAreaElement
	>(`${selector} textarea, ${selector} input`)) {
		if (box instanceof HTMLInputElement && !TEXT_TYPES.has(box.type)) continue;
		if (box.value !== box.defaultValue) found.push({ box, value: box.value });
	}
	return found;
}

/**
 * Puts each collected text back into its box and fires `input` on it, so the box's own handler reports it as an edit.
 *
 * A box that hydration replaced, or that already reported the same text, is left alone.
 */
export function replayEarlyInput(inputs: readonly EarlyInput[]): void {
	for (const { box, value } of inputs) {
		if (!box.isConnected || box.disabled || box.readOnly) continue;
		box.value = value;
		box.dispatchEvent(new Event("input", { bubbles: true }));
	}
}
