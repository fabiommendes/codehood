import { authLabels, sessions } from "./common.mjs";
export const title = "Conta: sessões";
export const state = (v) => sessions(v);
export const group = (v) =>
	v.user === "deleted"
		? "apagada"
		: v.old.laptop || v.old.phone
			? "antiga"
			: "normal";
export const colors = { normal: "blue", antiga: "orange", apagada: "tan" };
// Steps on the API key never move this chart.
const hidden = new Set([
	"UseKey",
	"ApiLogin",
	"CreateApiKey",
	"RevokeApiKey",
	"LogoutByKey",
	"RevokeAllApiKeys",
	"ForceRevokeApiKeys",
]);
export const step = (a) => (hidden.has(a) ? null : (authLabels[a] ?? a));
