import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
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

/// The method and path of every request in the collection, read from its `http` block.
function requests(
	dir = COLLECTION,
): { file: string; method: string; path: string }[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) return requests(full);
		if (!entry.name.endsWith(".yml")) return [];
		const text = readFileSync(full, "utf8");
		const method = /^\s+method:\s*(\S+)/m.exec(text)?.[1];
		const url = /^\s+url:\s*(\S+)/m.exec(text)?.[1];
		if (!method || !url) return [];
		const route = url
			.replace(/^https?:\/\/[^/]+/, "")
			.replace(/\?.*$/, "")
			.replace(/(.)\/$/, "$1");
		return [{ file: path.relative(COLLECTION, full), method, path: route }];
	});
}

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
