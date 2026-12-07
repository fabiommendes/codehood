import { expect, test } from "@playwright/test";
import {
	countActiveSanctions,
	filterAdjustments,
	isSanction,
	parseAdjustmentFilters,
} from "@/loaders/course-adjustments";

type Entry = Parameters<typeof filterAdjustments>[0][number];

let serial = 0;
/// An adjustment of `author` made at minute `minute` of the hour, active unless `revoked`.
function entry(
	author: string,
	op: Entry["op"],
	value: string,
	minute: number,
	revoked = false,
): Entry {
	serial += 1;
	return {
		id: serial,
		author,
		op,
		value,
		createdAt: new Date(Date.UTC(2026, 0, 1, 10, minute)),
		revokedAt: revoked ? new Date(Date.UTC(2026, 0, 2)) : null,
	};
}

const penaltyAna = entry("ana", "FACTOR", "0.5", 1);
const zeroBia = entry("bia", "FACTOR", "0", 2);
const bonusAna = entry("ana", "OFFSET", "0.1", 3);
const revokedAna = entry("ana", "FACTOR", "0.8", 4, true);
const setBia = entry("bia", "SET", "0.3", 5);
const bigFactor = entry("bia", "FACTOR", "1.1", 6);
const all = [penaltyAna, zeroBia, bonusAna, revokedAna, setBia, bigFactor];

const defaults = {
	kind: "sanctions",
	status: "active",
	student: null,
} as const;

test("a sanction is a factor below one, whatever the author", () => {
	expect(isSanction(penaltyAna)).toBe(true);
	expect(isSanction(zeroBia)).toBe(true);
	expect(isSanction(bonusAna)).toBe(false);
	expect(isSanction(setBia)).toBe(false);
	expect(isSanction(bigFactor)).toBe(false);
	expect(isSanction(entry("x", "FACTOR", "1", 0))).toBe(false);
});

test("the default view is the active sanctions, newest first", () => {
	expect(filterAdjustments(all, defaults)).toEqual([zeroBia, penaltyAna]);
});

test("kind=all brings bonuses and replacements back", () => {
	expect(filterAdjustments(all, { ...defaults, kind: "all" })).toEqual([
		bigFactor,
		setBia,
		bonusAna,
		zeroBia,
		penaltyAna,
	]);
});

test("status=revoked and status=all pick the revoked ones", () => {
	expect(filterAdjustments(all, { ...defaults, status: "revoked" })).toEqual([
		revokedAna,
	]);
	expect(filterAdjustments(all, { ...defaults, status: "all" })).toEqual([
		revokedAna,
		zeroBia,
		penaltyAna,
	]);
});

test("student narrows to one author, and an unknown one gives nothing", () => {
	expect(
		filterAdjustments(all, { kind: "all", status: "all", student: "ana" }),
	).toEqual([revokedAna, bonusAna, penaltyAna]);
	expect(filterAdjustments(all, { ...defaults, student: "nobody" })).toEqual(
		[],
	);
});

test("the three filters combine and the input order does not matter", () => {
	const filters = { kind: "all", status: "active", student: "bia" } as const;
	expect(filterAdjustments([...all].reverse(), filters)).toEqual([
		bigFactor,
		setBia,
		zeroBia,
	]);
});

test("equal times fall back to the newest id first", () => {
	const a = entry("ana", "FACTOR", "0.5", 9);
	const b = entry("ana", "FACTOR", "0.5", 9);
	expect(filterAdjustments([a, b], defaults)).toEqual([b, a]);
});

test("sanctions are counted per student, active ones only", () => {
	expect(countActiveSanctions(all)).toEqual({ ana: 1, bia: 1 });
	expect(countActiveSanctions([bonusAna, revokedAna])).toEqual({});
});

test("the query string falls back to the defaults", () => {
	expect(parseAdjustmentFilters(new URLSearchParams())).toEqual(defaults);
	expect(
		parseAdjustmentFilters(
			new URLSearchParams("kind=all&status=revoked&student=ana"),
		),
	).toEqual({ kind: "all", status: "revoked", student: "ana" });
	expect(
		parseAdjustmentFilters(new URLSearchParams("kind=bogus&status=x&student=")),
	).toEqual(defaults);
});
