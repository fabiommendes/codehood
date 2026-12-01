import { expect, test } from "./fixtures";
import { seedUser } from "./stories/helpers";

/**
 * The admin guard covers `/admin` and the paths under it, and nothing else
 * that merely starts with the same letters, such as a discipline slugged
 * `administration`.
 */

test("an anonymous visitor to /admin or a page under it is sent to /login", async ({
	request,
}) => {
	for (const path of ["/admin", "/admin/users"]) {
		const res = await request.get(path, { maxRedirects: 0 });
		expect(res.status(), path).toBe(302);
		expect(res.headers().location, path).toMatch(/^\/login/);
	}
});

test("a student on a path that only starts with the letters 'admin' is not sent to /403", async ({
	request,
}) => {
	const student = await seedUser({ role: "STUDENT" });
	// The web login: it is the one that leaves a session cookie on `request`.
	const login = await request.post("/_actions/auth.login", {
		form: { login: student.username, password: student.password },
	});
	expect(login.ok()).toBe(true);

	const res = await request.get("/administration/some-course", {
		maxRedirects: 0,
	});
	expect(res.headers().location ?? "").not.toMatch(/^\/403/);
});
