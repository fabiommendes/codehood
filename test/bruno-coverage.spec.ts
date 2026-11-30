import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { isScalar, parseDocument, visit } from "yaml";
import { buildOpenApiDocument } from "@/api/registry/openapi-document";
import { expect, test } from "./fixtures";

/// The Bruno collection that documents the REST API by example.
const COLLECTION = path.resolve(import.meta.dirname, "bruno");

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

type Operation = {
	method: string;
	path: string;
	pattern: RegExp;
	params: number;
};

/// Every operation of the OpenAPI document, with a pattern that matches its concrete paths.
function operations(): Operation[] {
	const found: Operation[] = [];
	for (const [route, item] of Object.entries(
		buildOpenApiDocument().paths ?? {},
	)) {
		for (const method of METHODS) {
			if (!(item as Record<string, unknown>)[method]) continue;
			const source = route
				.split("/")
				.map((segment) =>
					/^\{.+\}$/.test(segment)
						? "[^/]+"
						: segment.replace(/[.*+?^$()|[\]\\]/g, "\\$&"),
				)
				.join("/");
			found.push({
				method: method.toUpperCase(),
				path: route,
				pattern: new RegExp(`^${source}$`),
				params: (route.match(/\{/g) ?? []).length,
			});
		}
	}
	return found;
}

/// Every `.yml` file of the collection, by its path relative to it.
function collectionFiles(dir = COLLECTION): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) return collectionFiles(full);
		return entry.name.endsWith(".yml") ? [path.relative(COLLECTION, full)] : [];
	});
}

/// The method and path of every request in the collection, read from its parsed `http` block.
function requests(): { file: string; method: string; path: string }[] {
	return collectionFiles().flatMap((file) => {
		const parsed = parseDocument(
			readFileSync(path.join(COLLECTION, file), "utf8"),
		).toJS() as { http?: { method?: unknown; url?: unknown } } | null;
		const method = parsed?.http?.method;
		const url = parsed?.http?.url;
		if (typeof method !== "string" || typeof url !== "string") return [];
		const route = url
			.replace(/^https?:\/\/[^/]+/, "")
			.replace(/\?.*$/, "")
			.replace(/(.)\/$/, "$1");
		return [{ file, method, path: route }];
	});
}

/// The problems of one collection file as YAML: parse errors, and a key that is itself a map, which an unquoted `{{variable}}` value becomes.
function yamlProblems(file: string): string[] {
	const document = parseDocument(
		readFileSync(path.join(COLLECTION, file), "utf8"),
	);
	const problems = document.errors.map((error) => `${file}: ${error.message}`);
	visit(document, {
		Pair(_, pair) {
			if (pair.key !== null && !isScalar(pair.key)) {
				problems.push(
					`${file}: ${String(pair.key)} is a map, not text; quote a value that starts with {{`,
				);
			}
		},
	});
	return problems;
}

test("every file of test/bruno is YAML whose {{variables}} stay text", () => {
	expect(collectionFiles().flatMap(yamlProblems)).toEqual([]);
});

test("every REST operation has at least one request in test/bruno", () => {
	const ops = operations();
	const covered = new Set<Operation>();
	const stray: string[] = [];
	for (const request of requests()) {
		// A literal segment wins over a parameter: `/api/user/me` is not `/api/user/{username}`.
		const match = ops
			.filter(
				(op) => op.method === request.method && op.pattern.test(request.path),
			)
			.sort((a, b) => a.params - b.params)[0];
		if (match) covered.add(match);
		else stray.push(`${request.file}: ${request.method} ${request.path}`);
	}

	expect(stray, "requests that match no documented operation").toEqual([]);
	expect(
		ops.filter((op) => !covered.has(op)).map((op) => `${op.method} ${op.path}`),
		"operations without a request in test/bruno",
	).toEqual([]);
});
