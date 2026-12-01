import type { AstroGlobal } from "astro";
import type { UserActor } from "@/auth/actor";
import { hasPerm } from "@/auth/permissions";
import { NotAllowed } from "@/core/error";
import { type Course, db } from "@/db";
import { type CourseTab, courseTabs } from "@/ui/course-tabs";
import {
	type CourseRef,
	type CourseUrls,
	type Href,
	parseCourseSegment,
	urls,
} from "@/urls";

export type LoadCourseResult =
	| {
			course: Course;
			/// The course's own page; the other pages are in `links`.
			href: Href;
			ref: CourseRef;
			links: CourseUrls;
			tabs: readonly CourseTab[];
			/// The visitor, signed in: an anonymous one was redirected to `/login`.
			actor: UserActor;
	  }
	| { redirect: Response };

// TODO: IMPORTANT! database access must be done through service classes.
/**
 * The four steps every course page needs: parse the URL segment, load the
 * course, check the actor may see it, and 403/404 on failure. `Astro.rewrite`
 * keeps the browser URL (unlike `Astro.redirect`), which is what lets the 403
 * page name the course the visitor was trying to reach. Also hands back the
 * course's URLs (`links`), so the course reference isn't rebuilt on
 * every page, and the tab strip the actor sees, which
 * `CourseHeader` renders.
 *
 * Pass `manage: true` on instructor-only pages (`/manage`, `/roster`) to
 * also require `enrollment.manage`, not just visibility — the same predicate
 * `courseTabs` uses to decide whether those tabs even show up.
 */
export async function loadCourse(
	Astro: AstroGlobal,
	disciplineSlug: string | undefined,
	courseSegment: string | undefined,
	opts?: { manage?: boolean },
): Promise<LoadCourseResult> {
	const actor = Astro.locals.actor;
	if (!actor) {
		const next = `${Astro.url.pathname}${Astro.url.search}`;
		return {
			redirect: Astro.redirect(urls.login({ next })),
		};
	}

	const parsed = courseSegment ? parseCourseSegment(courseSegment) : null;
	if (!disciplineSlug || !courseSegment || !parsed) {
		return { redirect: await Astro.rewrite(urls.notFound()) };
	}
	const segment = courseSegment;

	let course: Course | null;
	try {
		course = await db.course.findOne(
			{
				discipline: disciplineSlug,
				instructor: parsed.instructor,
				edition: parsed.edition,
			},
			{ actor },
		);
	} catch (error) {
		if (error instanceof NotAllowed) {
			return { redirect: await forbidden(Astro, segment) };
		}
		throw error;
	}

	if (!course) {
		return { redirect: await Astro.rewrite(urls.notFound()) };
	}
	if (opts?.manage && !hasPerm(actor, "enrollment.manage", course)) {
		return { redirect: await forbidden(Astro, segment) };
	}

	const ref: CourseRef = {
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	};
	const links = urls.course(ref);
	return {
		course,
		href: links.index(),
		ref,
		links,
		tabs: courseTabs(course, ref, actor),
		actor,
	};
}

function forbidden(Astro: AstroGlobal, courseName: string): Promise<Response> {
	const url = new URL(urls.forbidden(), Astro.url);
	url.searchParams.set("course", courseName);
	return Astro.rewrite(url);
}
