/**
 * The statement of a question as the student read it, as HTML.
 */
import { publicForm, type QuestionDocument } from "@/mdq";
import { highlightCodeBlocks, renderMarkdown } from "@/utils/markdown";

/** Renders the stem and epilogue of a question, without its answer key, with its code blocks highlighted. */
export function statementHtml(question: QuestionDocument): Promise<string> {
	const asked = publicForm(question);
	return highlightCodeBlocks(
		renderMarkdown([asked.stem, asked.epilogue].filter(Boolean).join("\n\n")),
	);
}
