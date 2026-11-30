/**
 * Checks the `Json` columns of the database against the shapes the code
 * stores in them (`JSON_COLUMNS`), for `manage check-json` and the deploy
 * rehearsal: a migration that changes a stored format without converting the
 * rows passes the SQL migrations and breaks only when a page reads them.
 */
import { ensurePerm } from "@/auth/permissions";
import type { ServiceOptsWithoutTx } from "@/db/base-service";
import { defineService, op } from "@/db/define-service";
import type { PrismaTx } from "../client";
import {
	JSON_COLUMNS,
	type JsonColumn,
	jsonColumnIssue,
} from "../json-columns";

/// Rows read per query; only the id and the column are selected.
export const JSON_CHECK_BATCH_SIZE = 500;

/// Failing rows listed per column; the rest are only counted.
export const JSON_CHECK_LIST_LIMIT = 50;

/** One row whose column does not fit its schema. */
export interface JsonCheckFailure {
	column: JsonColumn;
	id: number;
	/// The first Zod issue, as `path: message`.
	issue: string;
}

/** What {@link JsonColumnService.check} found, column by column. */
export interface JsonCheckReport {
	columns: { column: JsonColumn; rows: number; failed: number }[];
	/// At most `listLimit` per column, in id order.
	failures: JsonCheckFailure[];
}

/// The part of a Prisma model delegate the check uses.
interface JsonDelegate {
	findMany(args: {
		select: Record<string, true>;
		where: { id: { gt: number } };
		orderBy: { id: "asc" };
		take: number;
	}): Promise<Record<string, unknown>[]>;
}

export const makeJsonColumnService = defineService()(() => {
	/**
	 * Validates every row of every column of `JSON_COLUMNS`, reading them in
	 * batches by id so a big table never loads at once. Reads only, outside a
	 * transaction.
	 *
	 * @throws NotAllowed when the actor lacks `system.manage`.
	 */
	const check = op({
		transaction: false,
		run: async (
			tx: PrismaTx,
			options: { batchSize?: number; listLimit?: number },
			opts: ServiceOptsWithoutTx,
		): Promise<JsonCheckReport> => {
			ensurePerm(opts.actor, "system.manage");
			const take = options.batchSize ?? JSON_CHECK_BATCH_SIZE;
			const limit = options.listLimit ?? JSON_CHECK_LIST_LIMIT;
			const report: JsonCheckReport = { columns: [], failures: [] };
			for (const column of Object.keys(JSON_COLUMNS) as JsonColumn[]) {
				const [model, field] = column.split(".") as [string, string];
				const delegate = delegateOf(tx, model);
				const counts = { column, rows: 0, failed: 0 };
				let after = 0;
				for (;;) {
					const rows = await delegate.findMany({
						select: { id: true, [field]: true },
						where: { id: { gt: after } },
						orderBy: { id: "asc" },
						take,
					});
					for (const row of rows) {
						const id = row.id as number;
						counts.rows++;
						const issue = jsonColumnIssue(column, row[field]);
						if (issue === null) continue;
						counts.failed++;
						if (counts.failed <= limit) {
							report.failures.push({ column, id, issue });
						}
					}
					if (rows.length < take) break;
					after = rows[rows.length - 1]?.id as number;
				}
				report.columns.push(counts);
			}
			return report;
		},
	});

	return { check };
});

/** The service, as built by {@link makeJsonColumnService}. */
export type JsonColumnService = ReturnType<typeof makeJsonColumnService>;

//
// Auxiliary functions
//

/// The Prisma delegate of `model` (`QuestionData` is `tx.questionData`).
///
/// @throws {Error} If the client has no delegate by that name.
function delegateOf(tx: PrismaTx, model: string): JsonDelegate {
	const key = `${model[0]?.toLowerCase()}${model.slice(1)}`;
	const delegate: unknown = Reflect.get(tx, key);
	if (!isJsonDelegate(delegate)) throw new Error(`No Prisma model ${model}`);
	return delegate;
}

/// Whether `value` has a `findMany`. Every Prisma delegate has one, taking
/// the arguments `JsonDelegate` names; this checks only that it exists.
function isJsonDelegate(value: unknown): value is JsonDelegate {
	return (
		typeof value === "object" &&
		value !== null &&
		"findMany" in value &&
		typeof value.findMany === "function"
	);
}
