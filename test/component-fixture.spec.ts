import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { UserActor } from "@/auth/actor";
import { db } from "@/db";
import { prisma } from "@/db/client";
import { readComponentFixture } from "@/db/component-fixture";
import { setInstalledBuilder } from "@/db/services/component.service";
import { expect, test } from "./fixtures";

/// The pre-built component fixtures, and what the seed makes of them.

/// The version of `codehood-components` the project builds with: the installed package, else the exact version `package.json` asks for, else null.
function pinnedCliVersion(): { version: string; where: string } | null {
	try {
		const require = createRequire(path.join(process.cwd(), "package.json"));
		const manifest = require.resolve("codehood-components/package.json");
		const { version } = JSON.parse(readFileSync(manifest, "utf8")) as {
			version: string;
		};
		return { version, where: "the installed codehood-components" };
	} catch {}
	const pkg = JSON.parse(
		readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
	) as Record<string, Record<string, string> | undefined>;
	const asked =
		pkg.dependencies?.["codehood-components"] ??
		pkg.devDependencies?.["codehood-components"];
	return asked && /^\d+\.\d+\.\d+/.test(asked)
		? { version: asked, where: "the codehood-components in package.json" }
		: null;
}

test("the fixture records the version that built its artifact", () => {
	const fixture = readComponentFixture("sorting");
	expect(fixture.meta.cliVersion).toBe(fixture.index.cliVersion);
	expect(fixture.index.name).toBe("sorting");
	expect(fixture.artifact.map((file) => file.path)).toContain("component.js");
	expect(fixture.source.map((file) => file.path)).toContain("component.json");
});

test("the fixture was built by the codehood-components version the project pins", () => {
	const pinned = pinnedCliVersion();
	test.skip(
		pinned === null,
		"no codehood-components is installed or pinned in package.json yet",
	);
	const fixture = readComponentFixture("sorting");
	expect(
		fixture.meta.cliVersion,
		`The fixture sorting was built by codehood-components ${fixture.meta.cliVersion}, but ${pinned?.where} is ${pinned?.version}. Run \`pnpm run components:fixtures\` and commit src/fixtures/components/.`,
	).toBe(pinned?.version);
});

test.describe("on the seed", () => {
	test.use({ seeded: true });

	test.afterEach(() => setInstalledBuilder(null));

	test("sorting is served from the artifact of its fixture", async () => {
		const fixture = readComponentFixture("sorting");
		const component = await prisma.component.findFirstOrThrow({
			where: { slug: "sorting" },
			include: { servedBuild: true },
		});
		expect(component.servedBuild).toMatchObject({
			state: "OK",
			builder: fixture.meta.cliVersion,
			tag: fixture.index.tag,
		});
		expect(component.servedBuild?.scriptHash).toMatch(/^[0-9a-f]{64}$/);
	});

	test("broken has a failed build with its log, shown to the instructor with the builder installed", async () => {
		const fixture = readComponentFixture("sorting");
		const broken = await prisma.component.findFirstOrThrow({
			where: { slug: "broken" },
			include: { course: { select: { id: true } } },
		});
		const build = await prisma.componentBuild.findFirstOrThrow({
			where: { sourceHash: broken.sourceHash },
		});
		expect(build).toMatchObject({
			state: "FAILED",
			builder: fixture.meta.cliVersion,
		});
		expect(build.log).toContain("TYPE MISMATCH");
		expect(broken.servedBuildId).toBeNull();

		const ada = (await prisma.user.findUniqueOrThrow({
			where: { username: "ada" },
			select: { username: true, name: true, role: true },
		})) as UserActor;
		const student = (await prisma.user.findUniqueOrThrow({
			where: { username: "bob" },
			select: { username: true, name: true, role: true },
		})) as UserActor;
		const names = ["sorting", "broken", "missing"];
		setInstalledBuilder(fixture.meta.cliVersion);
		const forAda = await db.component.resolve(
			{ course: broken.course.id, names },
			{ actor: ada },
		);
		expect(
			names.map((name) => forAda.get(name)?.kind),
			"ready, failed and unknown for the instructor",
		).toEqual(["ready", "failed", "unknown"]);
		const forBob = await db.component.resolve(
			{ course: broken.course.id, names },
			{ actor: student },
		);
		expect(names.map((name) => forBob.get(name)?.kind)).toEqual([
			"ready",
			"unknown",
			"unknown",
		]);
	});
});
