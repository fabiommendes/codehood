import type { ZodSpelling } from "@/utils/types";
import type { PublicQuestion } from "./index";

/**
 * A public form parsed by the schemas of `./public-schema`, as mdq types it.
 *
 * mdq writes these types by hand and is built without
 * `exactOptionalPropertyTypes`, so its `field?: T` is what zod infers as
 * `field?: T | undefined`. The form comes from JSON, which has no `undefined`,
 * and mdq leaves a field out rather than setting it to `undefined`: only the
 * spelling differs, which the cast bridges.
 */
export function asPublicQuestion<Q extends ZodSpelling<PublicQuestion>>(
	question: Q,
): Extract<PublicQuestion, { type: Q["type"] }> {
	return question as unknown as Extract<PublicQuestion, { type: Q["type"] }>;
}
