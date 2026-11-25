import { exam, labels } from "./common.mjs";
export const title = "Prova (visão da turma)";
export const state = (v) => exam(v);
export const group = (v) =>
	v.released
		? "liberada"
		: v.status === "DRAFT" || v.status === "ARCHIVED"
			? "oculta"
			: "visivel";
export const colors = { oculta: "tan", visivel: "blue", liberada: "purple" };
export const step = (a) => labels[a] ?? a;
