/**
 * dependency-cruiser rules. `enforcedRules` hold the layer rules of AGENTS.md
 * that the code already follows: `pnpm run deps` lists their violations and
 * `pnpm run deps --check` (part of `pnpm run lint`) fails on any. The rules
 * `proposedRules` builds from the tiers of `config.ts` are only evaluated, to
 * say in the report how many violations exist today.
 */

import type { IFlattenedRuleSet } from "dependency-cruiser";
import type { Tier } from "./config";

const escapeRegex = (text: string) =>
	text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/// A regular expression source matching the files of one tier.
export function tierPath(tier: Tier, shadowPrefix: string): string {
	const alternatives = tier.modules.map((prefix) =>
		prefix.startsWith("=")
			? `${escapeRegex(prefix.slice(1))}/[^/]+$`
			: `${escapeRegex(prefix)}/`,
	);
	// A `.astro` file is cruised through its shadow copy.
	return `^(${escapeRegex(shadowPrefix)})?(${alternatives.join("|")})`;
}

export function proposedRules(
	tiers: Tier[],
	shadowPrefix: string,
): IFlattenedRuleSet {
	const upward = tiers.slice(0, -1).map((tier, index) => ({
		name: `no-upward-from-${index}`,
		comment: `"${tier.name}" must not import a tier above it at runtime.`,
		severity: "error" as const,
		from: { path: tierPath(tier, shadowPrefix) },
		to: {
			path: tiers.slice(index + 1).map((t) => tierPath(t, shadowPrefix)),
			dependencyTypesNot: ["type-only" as const],
		},
	}));
	return {
		forbidden: [
			{
				name: "no-circular-runtime",
				comment: "No file-level cycle made only of runtime imports.",
				severity: "error",
				from: {},
				to: {
					circular: true,
					viaOnly: { dependencyTypesNot: ["type-only"] },
				},
			},
			...upward,
		],
	};
}

/// A regular expression source matching the files under `folders` of `src/`.
function srcPath(folders: string[], shadowPrefix: string): string {
	return `^(${escapeRegex(shadowPrefix)})?src/(${folders.join("|")})/`;
}

export function enforcedRules(shadowPrefix: string): IFlattenedRuleSet {
	const runtime = { dependencyTypesNot: ["type-only" as const] };
	return {
		forbidden: [
			{
				name: "utils-stay-generic",
				comment:
					"`src/utils` imports only `core`, `i18n` and `typing` at runtime (and `codehood:build`).",
				severity: "error",
				from: { path: srcPath(["utils"], shadowPrefix) },
				to: {
					path: `^(${escapeRegex(shadowPrefix)})?src/`,
					pathNot: [
						srcPath(["utils", "core", "i18n", "typing"], shadowPrefix),
						// The Node stand-in for the virtual `codehood:build`.
						"^src/config/build-node\\.ts$",
					],
					...runtime,
				},
			},
			{
				name: "services-no-db",
				comment: "`src/services` never reaches the database at runtime.",
				severity: "error",
				from: { path: srcPath(["services"], shadowPrefix) },
				to: { path: srcPath(["db"], shadowPrefix), ...runtime },
			},
			{
				name: "ui-no-db",
				comment:
					"`src/ui` reaches the database only through `src/loaders`, never directly at runtime.",
				severity: "error",
				from: { path: srcPath(["ui"], shadowPrefix) },
				to: { path: srcPath(["db"], shadowPrefix), ...runtime },
			},
			{
				name: "core-no-services",
				comment: "`src/core` does not import `src/services`.",
				severity: "error",
				from: { path: srcPath(["core"], shadowPrefix) },
				to: { path: srcPath(["services"], shadowPrefix) },
			},
			{
				name: "mdq-no-components-or-services",
				comment:
					"`src/mdq` does not import `src/components` or `src/services`.",
				severity: "error",
				from: { path: srcPath(["mdq"], shadowPrefix) },
				to: { path: srcPath(["components", "services"], shadowPrefix) },
			},
		],
	};
}
