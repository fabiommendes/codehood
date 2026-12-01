import type { AstroCookies } from "astro";
import { SESSION_COOKIE, SESSION_COOKIE_OPTIONS } from "@/config/instance";

/**
 * The attributes a session cookie deletion must carry to match how it was set.
 *
 * Browsers ignore a `__Host-` Set-Cookie without `Secure`, so the removal has
 * to repeat the options of the original cookie.
 */
export function sessionCookieClearOptions(
	options: typeof SESSION_COOKIE_OPTIONS = SESSION_COOKIE_OPTIONS,
) {
	return { ...options };
}

/** Deletes the session cookie in a way the browser accepts in every environment. */
export function clearSessionCookie(cookies: AstroCookies): void {
	cookies.delete(SESSION_COOKIE, sessionCookieClearOptions());
}

/**
 * Hands the browser the token of a session just opened, to expire when the session does.
 */
export function setSessionCookie(
	cookies: AstroCookies,
	opened: { token: string; session: { expiresAt: Date } },
): void {
	cookies.set(SESSION_COOKIE, opened.token, {
		...SESSION_COOKIE_OPTIONS,
		expires: opened.session.expiresAt,
	});
}
