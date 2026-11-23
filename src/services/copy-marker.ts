import { createHash } from "node:crypto";

/**
 * Returns four lowercase hex digits derived from the exam, question and username, stable and secret-free.
 *
 * Server only: the page hands each question's marker to the exam island.
 */
export function copyMarker(ids: {
	examId: number;
	questionId: number;
	username: string;
}): string {
	return createHash("sha256")
		.update(JSON.stringify([ids.examId, ids.questionId, ids.username]))
		.digest("hex")
		.slice(0, 4);
}

/**
 * Returns the copy marker of each question of `exam` for `username`, keyed by question slug; empty for PRACTICE, which injects nothing.
 */
export function copyMarkersOf(
	exam: {
		id: number;
		type: string;
		questions: readonly { slug: string; id: number }[];
	},
	username: string,
): Record<string, string> {
	if (exam.type === "PRACTICE") return {};
	return Object.fromEntries(
		exam.questions.map((entry) => [
			entry.slug,
			copyMarker({ examId: exam.id, questionId: entry.id, username }),
		]),
	);
}
