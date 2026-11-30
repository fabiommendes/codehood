/**
 * dependency-cruiser parses TypeScript with the `typescript` package, and
 * supports `<7` or `>=7.1`. This repository is on 7.0, which ships no
 * programmatic API, so the cruiser would silently skip every `.ts` file.
 * Importing this module redirects `typescript` to the `typescript-6` alias for
 * the current process, the same way `scripts/astro-check.ts` does. Drop it
 * once the project is on TypeScript >= 7.1.
 */

import { createRequire, registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const ts6Main = require.resolve("typescript-6");
const ts6Root = path.dirname(path.dirname(ts6Main));

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === "typescript") {
			return { url: pathToFileURL(ts6Main).href, shortCircuit: true };
		}
		if (specifier.startsWith("typescript/")) {
			const file = path.join(ts6Root, specifier.slice("typescript/".length));
			return { url: pathToFileURL(file).href, shortCircuit: true };
		}
		return nextResolve(specifier, context);
	},
});
