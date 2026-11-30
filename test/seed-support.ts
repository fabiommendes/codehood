import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/db/client";
import { TEST_DB_PATH, TEST_SEEDED_DB_PATH } from "./env";

/// The instructors the dev seed creates; their courses are the ones it fills.
export const SEEDED_INSTRUCTORS = ["ada", "alan", "instructor"];

/// Selects the courses of the seeded instructors in a `Course` filter.
export const seededCourses = { instructorId: { in: SEEDED_INSTRUCTORS } };

/// A private copy of the seeded database, opened for reading.
export interface SeededDatabase {
	/// A client on the copy.
	prisma: PrismaClient;
	/// Where the copy lives, for a child process that opens it itself.
	file: string;
	/// Disconnects and deletes the copy.
	close(): Promise<void>;
}

/**
 * Opens a private copy of the seeded database `test/run.ts` prepares.
 *
 * The worker's own database is shared with the spec files that run before and
 * after, and some of them empty it, so the seed is read from a copy no worker
 * writes to.
 */
export function openSeededDatabase(): SeededDatabase {
	const scratch = mkdtempSync(path.join(tmpdir(), "codehood-seed-"));
	const file = path.join(scratch, "seeded.db");
	copyFileSync(TEST_SEEDED_DB_PATH, file);
	const prisma = new PrismaClient({
		adapter: new PrismaBetterSqlite3({ url: `file:${file}` }),
	});
	return {
		prisma,
		file,
		async close() {
			await prisma.$disconnect();
			rmSync(scratch, { recursive: true, force: true });
		},
	};
}

/**
 * Puts the seed back in the worker's own database, the one its server reads.
 *
 * For an `e2e` spec whose pages show seeded rows. The spec files that ran
 * before it in the same worker may have emptied the database
 * (`resetDatabase`) or changed the seeded rows, so every table is emptied and
 * refilled from the seeded database `test/run.ts` prepares, in one
 * transaction the server sees committed as a whole. The rows keep their ids,
 * so URLs built from the seed resolve.
 */
export function restoreSeededDatabase(): void {
	const database = new DatabaseSync(TEST_DB_PATH);
	try {
		// The server may be writing; wait for it rather than fail.
		database.exec("PRAGMA busy_timeout = 10000");
		database.exec("PRAGMA foreign_keys = OFF");
		database.prepare("ATTACH DATABASE ? AS seed").run(TEST_SEEDED_DB_PATH);
		const tables = database
			.prepare(
				`SELECT name FROM seed.sqlite_master
				 WHERE type = 'table'
				   AND name NOT LIKE 'sqlite_%'
				   AND name NOT LIKE '_prisma%'`,
			)
			.all() as { name: string }[];
		database.exec("BEGIN IMMEDIATE");
		try {
			for (const { name } of tables) {
				database.exec(`DELETE FROM main."${name}"`);
				database.exec(
					`INSERT INTO main."${name}" SELECT * FROM seed."${name}"`,
				);
			}
			database.exec("COMMIT");
		} catch (error) {
			database.exec("ROLLBACK");
			throw error;
		}
	} finally {
		database.close();
	}
}
