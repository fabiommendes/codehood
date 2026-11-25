/**
 * Builds a release tag into a tarball a server can run after a production
 * `pnpm install`, without building anything itself.
 *
 * Usage: `pnpm run package <tag> --out <dir> --config <file> [--rehearse <db>]`
 *
 * The tag is exported from git into a scratch directory and built there, so
 * uncommitted work never ships. `--config` is the instance's
 * `codehood.config.ts`: it replaces the tag's own, and its build-time
 * constants (address, locale, time zone, runner origin) are baked into the
 * build. Tags older than the configuration file read `PUBLIC_URL` (required),
 * `CODEHOOD_LOCALE` and `SERVER_TZ` from the environment instead.
 *
 * `--rehearse <db>` applies the release's migrations to a copy of `<db>`,
 * typically a fresh copy of the production database, then runs the built
 * `manage check-json` on it, and aborts if either fails: SQL migrations never
 * convert the JSON the columns hold, so a release whose code cannot read the
 * stored data would pass them.
 * `--keep` leaves the scratch directory behind for inspection.
 *
 * The tarball holds `dist/` (server, assets and `manage.mjs`), the Prisma
 * schema, migrations and config, the manifests pnpm installs from, and a
 * `RELEASE` file recording what was built.
 */
import { execSync, spawnSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../src/config/integration";
import { i18nDir, loadCatalog, resolveBuildLocale } from "./lib/i18n-catalog";

const SHIPPED = [
	"dist",
	"package.json",
	"pnpm-lock.yaml",
	"pnpm-workspace.yaml",
	"prisma",
	"prisma.config.ts",
	"RELEASE",
];

const { values: args, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		out: { type: "string" },
		config: { type: "string" },
		rehearse: { type: "string" },
		keep: { type: "boolean", default: false },
	},
});

function fail(message: string): never {
	console.error(`\n✖ ${message}`);
	process.exit(1);
}

/// Runs a command in `cwd` with inherited output, aborting if it fails.
function run(
	label: string,
	cwd: string,
	command: string,
	commandArgs: string[],
	env: NodeJS.ProcessEnv = process.env,
): void {
	console.log(`\n▶ ${label}`);
	const { status } = spawnSync(command, commandArgs, {
		cwd,
		env,
		stdio: "inherit",
	});
	if (status !== 0) fail(`${label} failed (exit code ${status}).`);
}

const tag = positionals[0];
if (!tag || !args.out) {
	fail("Usage: pnpm run package <tag> --out <dir> --config <file>");
}

/// Variables that set build-time constants before the configuration file.
const LEGACY_BUILD_VARS = ["PUBLIC_URL", "CODEHOOD_LOCALE", "SERVER_TZ"];

const commit = spawnSync("git", ["rev-parse", "--verify", `${tag}^{commit}`], {
	encoding: "utf8",
});
if (commit.status !== 0) fail(`Unknown tag ${tag}.`);

const out = resolve(args.out);
// `mdq` is linked from `../mdq/mdq-js`, so the export gets a sibling that
// points at the local mdq checkout.
const scratch = mkdtempSync(join(tmpdir(), "codehood-package-"));
const work = join(scratch, "codehood");
mkdirSync(work);
symlinkSync(resolve("../mdq"), join(scratch, "mdq"));

try {
	console.log(`▶ Exporting ${tag} to ${work}`);
	execSync(`git archive ${tag} -- . ':(exclude)cli' | tar -x -C ${work}`);

	// What gets baked in: the configuration file, or the environment for
	// tags that predate it.
	let publicUrl = process.env.PUBLIC_URL ?? "";
	let timeZone = process.env.SERVER_TZ ?? "";
	let requestedLocale = process.env.CODEHOOD_LOCALE;
	if (existsSync(join(work, "codehood.config.ts"))) {
		if (!args.config) fail(`${tag} needs --config <codehood.config.ts>.`);
		const stale = LEGACY_BUILD_VARS.filter((name) => process.env[name]);
		if (stale.length > 0) {
			fail(
				`${stale.join(", ")} no longer reach the build; set them in ${args.config} and unset them.`,
			);
		}
		const file = resolve(args.config);
		let config: Awaited<ReturnType<typeof loadConfig>>;
		try {
			config = await loadConfig(file);
		} catch (error) {
			fail(error instanceof Error ? error.message : String(error));
		}
		copyFileSync(file, join(work, "codehood.config.ts"));
		publicUrl = config.instance.publicUrl;
		timeZone = config.instance.timeZone;
		requestedLocale = config.instance.locale;
	} else {
		if (args.config) fail(`${tag} predates codehood.config.ts; drop --config.`);
		if (!publicUrl) fail("Set PUBLIC_URL to the instance's address.");
	}

	// Checked against the tag's own catalogue, before the slow install. Tags
	// older than the translations have no catalogue and build in English.
	let locale = "en";
	if (existsSync(join(i18nDir(work), "project.inlang"))) {
		try {
			locale = resolveBuildLocale(requestedLocale, loadCatalog(work));
		} catch (error) {
			fail(error instanceof Error ? error.message : String(error));
		}
	} else if (process.env.CODEHOOD_LOCALE) {
		fail(`${tag} predates translations; unset CODEHOOD_LOCALE.`);
	}

	// The build's own .env would otherwise be read by prisma.config.ts.
	const env = {
		...process.env,
		ENVIRONMENT: "prod",
		DATABASE_URL: "file:./build.db",
		// Blank selects the build's own codehood.config.ts, the copy of --config.
		CODEHOOD_CONFIG: "",
	};
	run("Building mdq", join(scratch, "mdq", "mdq-js"), "pnpm", ["build"], env);
	run(
		"Installing dependencies",
		work,
		"pnpm",
		["install", "--frozen-lockfile"],
		env,
	);
	run(
		"Generating the Prisma client",
		work,
		"pnpm",
		["run", "db:generate"],
		env,
	);
	run("Building", work, "pnpm", ["run", "build"], env);

	if (args.rehearse) {
		const copy = join(work, "rehearsal.db");
		copyFileSync(resolve(args.rehearse), copy);
		run(
			"Rehearsing the migrations",
			work,
			"pnpm",
			["exec", "prisma", "migrate", "deploy"],
			{
				...env,
				DATABASE_URL: `file:${copy}`,
			},
		);
		// Tags older than the command have nothing to run.
		if (existsSync(join(work, "src", "commands", "check-json.ts"))) {
			run(
				"Checking the JSON columns",
				work,
				"node",
				["dist/manage.mjs", "check-json"],
				{
					...env,
					DATABASE_URL: `file:${copy}`,
				},
			);
		} else {
			console.log(`\n▶ ${tag} predates check-json; JSON columns not checked.`);
		}
	}

	const version = tag.replace(/^v/, "");
	writeFileSync(
		join(work, "RELEASE"),
		[
			`version=${version}`,
			`commit=${commit.stdout.trim()}`,
			`public_url=${publicUrl}`,
			`server_tz=${timeZone}`,
			`locale=${locale}`,
			`built_at=${new Date().toISOString()}`,
			"",
		].join("\n"),
	);

	mkdirSync(out, { recursive: true });
	const tarball = join(out, `codehood-${version}.tar.gz`);
	execSync(`tar -czf ${tarball} -C ${work} ${SHIPPED.join(" ")}`);
	console.log(`\n✔ ${tarball}`);
} finally {
	if (args.keep) console.log(`Kept ${work}`);
	else rmSync(scratch, { recursive: true, force: true });
}
