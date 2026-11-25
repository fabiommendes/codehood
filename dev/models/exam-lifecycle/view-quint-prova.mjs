import { actionFromQuint, fromQuint } from "./quint-adapter.mjs";
import * as view from "./view-prova.mjs";
export const title = `${view.title} (Quint)`;
export const state = (v) => view.state(fromQuint(v));
export const step = (a, from, to) =>
	view.step(actionFromQuint(a), fromQuint(from), fromQuint(to));
export const group = (v) => view.group(fromQuint(v));
export const colors = view.colors;
