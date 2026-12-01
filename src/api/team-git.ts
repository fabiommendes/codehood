import { SYSTEM } from "@/auth/actor";
import type { TeamId } from "@/core/schemas/base";
import { db } from "@/db";
import { pushInProgress, readMain } from "@/services/git/bare";
import { ensureGit } from "@/services/git/boot";
import type { PushRules } from "@/services/git/hook";
import { type GitRequest, notFound, serveGit } from "@/services/git/http";

/// What a push to the repository of a team is held to, and who makes it.
export type TeamWriter = { username: string; rules: PushRules };

/** What serving one git request to a team repository needs. */
export type TeamGitInput = {
	teamId: TeamId;
	key: string;
	request: Request;
	git: GitRequest;
	/// Absent for a read-only door.
	writer?: TeamWriter;
};

/// Records the push that moved `main` from `before`, if any; a failure is left to `reconcile`.
async function recordPush(
	teamId: TeamId,
	before: string | null,
	username: string,
): Promise<void> {
	try {
		const after = await readMain(teamId);
		if (!after || after === before) return;
		await db.team.recordPush(
			{ id: teamId },
			{ username, oldSha: before, newSha: after },
			{ actor: SYSTEM },
		);
	} catch (error) {
		console.error("could not record a push:", error);
	}
}

/// Records, with no author, a push the log is missing; a failure waits for the next access.
async function reconcile(teamId: TeamId): Promise<void> {
	try {
		await db.team.reconcile({ id: teamId }, { actor: SYSTEM });
	} catch (error) {
		console.error("could not reconcile a team:", error);
	}
}

/**
 * Serves a git request to the repository of a team after reconciling its push log with the disk.
 *
 * A push runs under the push lock of the repository (see `receivePack`):
 * it reconciles, reads `main` before git starts and records the push before
 * the response ends, so a client that has seen its `git push` finish finds
 * the record, and no other push can move `main` in between and be recorded
 * under its author.
 */
export async function serveTeamGit(input: TeamGitInput): Promise<Response> {
	const { teamId, writer, git } = input;
	await ensureGit();
	if (git.service === "git-receive-pack" && !writer) return notFound();
	const pushing =
		writer && git.kind === "rpc" && git.service === "git-receive-pack";
	if (!pushing) {
		// The push in progress records its own move of `main`, with its author.
		if (!pushInProgress(teamId)) await reconcile(teamId);
		return serveGit({
			teamId,
			key: input.key,
			request: input.request,
			git,
			...(writer?.rules !== undefined && { rules: writer.rules }),
		});
	}
	let before: string | null = null;
	return serveGit({
		teamId,
		key: input.key,
		request: input.request,
		git,
		rules: writer.rules,
		beforePush: async () => {
			await reconcile(teamId);
			before = await readMain(teamId);
		},
		afterPush: () => recordPush(teamId, before, writer.username),
	});
}
