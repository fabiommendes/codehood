import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PassThrough, type Readable } from "node:stream";
import { expect, test } from "@playwright/test";
import {
	bareRepositoryPath,
	createBareRepository,
	GitBusyError,
	GitTimeoutError,
	pushInProgress,
	readMain,
	receivePack,
	repositoryBytes,
} from "@/services/git/bare";
import type { PushRules } from "@/services/git/hook";
import {
	buildSeed,
	cleanupGitTest,
	cloneInto,
	commitFiles,
	defaultRules,
	freshTeamId,
	type GitServer,
	git,
	incompressible,
	pushRequestBody,
	seedOf,
	startGitServer,
} from "./git-server";

/// The push lock of a repository and the quarantine folders of
/// `receive-pack`, looked at on disk: what an interrupted push leaves behind,
/// and who may push while another push runs.

const rulesByTeam = new Map<number, PushRules>();
let server: GitServer;

test.beforeAll(async () => {
	server = await startGitServer((id) => rulesByTeam.get(id) ?? defaultRules());
});

test.afterAll(async () => {
	await server.close();
});

test.afterEach(() => {
	rulesByTeam.clear();
	cleanupGitTest();
});

/// A seeded repository and a clone of it.
async function newTeam(): Promise<{ id: number; dir: string; base: string }> {
	const id = freshTeamId();
	const seed = buildSeed({ "README.md": "# Template\n" });
	await createBareRepository(id, seedOf(seed.head, seed.objects));
	return { id, dir: await cloneInto(server.url(id, "key")), base: seed.head };
}

/// The quarantine folders of a repository.
function quarantines(teamId: number): string[] {
	return readdirSync(path.join(bareRepositoryPath(teamId), "objects")).filter(
		(name) => name.startsWith("tmp_objdir-incoming-"),
	);
}

/// The whole body of a push from the clone of `team`.
async function pushBody(dir: string, from: string): Promise<Buffer> {
	const { commands, pack } = await pushRequestBody(dir, from);
	return Buffer.concat([commands, pack]);
}

/// A push held open half-way through its pack.
async function holdPush(
	teamId: number,
	body: Buffer,
	options: { key?: string; timeoutMs?: number } = {},
): Promise<{ input: PassThrough; output: Readable; error: Promise<unknown> }> {
	const input = new PassThrough();
	const output = receivePack(
		teamId,
		input,
		options.key ?? "holder",
		defaultRules(),
		options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs },
	);
	const error = new Promise<unknown>((resolve) => {
		output.once("error", resolve);
		output.once("close", () => resolve(null));
	});
	output.resume();
	input.write(body.subarray(0, Math.floor(body.length / 2)));
	// receive-pack makes the quarantine as soon as the pack starts.
	await expect.poll(() => quarantines(teamId).length).toBe(1);
	return { input, output, error };
}

/// Waits until the push lock of a repository is free.
async function lockFreed(teamId: number): Promise<void> {
	await expect
		.poll(() => pushInProgress(teamId), { timeout: 10_000 })
		.toBe(false);
}

test.describe("an interrupted push", () => {
	test("a client that goes away mid-push leaves no quarantine and main where it was", async () => {
		const team = await newTeam();
		await commitFiles(team.dir, { "big.bin": incompressible(3_000_000) });
		const held = await holdPush(team.id, await pushBody(team.dir, team.base));

		// What the route does when the request is aborted.
		held.output.destroy();
		await lockFreed(team.id);
		// The lock is freed only after the cleanup.
		expect(quarantines(team.id)).toEqual([]);
		expect(await readMain(team.id)).toBe(team.base);
		held.input.destroy();
	});

	test("a push that runs out of time leaves no quarantine and main where it was", async () => {
		const team = await newTeam();
		await commitFiles(team.dir, { "big.bin": incompressible(3_000_000) });
		const held = await holdPush(team.id, await pushBody(team.dir, team.base), {
			timeoutMs: 1_500,
		});

		expect(await held.error).toBeInstanceOf(GitTimeoutError);
		await lockFreed(team.id);
		expect(quarantines(team.id)).toEqual([]);
		expect(await readMain(team.id)).toBe(team.base);
		held.input.destroy();
	});

	test("a quarantine left on disk is removed before the push measures the room left", async () => {
		const team = await newTeam();
		const leftover = path.join(
			bareRepositoryPath(team.id),
			"objects",
			"tmp_objdir-incoming-left",
		);
		mkdirSync(path.join(leftover, "pack"), { recursive: true });
		writeFileSync(
			path.join(leftover, "pack", "tmp_pack_x"),
			incompressible(2_000_000),
		);
		rulesByTeam.set(
			team.id,
			// Room for the push only once the leftover is gone.
			defaultRules({ maxRepoBytes: 1_000_000 }),
		);

		const sha = await commitFiles(team.dir, { "a.txt": "a\n" });
		const result = await git(team.dir, ["push", "origin", "main"], {
			allowFail: true,
		});
		expect(result.code, result.stderr).toBe(0);
		expect(await readMain(team.id)).toBe(sha);
		expect(quarantines(team.id)).toEqual([]);
		expect(await repositoryBytes(team.id)).toBeLessThan(1_000_000);
	});
});

test.describe("a full repository", () => {
	test("a push whose commands never finish times out and frees the repository", async () => {
		const team = await newTeam();
		const input = new PassThrough();
		const output = receivePack(
			team.id,
			input,
			"slow",
			defaultRules({ maxRepoBytes: 1 }),
			{ timeoutMs: 300 },
		);
		const error = new Promise<unknown>((resolve) =>
			output.once("error", resolve),
		);
		output.resume();
		input.write("00");
		expect(await error).toBeInstanceOf(GitTimeoutError);
		await lockFreed(team.id);
		expect(input.destroyed).toBe(true);
	});
});

test.describe("one push per repository", () => {
	test("a second push to the same repository is busy while the first runs; reads and other repositories are not", async () => {
		const held = await newTeam();
		const other = await newTeam();
		await commitFiles(held.dir, { "big.bin": incompressible(3_000_000) });
		const push = await holdPush(held.id, await pushBody(held.dir, held.base));
		try {
			// Another key, so the per-key ceiling is not what refuses it.
			expect(() =>
				receivePack(held.id, new PassThrough(), "someone-else", defaultRules()),
			).toThrow(GitBusyError);

			const second = await cloneInto(server.url(held.id, "second"));
			await commitFiles(second, { "b.txt": "b\n" });
			const refused = await git(second, ["push", "origin", "main"], {
				allowFail: true,
			});
			expect(refused.code).not.toBe(0);
			expect(refused.stderr).toContain("429");
			expect(await readMain(held.id)).toBe(held.base);

			const sha = await commitFiles(other.dir, { "c.txt": "c\n" });
			const accepted = await git(other.dir, ["push", "origin", "main"], {
				allowFail: true,
			});
			expect(accepted.code, accepted.stderr).toBe(0);
			expect(await readMain(other.id)).toBe(sha);
		} finally {
			push.output.destroy();
			push.input.destroy();
			await lockFreed(held.id);
		}
	});

	test("pushes to different repositories run at the same time", async () => {
		// One after the other: the clones share the ceiling key.
		const teams = [await newTeam(), await newTeam()];
		for (const team of teams) {
			await commitFiles(team.dir, { "big.bin": incompressible(3_000_000) });
		}
		const bodies = await Promise.all(
			teams.map((team) => pushBody(team.dir, team.base)),
		);
		const held = await Promise.all(
			teams.map((team, index) =>
				holdPush(team.id, bodies[index] as Buffer, { key: `holder-${index}` }),
			),
		);
		// Both are under way at once; now let them finish.
		expect(teams.map((team) => pushInProgress(team.id))).toEqual([true, true]);
		const answers = held.map(async (push) => {
			const chunks: Buffer[] = [];
			push.output.on("data", (chunk: Buffer) => chunks.push(chunk));
			await push.error;
			return Buffer.concat(chunks).toString("latin1");
		});
		held.forEach((push, index) => {
			const body = bodies[index] as Buffer;
			push.input.end(body.subarray(Math.floor(body.length / 2)));
		});
		for (const answer of await Promise.all(answers)) {
			expect(answer).toContain("ok refs/heads/main");
		}
		for (const team of teams) {
			const head = (await git(team.dir, ["rev-parse", "HEAD"])).stdout.trim();
			expect(await readMain(team.id)).toBe(head);
			expect(pushInProgress(team.id)).toBe(false);
		}
	});
});
