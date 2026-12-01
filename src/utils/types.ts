/** Type-level utilities with no runtime counterpart. */

/**
 * `true` when `A` and `B` are mutually assignable, and `never` otherwise.
 *
 * Used as `true satisfies AssertEqual<X, Y>` to pin a schema's inferred type
 * to a hand-written one, so the two fail to compile when they drift apart.
 */
export type AssertEqual<A, B> = [A] extends [B]
	? [B] extends [A]
		? true
		: never
	: never;

/// The keys of `T` whose property is optional.
type OptionalKeys<T> = {
	[K in keyof T]-?: Record<never, never> extends Pick<T, K> ? K : never;
}[keyof T];

/**
 * `T` with `undefined` allowed in each optional field, at any depth: how zod
 * infers `.optional()`, against a type written by hand as `field?: T`.
 */
export type ZodSpelling<T> = T extends readonly unknown[]
	? { [K in keyof T]: ZodSpelling<T[K]> }
	: T extends Date | ((...args: never[]) => unknown)
		? T
		: T extends object
			? {
					[K in keyof T]: K extends OptionalKeys<T>
						? ZodSpelling<T[K]> | undefined
						: ZodSpelling<T[K]>;
				}
			: T;
