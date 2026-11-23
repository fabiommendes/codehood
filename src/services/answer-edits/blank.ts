import { firstFencedCode } from "mdq";

/**
 * The text the editor of a question shows while it has no answer: the first fenced block of a code question's template, nothing otherwise.
 *
 * Reads the question's public payload, so it runs on the server and in the browser alike.
 *
 * @example
 * blankAnswerOf({ type: "essay" }); // => ""
 */
export function blankAnswerOf(question: {
	type?: unknown;
	template?: unknown;
}): string {
	if (question.type !== "code" || typeof question.template !== "string") {
		return "";
	}
	return question.template ? (firstFencedCode(question.template) ?? "") : "";
}
