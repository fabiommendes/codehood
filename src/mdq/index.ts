/**
 * The MDQ questions this server hosts, on top of the `mdq` library.
 *
 * Documents, public forms, responses and scores all follow the mdq spec; this
 * module only adds the few checks a service needs before writing.
 */

import {
	attachmentFieldRules,
	type CodeQuestion,
	checkUniqueAttachmentNames,
	type Diagnostic,
	type PublicQuestion as MdqPublicQuestion,
	publicForm as mdqPublicForm,
	modelDiagnostics,
	NotAutoGradable,
	parseTextResponse,
	Question,
	scoreResponse,
} from "mdq";
import { z } from "zod";
import { elmModule } from "@/components/runner/test-report";
import {
	ElmExamplesError,
	elmAnswerModule,
	elmExampleCases,
} from "@/services/elm-examples";

export type {
	BlankScore,
	ChoiceBlank,
	CodeQuestion,
	Diagnostic,
	EssayQuestion,
	FillInQuestion,
	FillInResponse,
	MultipleChoiceQuestion,
	MultipleChoiceResponse,
	MultipleSelectionQuestion,
	MultipleSelectionResponse,
	NumericBlank,
	NumericQuestion,
	NumericResponse,
	OrderingLine,
	OrderingQuestion,
	OrderingResponse,
	PublicBlank,
	PublicChoice,
	PublicCodeQuestion,
	PublicEssayQuestion,
	PublicFillInQuestion,
	PublicMultipleChoiceQuestion,
	PublicMultipleSelectionQuestion,
	PublicNumericQuestion,
	PublicOrderingQuestion,
	PublicShortAnswerQuestion,
	PublicTest,
	PublicTrueFalseQuestion,
	QuestionResponse,
	QuestionScore,
	ShortAnswerBlank,
	ShortAnswerQuestion,
	TextResponse,
	TrueFalseQuestion,
	TrueFalseResponse,
	UploadQuestion,
	UploadResponse,
} from "mdq";
export {
	combineBlanks,
	correctResponses,
	MissingIdError,
	NotAutoGradable,
	ResponseError,
	scoreBlanks,
	scoreResponse,
	withIds,
} from "mdq";

/** A question document of any mdq type. */
export const questionDocument = Question;

/** A question document of any mdq type. */
export type QuestionDocument = Question;

/**
 * A question document as a version stores it in `QuestionData.privatePayload`:
 * the mdq document, beside which the version may keep the initial rubric of the
 * question (`rubric`, as the dev seed writes it). Only a code question has
 * `rubric` in its document; for the other types it is read by
 * `parseInitialRubric`, which takes any value and skips what it cannot use, so
 * the key is left out before the document is parsed, and nothing else is.
 */
export const storedQuestionDocument = z.preprocess((value) => {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return value;
	}
	const record = value as Record<string, unknown>;
	if (record.type === "code" || !("rubric" in record)) return value;
	const { rubric: _initialRubric, ...document } = record;
	return document;
}, questionDocument);

/** The type of a question document. */
export type QuestionType = QuestionDocument["type"];

/** The public form of a question document. */
export type PublicQuestion = MdqPublicQuestion;

/** The public form of a question document, as mdq's `publicForm`. */
export const publicForm = mdqPublicForm;

/**
 * The rules of the mdq spec that `question` breaks beyond its schema, such as a
 * fill-in stem naming a blank it never defines.
 */
export function questionProblems(question: QuestionDocument): Diagnostic[] {
	return [
		...modelDiagnostics(question).filter((d) => d.severity === "error"),
		...(question.type === "code" ? codeProblems(question) : []),
	];
}

/**
 * The rules of the mdq spec that a list of attachments breaks beyond its
 * schema: duplicate names, and a name or format that disagrees with the origin.
 */
export function attachmentProblems(attachments: unknown): Diagnostic[] {
	const duplicate = checkUniqueAttachmentNames(attachments);
	return [
		...attachmentFieldRules(attachments),
		...(duplicate ? [duplicate] : []),
	];
}

/// What this server demands of a code question beyond the mdq model rules: resolved test sources and no manual item that counts.
function codeProblems(question: CodeQuestion): Diagnostic[] {
	const problems: Diagnostic[] = [];
	for (const [index, source] of (question.tests ?? []).entries()) {
		if (source.text !== undefined) continue;
		problems.push({
			severity: "error",
			code: "unresolved-test-source",
			message: `tests[${index}] (${source.origin ?? source.format}) is not resolved: it has no text`,
			path: ["tests", index],
		});
	}
	for (const [index, item] of (question.rubric ?? []).entries()) {
		if ((item.value ?? 1) === 0) continue;
		problems.push({
			severity: "error",
			code: "manual-rubric-item-with-value",
			message: `rubric[${index}] is a manual item worth ${item.value ?? 1}, but only manual items worth 0 are accepted`,
			path: ["rubric", index],
		});
	}
	return [...problems, ...elmTestSourceProblems(question)];
}

/**
 * The author mistakes of the test sources of an Elm question: an invalid
 * examples block (or one with no `file` to import), a source with no `module`
 * header that is linked or not Elm, and two sources whose modules collide
 * with each other or with the answer module.
 *
 * Syntax only, and a source with no text is skipped.
 */
export function elmTestSourceProblems(question: CodeQuestion): Diagnostic[] {
	if (question.language !== "elm") return [];
	const sources = (question.tests ?? []).flatMap((source, index) =>
		source.text !== undefined
			? [
					{
						index,
						text: source.text,
						format: source.format,
						linked: source.origin !== undefined,
						module: elmModule(source.text),
					},
				]
			: [],
	);
	const answer =
		question.file === undefined ? null : elmAnswerModule(question.file);
	const problems: Diagnostic[] = [];
	const report = (code: string, index: number, message: string) =>
		problems.push({
			severity: "error",
			code,
			message: `tests[${index}]: ${message}`,
			path: ["tests", index],
		});
	for (const { index, text, format, linked, module } of sources) {
		if (module !== null) {
			const first = sources.find((other) => other.module === module);
			if (first && first.index !== index) {
				report(
					"elm-module-collision",
					index,
					`the module ${module} is also declared by tests[${first.index}]`,
				);
			}
			continue;
		}
		if (linked || format !== "elm") {
			report(
				"elm-test-source-without-module",
				index,
				linked
					? "a linked Elm source needs a `module` header"
					: `a ${format} source of an Elm question needs a \`module\` header`,
			);
			continue;
		}
		if (answer === null) {
			report(
				"elm-examples-without-file",
				index,
				"an examples block needs the question to declare its `file`",
			);
		}
		try {
			elmExampleCases(text);
		} catch (error) {
			if (!(error instanceof ElmExamplesError)) throw error;
			report("invalid-elm-examples", index, error.message);
			continue;
		}
		const name = `Examples${index}`;
		const other = sources.find(
			(source) => source.index !== index && source.module === name,
		);
		if (name === answer || other) {
			const target = other
				? `the module of tests[${other.index}]`
				: "the answer module";
			report(
				"elm-module-collision",
				index,
				`the generated module ${name} collides with ${target}`,
			);
		}
	}
	return problems;
}

/**
 * Checks that `response` is a well-formed response to `question`, or `null`
 * for a skipped question.
 *
 * A response that only an instructor can grade is well formed.
 *
 * @throws {ResponseError} If the response has the wrong shape or names a
 *   choice or blank the question does not have.
 */
export function assertResponse(
	question: QuestionDocument,
	response: unknown,
): void {
	if (response === null) return;
	// A code response is the content of the file; the grading is not the server's.
	if (question.type === "code") {
		parseTextResponse(response);
		return;
	}
	try {
		scoreResponse(question, response);
	} catch (error) {
		if (!(error instanceof NotAutoGradable)) throw error;
	}
}
