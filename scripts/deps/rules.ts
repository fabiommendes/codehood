/**
 * The dependency-cruiser rules proposed in the report, built from the tiers
 * declared in `config.ts`. They are not part of `pnpm run lint`: the pipeline
 * only evaluates them to say how many violations exist today.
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
