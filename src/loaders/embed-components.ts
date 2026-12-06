import type { Actor } from "@/auth/actor";
import { NotAllowed } from "@/core/error";
import type { CourseRef } from "@/core/schemas/course";
import type { ResolvedComponent } from "@/db";
import { db } from "@/db";
import { componentNames, embedComponents } from "@/ui/component-embed";
import { componentKitHref } from "@/ui/component-kit";

/**
 * Embeds the interactive components that rendered Markdown cites, as `actor` may see them in `course`.
 *
 * Without a marker the database is not queried. An actor who may not read the
 * course's contents gets the text of each component only.
 */
export async function embedCourseComponents(
	html: string,
	course: CourseRef,
	actor: Actor,
): Promise<{ html: string; scripts: string[] }> {
	const names = componentNames(html);
	if (names.length === 0) return { html, scripts: [] };
	let resolved = new Map<string, ResolvedComponent>();
	try {
		resolved = await db.component.resolve({ course, names }, { actor });
	} catch (error) {
		if (!(error instanceof NotAllowed)) throw error;
	}
	return embedComponents(html, resolved, componentKitHref);
}
