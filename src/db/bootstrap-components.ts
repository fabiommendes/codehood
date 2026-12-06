import { FULL_ACCESS, SYSTEM } from "@/auth/actor";
import { type Course, db } from "@/db";
import {
	type ComponentFixtureFile,
	readComponentFixture,
} from "@/db/component-fixture";
import {
	getInstalledBuilder,
	setInstalledBuilder,
} from "@/db/services/component.service";
import { hashBytes } from "@/utils/content-hash";

/// The source of `broken`: it does not compile, so its build fails.
const BROKEN_SOURCE: Record<string, string> = {
	"component.json": `${JSON.stringify({ name: "broken", main: "src/Main.elm" }, null, 2)}\n`,
	"src/Main.elm": [
		"module Main exposing (main)",
		"",
		"import Codehood.Component as Component",
		"import Codehood.Html as H exposing (Html)",
		"import Json.Decode as Decode",
		"",
		"",
		"type alias Model =",
		"    { count : Int }",
		"",
		"",
		"type Msg",
		"    = Increment",
		"",
		"",
		"main : Component.Program Model Msg",
		"main =",
		"    Component.element",
		"        { flags = Decode.succeed ()",
		"        , init = \\_ () -> ( { count = 0 }, Cmd.none )",
		"        , update = \\_ model -> ( { model | count = model.count + 1 }, Cmd.none )",
		"        , view = view",
		"        , subscriptions = \\_ -> Sub.none",
		"        }",
		"",
		"",
		"view : Component.Context -> Model -> Html Msg",
		"view _ model =",
		"    H.text model.count",
		"",
	].join("\n"),
};

/// What the compiler said about `BROKEN_SOURCE`.
const BROKEN_LOG = [
	"Compiling ...Detected problems in 1 module.",
	"-- TYPE MISMATCH - src/Main.elm",
	"",
	"The 1st argument to `text` is not what I expect:",
	"",
	"29|     H.text model.count",
	"               ^^^^^^^^^^^",
	"The value at .count is a:",
	"",
	"    Int",
	"",
	"But `text` needs the 1st argument to be:",
	"",
	"    String",
	"",
	"Hint: Want to convert an Int into a String? Use the String.fromInt function!",
	"error [compile]: elm make failed (exit 1)",
].join("\n");

/// The source of a component as a write carries it: the files with their hashes, and the bytes by hash.
function sourceWrite(files: readonly ComponentFixtureFile[]) {
	const blobs: Record<string, Buffer> = {};
	const listed = files.map(({ path, bytes }) => {
		const hash = hashBytes(bytes);
		blobs[hash] = bytes;
		return { path, hash };
	});
	return { files: listed, blobs };
}

/**
 * Seeds the interactive components of `course`: `sorting`, whose build passed, and `broken`, whose build failed.
 *
 * The builds are not run: `sorting` is stored with the artifact of its
 * fixture, as the build loop stores one, for the `codehood-components` version
 * the fixture records. A server with another version queues a new build and
 * keeps serving this one until the new passes.
 */
export async function seedComponents(course: Course["id"]): Promise<void> {
	const sorting = readComponentFixture("sorting");
	const installed = getInstalledBuilder();
	setInstalledBuilder(sorting.meta.cliVersion);
	try {
		await db.component.create(
			{ course, slug: "sorting", ...sourceWrite(sorting.source) },
			FULL_ACCESS,
		);
		const queued = await db.componentBuild.claimNext(FULL_ACCESS);
		if (!queued) throw new Error("the build of `sorting` was not queued");
		const stored = [];
		for (const { path, bytes } of sorting.artifact) {
			const blob = await db.blob.storeBytes(bytes, { actor: SYSTEM });
			stored.push({ path, hash: blob.hash, bytes: bytes.length });
		}
		const script = stored.find((file) => file.path === "component.js");
		await db.componentBuild.complete(
			queued.id,
			{
				kind: "ok",
				tag: sorting.index.tag,
				scriptHash: script?.hash ?? "",
				files: stored,
				log: "",
			},
			FULL_ACCESS,
		);

		await db.component.create(
			{
				course,
				slug: "broken",
				...sourceWrite(
					Object.entries(BROKEN_SOURCE).map(([path, text]) => ({
						path,
						bytes: Buffer.from(text),
					})),
				),
			},
			FULL_ACCESS,
		);
		const failing = await db.componentBuild.claimNext(FULL_ACCESS);
		if (!failing) throw new Error("the build of `broken` was not queued");
		await db.componentBuild.complete(
			failing.id,
			{ kind: "failed", log: BROKEN_LOG },
			FULL_ACCESS,
		);
	} finally {
		setInstalledBuilder(installed);
	}
}
