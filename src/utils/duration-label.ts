import { m } from "@/i18n";

/** Formats a length of time as hours and minutes, minutes and seconds, or seconds, rounded to the second. */
export function durationLabel(ms: number): string {
	const total = Math.round(ms / 1000);
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const seconds = total % 60;
	if (hours > 0) return m.exams_edits_hours({ hours, minutes });
	if (minutes > 0) return m.exams_edits_minutes({ minutes, seconds });
	return m.exams_edits_seconds({ seconds });
}
