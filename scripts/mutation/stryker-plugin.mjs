/**
 * A Stryker "reporter" that reports nothing: once every mutant has run, it
 * removes the `/dev/shm` database directories the runs inside this checkout's
 * sandboxes left (see test-dirs.mjs). A mutant run Stryker kills on a timeout
 * cannot clean up after itself, and the sandbox itself is deleted right after.
 *
 * Plain JavaScript without imports from Stryker, so the project needs no
 * dependency on `@stryker-mutator/api`: the plugin shape is what
 * `declareClassPlugin(PluginKind.Reporter, ...)` returns.
 */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { removeTestDbDirs } from "./test-dirs.mjs";

class TestDirCleanup {
	static inject = [];

	wrapUp() {
		const sandboxes = path.resolve(".stryker-tmp");
		if (!existsSync(sandboxes)) return;
		for (const name of readdirSync(sandboxes)) {
			removeTestDbDirs(path.join(sandboxes, name));
		}
	}
}

export const strykerPlugins = [
	{
		kind: "Reporter",
		name: "codehood-test-dir-cleanup",
		injectableClass: TestDirCleanup,
	},
];
