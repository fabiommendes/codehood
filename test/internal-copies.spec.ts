import { expect, test } from "@playwright/test";
import {
	clipboardKey,
	InternalCopies,
} from "@/components/exam/internal-copies";

test("a text copied from an answer is known again, whatever its line endings", () => {
	const copies = new InternalCopies();
	copies.remember("a\nb");

	expect(copies.has("a\nb")).toBe(true);
	expect(copies.has("a\r\nb")).toBe(true);
	expect(copies.has("a\rb")).toBe(true);
});

test("only the same text is known: a part of it, or other spaces, is not", () => {
	const copies = new InternalCopies();
	copies.remember("return a + b");

	expect(copies.has("return a")).toBe(false);
	expect(copies.has("return a + b ")).toBe(false);
	expect(copies.has(" return a + b")).toBe(false);
	expect(copies.has("")).toBe(false);
});

test("an empty copy is not remembered", () => {
	const copies = new InternalCopies();
	copies.remember("");

	expect(copies.has("")).toBe(false);
});

test("past the limit the oldest copy is forgotten, and copying again makes one the newest", () => {
	const copies = new InternalCopies(2);
	copies.remember("one");
	copies.remember("two");
	copies.remember("one");
	copies.remember("three");

	expect(copies.has("two")).toBe(false);
	expect(copies.has("one")).toBe(true);
	expect(copies.has("three")).toBe(true);
});

test("line endings become \\n and nothing else changes", () => {
	expect(clipboardKey("a\r\nb\rc\n d \t")).toBe("a\nb\nc\n d \t");
});
