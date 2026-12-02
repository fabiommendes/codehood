import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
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
export async function restoreSeededDatabase(): Promise<void> {
	// A client of its own: the ATTACH stays off the connection the spec uses,
	// and closing it drops the attachment.
	const client = new PrismaClient({
		// The server may be writing; wait for it rather than fail.
		adapter: new PrismaBetterSqlite3({
			url: `file:${TEST_DB_PATH}`,
			timeout: 10_000,
		}),
	});
	try {
		// Off, a DELETE fires no cascade into a table already refilled.
		await client.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
		await client.$executeRawUnsafe(
			"ATTACH DATABASE ? AS seed",
			TEST_SEEDED_DB_PATH,
		);
		const tables = await client.$queryRawUnsafe<{ name: string }[]>(
			`SELECT name FROM main.sqlite_master
			 WHERE type = 'table'
			   AND name NOT LIKE 'sqlite_%'
			   AND name NOT LIKE '_prisma%'`,
		);
		await client.$transaction(
			async (tx) => {
				for (const { name } of tables) {
					await tx.$executeRawUnsafe(`DELETE FROM main."${name}"`);
					await tx.$executeRawUnsafe(
						`INSERT INTO main."${name}" SELECT * FROM seed."${name}"`,
					);
				}
			},
			{ timeout: 60_000 },
		);
	} finally {
		await client.$disconnect();
	}
}
