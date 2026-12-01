/// A clock the test moves by hand. The services read the time with
/// `new Date()` and `Date.now()`, so the clock replaces the global `Date`.

const RealDate = Date;

/// One day, in milliseconds.
export const DAY = 24 * 60 * 60 * 1000;

export interface TestClock {
	/** Moves the time forward by `ms`. */
	advance(ms: number): void;
	/** Puts the real `Date` back. */
	restore(): void;
}

/**
 * Replaces the global `Date` with one that runs `advance`d milliseconds ahead
 * of the real clock, until `restore`.
 *
 * Real time keeps flowing under the offset, so two rows written one after the
 * other still get increasing times.
 */
export function installClock(): TestClock {
	let offset = 0;
	class ClockDate extends RealDate {
		constructor(...args: unknown[]) {
			if (args.length === 0) super(RealDate.now() + offset);
			else super(...(args as [number]));
		}

		static override now(): number {
			return RealDate.now() + offset;
		}
	}
	globalThis.Date = ClockDate as DateConstructor;
	return {
		advance(ms) {
			offset += ms;
		},
		restore() {
			globalThis.Date = RealDate;
		},
	};
}
