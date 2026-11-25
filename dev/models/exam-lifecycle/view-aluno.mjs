import { labels, student } from "./common.mjs";
export const title = "Prova (visão do aluno)";
export const state = (v) => student(v);
export const step = (a) => labels[a] ?? a;
