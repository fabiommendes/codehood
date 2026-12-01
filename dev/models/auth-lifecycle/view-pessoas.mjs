import { inviteLabels, people, redeemer } from "./common.mjs";
export const title = "Convite: quem usou";
export const state = (v) => people(v);
const uses = new Set(["AcceptInvite", "JoinWithInvite"]);
const shown = new Set(["CreateInvite", "RevokeInvite"]);
export const step = (a, from, to) =>
	uses.has(a) ? redeemer(from, to) : shown.has(a) ? inviteLabels[a] : null;
