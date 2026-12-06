import { readFileSync } from "node:fs";
import path from "node:path";
import {
	buildComponentKit,
	type KitRecord,
	kitRecord,
} from "../scripts/lib/component-kit";
import { expect, test } from "./fixtures";

/// The copy of the style kit that `codehood-components` vendors is recorded by
/// hash in `src/fixtures/components/kit.json`. This spec fails when the kit
/// (its CSS, `kit-overrides.css`, or the installed daisyUI) changed after the
/// record was written, which would leave the vendored copy behind.

const root = path.resolve(import.meta.dirname, "..");

test("the recorded hash of the vendored kit is the one of the current kit", async () => {
	const record = JSON.parse(
		readFileSync(path.join(root, "src/fixtures/components/kit.json"), "utf8"),
	) as KitRecord;
	const current = kitRecord(root, await buildComponentKit(root));
	expect(
		current,
		"the style kit changed: run `pnpm run components:kit` and commit kit.json, then vendor the file in codehood-components",
	).toEqual(record);
});
