/**
 * The one place a wall clock (a date plus minutes-since-midnight, as a course
 * author writes it) turns into an instant, and the one place an instant turns
 * back into a wall clock for display.
 *
 * No Prisma import — only a type-only one, erased at compile time — so this
 * module unit-tests without a database. Built on `Intl.DateTimeFormat` with an
 * explicit `timeZone`, so no dependency is added.
 *
 * The rule this file exists to enforce: nothing else in the codebase calls
 * `toLocaleDateString`/`toLocaleTimeString` without an explicit `timeZone`.
 * `toInstant` is for writers; `formatDateTime`/`formatTime`/`localDateOf`/
 * `weekdayOf` are for readers. Never mix the two.
 */
import { timeZone } from "codehood:build";
import type { ClockTime, Duration } from "@/core/schemas/base";
import type { Weekday } from "@/db/";
import { locale } from "@/i18n";
import type { IsoDate } from "@/typing/iso-date";

// This module is reachable from hydrated islands (e.g. `ExamsTable`), so it
// runs in the browser too: `codehood:build` holds the zone the build saw
// (`instance.timeZone`), which is the same on both sides.
/** The server's configured time zone; instants are stored in UTC and every one is rendered here. */
export const SERVER_TZ: string = timeZone;

const WEEKDAY_ORDER: readonly Weekday[] = [
	"SUNDAY",
	"MONDAY",
	"TUESDAY",
	"WEDNESDAY",
	"THURSDAY",
	"FRIDAY",
	"SATURDAY",
];

/// The weekday of a `getUTCDay()` index (0 is Sunday).
function weekdayAtUtcDay(index: number): Weekday {
	const day = WEEKDAY_ORDER[index];
	if (day === undefined) {
		throw new RangeError(`Not a getUTCDay() index: ${index}`);
	}
	return day;
}

/** `{ year, month, day, hour, minute, second }` of `instant`, read in `timeZone`. */
function partsOf(
	instant: Date,
	timeZone: string,
): {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
} {
	const dtf = new Intl.DateTimeFormat("en-US", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	});
	const map: Record<string, string> = {};
	for (const part of dtf.formatToParts(instant)) {
		map[part.type] = part.value;
	}
	return {
		year: Number(map.year),
		month: Number(map.month),
		day: Number(map.day),
		// h23 still prints "24" for midnight in some environments; normalize it.
		hour: Number(map.hour) % 24,
		minute: Number(map.minute),
		second: Number(map.second),
	};
}

/** The UTC-instant equivalent of `instant`'s wall clock read in `timeZone`. */
function offsetMs(instant: Date, timeZone: string): number {
	const p = partsOf(instant, timeZone);
	const asUtc = Date.UTC(
		p.year,
		p.month - 1,
		p.day,
		p.hour,
		p.minute,
		p.second,
	);
	return asUtc - instant.getTime();
}

/**
 * Resolves an authored wall clock — a date and minutes-since-midnight, both
 * in `zone` (default `SERVER_TZ`) — to an instant. Used by writers (`manage
 * import-calendar`, `TimeSlotService`/`EventService`'s defaulting from the
 * slot), never by readers. `zone` is a parameter (rather than always reading
 * `SERVER_TZ`) purely so this module unit-tests DST behavior in a fixed zone
 * without depending on the process's own `TZ`.
 */
export function toInstant(
	date: string /* YYYY-MM-DD */,
	minutes: number,
	zone: string = SERVER_TZ,
): Date {
	const [year, month, day] = date.split("-").map(Number) as [
		number,
		number,
		number,
	];
	const hour = Math.floor(minutes / 60);
	const minute = minutes % 60;

	// Two-pass zone resolution: guess the offset at the naive UTC reading of the
	// wall clock, correct for it, then re-check the offset at the corrected
	// instant in case the guess crossed a DST boundary.
	const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
	const guess = new Date(naiveUtcMs);
	const firstOffset = offsetMs(guess, zone);
	const corrected = new Date(naiveUtcMs - firstOffset);
	const secondOffset = offsetMs(corrected, zone);
	if (secondOffset === firstOffset) return corrected;
	return new Date(naiveUtcMs - secondOffset);
}

/**
 * Reads a `datetime-local` value ("2026-10-23T14:00", seconds optional) as a wall clock in `SERVER_TZ`.
 *
 * @example
 * parseLocalDateTime("2026-10-23T14:00"); // 14:00 on that day in SERVER_TZ
 */
export function parseLocalDateTime(value: string): Date {
	const [date = "", time = "0:0"] = value.split("T");
	const [hour = 0, minute = 0] = time.split(":").map(Number);
	return toInstant(date, hour * 60 + minute);
}

/** Writes `instant` as the `datetime-local` value ("2026-10-23T14:00") of its wall clock in `SERVER_TZ`. */
export function toLocalDateTimeInput(instant: Date): string {
	const p = partsOf(instant, SERVER_TZ);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** Renders `instant` in `SERVER_TZ` on a zero-padded 24-hour clock, e.g. "Mon, Sep 28, 22:03". */
export function formatDateTime(
	instant: Date,
	opts?: Intl.DateTimeFormatOptions,
): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone: SERVER_TZ,
		weekday: "short",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		...opts,
	}).format(instant);
}

/**
 * Renders a calendar date in the locale's order, e.g. "Aug 3, 2026". A date has no time zone, so none shifts it.
 *
 * @example
 * formatIsoDate("2026-08-03", { year: undefined }); // "Aug 3"
 */
export function formatIsoDate(
	date: string,
	opts?: Intl.DateTimeFormatOptions,
): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone: "UTC",
		year: "numeric",
		month: "short",
		day: "numeric",
		...opts,
	}).format(new Date(`${date}T00:00:00Z`));
}

/** Renders the day of `instant` in `SERVER_TZ` as a numeric day and month in the locale's order, e.g. "28/09". */
export function formatDayMonth(instant: Date): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone: SERVER_TZ,
		day: "2-digit",
		month: "2-digit",
	}).format(instant);
}

/**
 * Renders the span from `start` to `end` like {@link formatDateTime}, writing the shared day only once.
 *
 * @example
 * formatDateTimeRange(start, end); // "Mon, Sep 28, 14:00 – 15:30"
 */
export function formatDateTimeRange(
	start: Date,
	end: Date,
	opts?: Intl.DateTimeFormatOptions,
): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone: SERVER_TZ,
		weekday: "short",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		...opts,
	}).formatRange(start, end);
}

/**
 * Format minutes from midnight to human readable hour.
 *
 * Example: `formatTime(870) -> "14:30"`.
 */
export function formatTime(minutes: number): string {
	const hour = Math.floor(minutes / 60);
	const minute = minutes % 60;
	return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/**
 * Minutes-since-midnight as a wall clock — the inverse of {@link toMinutes}.
 */
export function toClockTime(minutes: number): ClockTime {
	return {
		hour: Math.floor(minutes / 60),
		minute: minutes % 60,
	};
}

/**
 * A wall clock as minutes-since-midnight — the inverse of {@link toClockTime}.
 */
export function toMinutes(time: ClockTime): number {
	return time.hour * 60 + time.minute;
}

/** `minutes` as a {@link Duration}, carrying whole hours out of the minutes. */
export function toDuration(minutes: number): Duration {
	return {
		hours: Math.floor(minutes / 60),
		minutes: minutes % 60,
	};
}

/** A {@link Duration} as a plain count of minutes, treating an absent field as zero. */
export function durationToMinutes(length: Duration): number {
	return (length.hours ?? 0) * 60 + (length.minutes ?? 0);
}

/** time as "HH:MM".
 * Delegates to {@link formatTime}.
 */
export function formatClock(time: ClockTime): string {
	return formatTime(toMinutes(time));
}

/** `instant`'s local calendar day in `zone` (default `SERVER_TZ`), as `YYYY-MM-DD` — for grouping a month grid. */
export function localDateOf(instant: Date, zone: string = SERVER_TZ): IsoDate {
	const p = partsOf(instant, zone);
	return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}` as IsoDate;
}

/** Today's calendar date in `zone` (default `SERVER_TZ`), read at `now`. */
export function todayIn(
	zone: string = SERVER_TZ,
	now: Date = new Date(),
): IsoDate {
	return localDateOf(now, zone);
}

/** The calendar date `days` days after `date` (before it, when negative). */
export function addDays(date: string, days: number): IsoDate {
	const [year, month, day] = date.split("-").map(Number) as [
		number,
		number,
		number,
	];
	return new Date(Date.UTC(year, month - 1, day + days))
		.toISOString()
		.slice(0, 10) as IsoDate;
}

/** The instant `date` starts in `zone` (default `SERVER_TZ`). */
export function startOfDate(date: IsoDate, zone: string = SERVER_TZ): Date {
	return toInstant(date, 0, zone);
}

/** The instant after the last moment of `date` in `zone`, i.e. the start of the next day. */
export function endOfDate(date: IsoDate, zone: string = SERVER_TZ): Date {
	return toInstant(addDays(date, 1), 0, zone);
}

/** Whether `date` falls between `start` and `end`, both inclusive. */
export function isDateWithin(
	date: string,
	start: string,
	end: string,
): boolean {
	return start <= date && date <= end;
}

/** The instant `instant`'s local day starts in `SERVER_TZ`. */
export function startOfLocalDay(instant: Date): Date {
	return toInstant(localDateOf(instant), 0);
}

/**
 * instant's local weekday in zone
 *
 * Defaults to `SERVER_TZ` — for the slot-agreement check.
 */
export function weekdayOf(instant: Date, zone: string = SERVER_TZ): Weekday {
	const p = partsOf(instant, zone);
	const index = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
	return weekdayAtUtcDay(index);
}

/**
 * startAt plus durationMin.
 *
 * An event crossing midnight ends on the next local day.
 */
export function endOf(startAt: Date, durationMin: number): Date {
	return new Date(startAt.getTime() + durationMin * 60_000);
}

/**
 * Convert Weekday to ISO weekday number.
 *
 * Monday = 1, Sunday = 7.
 */
export function isoWeekDay(weekday: Weekday): number {
	// We use a switch statement to avoid relying on the order of WEEKDAY enum or any array lookups.
	switch (weekday) {
		case "MONDAY":
			return 1;
		case "TUESDAY":
			return 2;
		case "WEDNESDAY":
			return 3;
		case "THURSDAY":
			return 4;
		case "FRIDAY":
			return 5;
		case "SATURDAY":
			return 6;
		case "SUNDAY":
			return 7;
		default:
			throw new Error(`Invalid weekday: ${weekday}`);
	}
}

/**
 * The Monday of week 0 of a course, as `YYYY-MM-DD`.
 *
 * Weeks are ISO weeks: week 0 runs from the Monday to the Sunday of the week
 * `startDate` falls in.
 */
export function courseWeekZero(startDate: string): IsoDate {
	const [year, month, day] = startDate.split("-").map(Number) as [
		number,
		number,
		number,
	];
	const index = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
	return addDays(startDate, 1 - isoWeekDay(weekdayAtUtcDay(index)));
}

/**
 * The instant a weekly slot meets in the given week of a course.
 *
 * Week 0 is the ISO week the course starts in (see {@link courseWeekZero}).
 * `startMin` is a wall clock in `zone`, so the meeting keeps its clock time
 * whatever the process's own time zone, and across DST changes.
 *
 * @param zone The time zone the slot's clock time is read in, defaulting to
 *   `SERVER_TZ`.
 */
export function slotInstant(
	courseStart: string,
	weekday: Weekday,
	week: number,
	startMin: number,
	zone: string = SERVER_TZ,
): Date {
	const day = addDays(
		courseWeekZero(courseStart),
		isoWeekDay(weekday) - 1 + week * 7,
	);
	return toInstant(day, startMin, zone);
}
