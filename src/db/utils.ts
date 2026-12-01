import { PrismaClientKnownRequestError } from "@prisma/client/runtime/client";
import { DEVELOPMENT } from "@/config/instance";
import {
	type ActionCode,
	InvalidData,
	type InvalidDataErrors,
	NotAllowed,
	NotFound,
} from "@/core/error";
import type { InvalidDataCode } from "@/core/error-response";
import type { Duration } from "@/core/schemas/base";
import type { CourseRef } from "@/core/schemas/course";
import { m } from "@/i18n";
import {
	type BaseTiming,
	type ExamSchedule,
	type ExceptionTiming,
	examSchedule,
} from "@/services/exam-state";
import { durationToMinutes, toDuration } from "@/utils/schedule-time";

/**
 * The unique-key `where` for a course given by id or by natural key.
 */
export function courseRefWhere(ref: CourseRef) {
	if (typeof ref === "number") return { id: ref };

	return {
		disciplineSlug_instructorId_editionSlug: {
			disciplineSlug: ref.discipline,
			instructorId: ref.instructor,
			editionSlug: ref.edition,
		},
	};
}

/**
 * A relation filter matching the course given by id or by natural key.
 *
 * Unlike {@link courseRefWhere}, usable inside another model's `where`, e.g.
 * `{ exam: { course: courseRefMatch(ref) } }`.
 */
export function courseRefMatch(ref: CourseRef) {
	if (typeof ref === "number") return { id: ref };

	return {
		disciplineSlug: ref.discipline,
		instructorId: ref.instructor,
		editionSlug: ref.edition,
	};
}

/**
 * Ensure object exists or throw a NotFound error.
 *
 * The optional arguments are passed to the {@link NotFound} constructor.
 */
export function valueOrNotFound<T>(
	resource: string,
	value: T | null | undefined,
	args?: { id?: number | string; context?: string; message?: string },
): T {
	if (value === null || value === undefined) throw new NotFound(resource, args);
	return value;
}

/**
 * Return a value that follows predicate or throw a NotAllowed error.
 */
export function valueOrNotAllowed<T>(
	action: ActionCode,
	value: T,
	args?:
		| {
				target?: JSON;
				message?: string;
				status?: 403 | 401 | 409;
				pred?: (value: T) => boolean;
		  }
		| ((value: T) => boolean),
): T {
	if (typeof args === "function") args = { pred: args };
	ensureAllowed({ value, action, ...args });
	return value;
}

/**
 * Ensure value follows predicate or throw a NotAllowed error.
 *
 * Do not return the validated value.
 */
export function ensureAllowed<T>(args: {
	action: ActionCode;
	value: T;
	target?: JSON;
	message?: string;
	status?: 403 | 401 | 409;
	pred?: (value: T) => boolean;
}): void {
	const pred =
		args?.pred ??
		((v: T) => v !== null && v !== undefined && v !== 0 && v !== "");

	if (args.value === null || args.value === undefined || !pred(args.value))
		throw new NotAllowed(args.action, {
			...(args.status !== undefined && { status: args.status }),
			...(args.message !== undefined && { message: args.message }),
			...(args.target !== undefined && { target: args.target }),
		});
}

/// Type in errors for prisma SQLite driver adapter
type WithCause = {
	cause?: {
		originalCode: string;
		originalMesage: string;
		kind: string;
		constraint: { fields?: string[]; foreignKey?: object };
	};
};

/**
 * Called when an operation would fail if the resource already exists in
 * the database.
 *
 * Simple wrap the prisma call with this function so it redirect to the correct
 * exception, if necessary.
 *
 * @example
 * ```ts
 * const result = await invalidIfExists(client.course.create, {
 *   data: {
 *     slug: "example",
 *     name: "Example Course",
 *     startDate: "2026-08-03",
 *     endDate: "2026-12-11",
 *   },
 * });
 */
export async function invalidIfExists<P extends unknown[], R>(
	fn: (...args: P) => Promise<R>,
	...args: P
) {
	try {
		return await fn(...args);
	} catch (error) {
		if (error instanceof PrismaClientKnownRequestError) {
			throw convertPrismaError(error);
		}
		throw error;
	}
}

function convertPrismaError(error: PrismaClientKnownRequestError): InvalidData {
	const modelName = error.meta?.modelName ?? "DbEntity";

	// For SQLITE adapter, we can inspect the cause field of the driverAdapterError
	// This tells the field that failed a unique constraint. We try
	// to infer the field this way
	const cause = (error.meta?.driverAdapterError as WithCause)?.cause;
	const errors: InvalidDataErrors = {};
	let message = m.errors_db_generic();

	switch (error.code) {
		// Trying to create a resource in a PK that already exists
		case "P2002": {
			const fields = cause?.constraint?.fields ?? ["pk"];
			const displayFields = fields.map(removeIdSuffix).join(", ");
			const error = {
				code: "not-unique" satisfies InvalidDataCode,
				message: m.errors_db_pk_exists({
					model: modelName,
					fields: displayFields,
				}),
			} as const;
			message = m.errors_db_already_exists({ model: modelName });

			errors.pk = [error];

			const [only] = fields;
			if (fields.length === 1 && only !== undefined) errors[only] = [error];

			break;
		}

		// Foreign Key violation
		case "P2003": {
			// TODO: inspect prisma's foreign key relations for the model and report?
			message = m.errors_db_parent_missing({ model: modelName });
			break;
		}

		default: {
			message = m.errors_db_unknown({ code: error.code });
		}
	}

	if (DEVELOPMENT) {
		errors.debug = [
			{
				code: "debug",
				message: {
					model: modelName,
					code: error.code,
					message: error.message.trim(),
					...cause,
				} as unknown as string, // we cheat into thinking it is a string. Only works for debuging purposes
			},
		];
	}

	return new InvalidData(errors, { message });
}

/**
 * Utility that removes Slug and Id from the string suffix
 */
function removeIdSuffix(src: string) {
	return src.endsWith("Id")
		? src.slice(0, src.length - 2)
		: src.endsWith("Slug")
			? src.slice(0, src.length - 4)
			: src;
}

/** A {@link Duration} as the milliseconds the database stores, passing `null` and `undefined` through. */
export function toMs<T extends null | undefined>(
	length: Duration | T,
): number | T {
	if (length === null || length === undefined) return length;
	return durationToMinutes(length) * 60_000;
}

/** Stored milliseconds as a {@link Duration}, a missing or zero length read as `null`. */
export function fromMs(ms: number | null): Duration | null {
	if (!ms) return null;
	return toDuration(Math.round(ms / 60_000));
}

/**
 * The timing of stored exam exceptions, flagging those of students who are not actively enrolled.
 *
 * @params rows Exception rows with the columns timing needs.
 * @params activeUsernames The usernames holding an `ACTIVE` enrollment in the exam's course.
 */
export function exceptionTimings(
	rows: readonly ExceptionRow[],
	activeUsernames: readonly string[],
): ExceptionTiming[] {
	return rows.map((row) => timingOfRow(row, activeUsernames));
}

/**
 * The schedule of `exam` under its stored exceptions, flagging those of students who are not actively enrolled.
 *
 * @params rows Every exception row of the exam.
 * @params activeUsernames The usernames holding an `ACTIVE` enrollment in the exam's course.
 */
export function exceptionSchedule<T extends BaseTiming>(
	exam: T,
	rows: readonly ExceptionRow[],
	activeUsernames: readonly string[],
): ExamSchedule<T> {
	return examSchedule(
		exam,
		new Map(
			rows.map((row) => [row.username, timingOfRow(row, activeUsernames)]),
		),
	);
}

/// The columns of an exception row that timing needs.
interface ExceptionRow {
	username: string;
	extraTimeMs: number;
	scheduledAt: Date | null;
}

/// The timing one exception row gives, flagged `dropped` when its student is not in `activeUsernames`.
function timingOfRow(
	row: ExceptionRow,
	activeUsernames: readonly string[],
): ExceptionTiming {
	return {
		extraTime: fromMs(row.extraTimeMs),
		scheduledAt: row.scheduledAt,
		dropped: !activeUsernames.includes(row.username),
	};
}
