/// The abstraction function and the action table of
/// `dev/models/auth-lifecycle/InviteLifecycle.tla`.
///
/// `auth.acceptInvite` and `auth.joinWithInvite` cannot be imported here (they
/// need Astro), so `acceptInvite` and `joinWithInvite` below repeat their
/// service calls, in the same order. A change to those handlers that leaves
/// the services alone is therefore not seen by this test.

import { randomBytes } from "node:crypto";
import type { Role } from "@/auth/actor";
import { FULL_ACCESS } from "@/auth/actor";
import { hashPassword } from "@/auth/password";
import { db, type User } from "@/db";
import { prisma } from "@/db/client";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { userFactory } from "@/fixtures/user.factory";
import { DAY, type TestClock } from "./clock";
import { type ActionEntry, attempt, type Scenario } from "./replay";

const PEOPLE = ["invitee", "stranger"] as const;
type Person = (typeof PEOPLE)[number];
type Cap = "one" | "many";

/// The state of `InviteLifecycle`, without its ghost variables.
export interface InviteState {
	inv: "none" | "live" | "revoked";
	kind: "PERSONAL" | "CLASSROOM";
	irole: Role;
	cap: Cap;
	expired: boolean;
	acct: Record<Person, Role | "none">;
	strangerHasE: boolean;
	redeemed: Person[];
}

/// `DEFAULT_EXPIRY_MS` of `invite.service.ts`.
const INVITE_TTL = 7 * DAY;

/// `maxUses` for each cap of the model.
const MAX_USES: Record<Cap, number | null> = { one: 1, many: null };

/// The creators of each role and the course the student invites carry.
async function makeWorld() {
	const create = (role: Role) =>
		db.user.create(userFactory.build({ role }), FULL_ACCESS);
	const creators: Record<Role, User> = {
		ADMIN: await create("ADMIN"),
		INSTRUCTOR: await create("INSTRUCTOR"),
		STUDENT: await create("STUDENT"),
	};
	const course = await persistedCourseFactory.create({
		instructor: creators.INSTRUCTOR.username,
	});
	return { creators, course };
}

let WORLD: ReturnType<typeof makeWorld> | undefined;
let PASSWORD_HASH: Promise<string> | undefined;

/// The hash every account made outside the invite flow shares.
function passwordHash(): Promise<string> {
	PASSWORD_HASH ??= hashPassword("a-password-nobody-types");
	return PASSWORD_HASH;
}

/**
 * No invite yet, and two people with no account: the invitee, who owns the
 * address the personal invites go to, and a stranger.
 */
export async function startInviteScenario(clock: TestClock): Promise<Scenario> {
	WORLD ??= makeWorld();
	const { creators, course } = await WORLD;
	const tag = randomBytes(5).toString("hex");
	const usernames: Record<Person, string> = {
		invitee: `invitee-${tag}`,
		stranger: `stranger-${tag}`,
	};
	const addresses = {
		E: `invitee-${tag}@codehood.test`,
		X: `stranger-${tag}@codehood.test`,
	};
	/// The link both people hold, and how the creator names the invite.
	let invite: { token: string; publicId: string } | undefined;

	const signUp = (person: Person, address: string, role: Role) => ({
		...userFactory.build({ role, username: usernames[person] }),
		email: address,
	});
	const ownAddress = (person: Person) =>
		person === "invitee" ? addresses.E : addresses.X;

	/// The abstraction function.
	async function state(): Promise<InviteState> {
		const row = invite
			? await prisma.invite.findUnique({
					where: { publicId: invite.publicId },
					include: { redemptions: true },
				})
			: null;
		const accounts = await prisma.user.findMany({
			where: { username: { in: Object.values(usernames) } },
		});
		const account = (person: Person) =>
			accounts.find((user) => user.username === usernames[person]);
		return {
			inv: !invite ? "none" : row ? "live" : "revoked",
			// A missing row reads as the placeholders of the model's Init.
			kind: row?.kind ?? "PERSONAL",
			irole: row?.invitedRole ?? "STUDENT",
			cap: row && row.maxUses !== 1 ? "many" : "one",
			expired: row ? row.expiresAt.getTime() < Date.now() : false,
			acct: {
				invitee: account("invitee")?.role ?? "none",
				stranger: account("stranger")?.role ?? "none",
			},
			strangerHasE: account("stranger")?.email === addresses.E,
			redeemed: PEOPLE.filter((person) =>
				row?.redemptions.some((r) => r.username === usernames[person]),
			).sort(),
		};
	}

	/// `auth.acceptInvite`, without the session it opens at the end.
	async function acceptInvite(person: Person, address: string) {
		const token = invite?.token ?? "no-such-invite";
		const found = await db.invite.findOne({ token }, FULL_ACCESS);
		if (!found) return null;
		if (db.invite.checkRedeemable(found, address)) return null;
		return prisma.$transaction(async (tx) => {
			const created = await db.user.create(
				signUp(person, address, found.invitedRole),
				{ ...FULL_ACCESS, tx },
			);
			await db.invite.redeem(token, created.username, address, {
				...FULL_ACCESS,
				tx,
			});
			if (found.courseId) {
				await db.enrollment.create(
					{ course: found.courseId, username: created.username },
					{ ...FULL_ACCESS, tx },
				);
			}
			return created;
		});
	}

	/// `auth.joinWithInvite`. Already being enrolled answers without redeeming.
	async function joinWithInvite(person: Person) {
		const token = invite?.token ?? "no-such-invite";
		const user = await db.user.findOne(
			{ username: usernames[person] },
			FULL_ACCESS,
		);
		const found = await db.invite.findOne({ token }, FULL_ACCESS);
		if (!found || !user) return null;
		if (!found.courseId || found.invitedRole !== "STUDENT") return null;
		if (user.role !== "STUDENT") return null;
		const courseId = found.courseId;
		const enrolled = await db.enrollment.findOne(
			{ course: courseId, username: user.username },
			{ actor: user },
		);
		if (enrolled?.status === "ACTIVE") return courseId;
		if (db.invite.checkRedeemable(found, user.email)) return null;
		await prisma.$transaction(async (tx) => {
			await db.invite.redeem(token, user.username, user.email, {
				...FULL_ACCESS,
				tx,
			});
			await db.enrollment.create(
				{ course: courseId, username: user.username },
				{ ...FULL_ACCESS, tx },
			);
		});
		return courseId;
	}

	const publicId = () => ({ publicId: invite?.publicId ?? "no-such-invite" });
	const byAdmin = { actor: creators.ADMIN };
	/// The environment takes these; when the model does not, there is nothing to refuse.
	const environment = { whenDisabled: () => "skip" as const };

	const actions: Record<string, ActionEntry> = {
		// In this model the student invites carry a course and the others do not.
		CreateInvite: {
			run: (creator, kind, role, cap) =>
				attempt(async () => {
					const created = await db.invite.create(
						{
							kind: kind as InviteState["kind"],
							invitedRole: role as Role,
							email: kind === "PERSONAL" ? addresses.E : null,
							maxUses: MAX_USES[cap as Cap],
							...(role === "STUDENT" && { course: course.id }),
						},
						{ actor: creators[creator as Role] },
					);
					invite = {
						token: created.token as string,
						publicId: created.publicId,
					};
				}),
			// The model has one invite; the code would create a second.
			whenDisabled: (s: InviteState) => (s.inv === "none" ? "refuse" : "skip"),
		},
		AcceptInvite: {
			run: (person, address) =>
				attempt(() =>
					acceptInvite(person as Person, addresses[address as "E" | "X"]),
				),
			// Two limits of the model, not of the code: the invitee only ever types
			// their own address, and a person has one account.
			whenDisabled: (s: InviteState, person, address) =>
				(person === "invitee" && address === "X") ||
				s.acct[person as Person] !== "none"
					? "skip"
					: "refuse",
		},
		JoinWithInvite: {
			run: (person) => attempt(() => joinWithInvite(person as Person)),
			whenDisabled: (s: InviteState, person) =>
				s.redeemed.includes(person as Person) ? "noop" : "refuse",
		},
		// The account comes from outside the invite flow, so the row is written
		// directly, with one password hash for all of them: hashing is slow.
		SignUpElsewhere: {
			run: (person) =>
				attempt(async () => {
					const { password: _password, ...data } = signUp(
						person as Person,
						ownAddress(person as Person),
						"STUDENT",
					);
					return prisma.user.create({
						data: {
							...data,
							githubId: data.username,
							schoolId: data.username,
							passwordHash: await passwordHash(),
						},
					});
				}),
			// A person has one account in the model; the code would make a second.
			whenDisabled: (s: InviteState, person) =>
				s.acct[person as Person] === "none" ? "refuse" : "skip",
		},
		InviteExpires: {
			run: async () => {
				clock.advance(INVITE_TTL + DAY);
				return "accepted";
			},
			...environment,
		},
		ExtendExpiry: {
			run: () =>
				attempt(() =>
					db.invite.update(
						publicId(),
						{ expiresAt: new Date(Date.now() + INVITE_TTL) },
						byAdmin,
					),
				),
		},
		SetMaxUses: {
			run: (cap) =>
				attempt(() =>
					db.invite.update(
						publicId(),
						{ maxUses: MAX_USES[cap as Cap] },
						byAdmin,
					),
				),
		},
		RevokeInvite: {
			run: () => attempt(() => db.invite.delete(publicId(), byAdmin)),
		},
		Revoked: { run: async () => "accepted", ...environment },
	};

	return { state, actions };
}
