import { invite, inviteLabels } from "./common.mjs";
export const title = "Convite: validade";
export const state = (v) => invite(v);
export const step = (a) => inviteLabels[a] ?? null;
