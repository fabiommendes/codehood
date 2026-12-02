import {
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/db/client";
import {
	TEST_DB_PATH,
	TEST_REPOSITORY_ROOT,
	TEST_RESOURCE_ROOT,
	TEST_SEEDED_DB_PATH,
	TEST_SEEDED_REPOSITORY_ROOT,
	TEST_SEEDED_RESOURCE_ROOT,
} from "./env";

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
 * Puts the seed back in the worker's database and file directories.
 *
 * Every table is emptied and refilled from the seeded database `test/run.ts`
 * prepares, in one transaction a running server sees committed as a whole.
 * The rows keep their ids, so URLs built from the seed resolve, and the blobs
 * and team repositories the seed wrote are copied back beside them.
 * Specs ask for it through `test.use({ seeded: true })` (`test/fixtures.ts`).
 */
export async function restoreSeededDatabase(): Promise<void> {
	await replaceRows(true);
	resetDirectory(TEST_RESOURCE_ROOT, TEST_SEEDED_RESOURCE_ROOT);
	resetDirectory(TEST_REPOSITORY_ROOT, TEST_SEEDED_REPOSITORY_ROOT);
}

/**
 * Leaves the worker's database and file directories as every worker starts: no rows, no files.
 *
 * New rows reuse the ids of deleted ones, so a team repository left on disk
 * would collide with the next team that gets its id.
 */
export async function emptyWorkerData(): Promise<void> {
	await replaceRows(false);
	resetDirectory(TEST_RESOURCE_ROOT);
	resetDirectory(TEST_REPOSITORY_ROOT);
}

// Private utilities -----------------------------------------------------------

/// Empties every table of the worker's database, then refills it from the seed when `fromSeed`.
async function replaceRows(fromSeed: boolean): Promise<void> {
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
					if (fromSeed) {
						await tx.$executeRawUnsafe(
							`INSERT INTO main."${name}" SELECT * FROM seed."${name}"`,
						);
					}
				}
			},
			{ timeout: 60_000 },
		);
	} finally {
		await client.$disconnect();
	}
}

/// Empties `directory`, then fills it with a copy of `source` when given.
function resetDirectory(directory: string, source?: string): void {
	rmSync(directory, { recursive: true, force: true });
	if (source && existsSync(source)) {
		cpSync(source, directory, { recursive: true });
	}
	mkdirSync(directory, { recursive: true });
}
