import { authLabels, key } from "./common.mjs";
export const title = "Conta: chave de API";
export const state = (v) => key(v);
export const group = (v) =>
	v.user === "deleted" ? "apagada" : v.keyOld ? "antiga" : "normal";
export const colors = { normal: "blue", antiga: "orange", apagada: "tan" };
export const step = (a) => authLabels[a] ?? a;
