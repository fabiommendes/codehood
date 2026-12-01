import {
	type AnswerPayload,
	isAnswered,
} from "@/components/exam/answer-payload";

/// How a saved answer is shown in its article.
export type AnswerDisplay =
	| { kind: "empty" }
	| { kind: "text"; text: string; multiline: boolean }
	| { kind: "code"; text: string; highlight: string | null }
	| { kind: "view" };

/**
 * Decides how the answer to a question of `type` is shown.
 *
 * Short, numeric and essay answers become plain text, so the statement is not
 * repeated for each of them. Any other answer is shown by the question's own
 * view, which marks the picks, blanks or lines. An answer with nothing in it
 * is `empty`.
 *
 * An essay whose `content` is `"code"` is `code` instead, with the question's
 * `highlight` tag, which may name a language with no runner. A `code` question
 * is `code` too, with its `language` as the `highlight`.
 */
export function displayAnswer(
	type: string,
	payload: AnswerPayload | undefined,
	essay?: { content?: string | undefined; highlight?: string | undefined },
): AnswerDisplay {
	if (!isAnswered(type, payload)) return { kind: "empty" };
	if (type === "code") {
		return {
			kind: "code",
			text: responseText(payload),
			highlight: essay?.highlight ?? null,
		};
	}
	if (type === "essay" && essay?.content === "code") {
		return {
			kind: "code",
			text: responseText(payload),
			highlight: essay.highlight ?? null,
		};
	}
	switch (type) {
		case "short-answer":
		case "essay":
		case "numeric":
			return {
				kind: "text",
				text: responseText(payload),
				multiline: type === "essay",
			};
		default:
			return { kind: "view" };
	}
}

/// A typed response as text: a string or number as is, a numeric response with its unit.
function responseText(response: unknown): string {
	if (typeof response === "string") return response;
	if (typeof response === "number") return String(response);
	if (Array.isArray(response)) {
		return response
			.flatMap((file) =>
				file && typeof file.name === "string" ? [file.name] : [],
			)
			.join(", ");
	}
	if (response && typeof response === "object" && "value" in response) {
		const { value, unit } = response as { value: unknown; unit?: string };
		return unit ? `${value} ${unit}` : String(value);
	}
	return "";
}
