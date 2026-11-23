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
