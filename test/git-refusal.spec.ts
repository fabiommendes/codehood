import { PassThrough, Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { expect, test } from "@playwright/test";
import {
	discardBody,
	MAX_COMMAND_BYTES,
	PackTooLargeNotice,
	PushCommandError,
	parseCommands,
	readCommands,
	refusalResponse,
} from "@/services/git/refusal";

/// The refusal a full repository answers from the commands of a push alone.

const A = "a".repeat(40);
const B = "b".repeat(40);

function pkt(line: string): string {
	return `${(Buffer.byteLength(line) + 4).toString(16).padStart(4, "0")}${line}`;
}

test.describe("parseCommands", () => {
	test("reads the refs and the capabilities of the first line, up to the flush", () => {
		const body = Buffer.from(
			pkt(`${A} ${B} refs/heads/main\0report-status side-band-64k\n`) +
				pkt(`${A} ${B} refs/tags/v1\n`) +
				"0000PACK",
		);
		const commands = parseCommands(body);
		expect(commands?.refs).toEqual(["refs/heads/main", "refs/tags/v1"]);
		expect([...(commands?.capabilities ?? [])].sort()).toEqual([
			"report-status",
			"side-band-64k",
		]);
	});

	test("skips the shallow lines of a shallow clone", () => {
		const body = Buffer.from(
			pkt(`shallow ${A}\n`) +
				pkt(`${A} ${B} refs/heads/main\0report-status\n`) +
				"0000",
		);
		expect(parseCommands(body)?.refs).toEqual(["refs/heads/main"]);
	});

	test("is null until the flush arrives", () => {
		expect(
			parseCommands(Buffer.from(pkt(`${A} ${B} refs/heads/main\n`))),
		).toBeNull();
		expect(parseCommands(Buffer.from("00"))).toBeNull();
	});

	test("throws for a bad length, a special line or a line that is no command", () => {
		for (const body of ["zzzz", "0001", pkt("push-cert\0report-status\n")]) {
			expect(() => parseCommands(Buffer.from(body))).toThrow(PushCommandError);
		}
	});
});

test.describe("readCommands", () => {
	test("refuses commands longer than the cap with no flush", async () => {
		const line = pkt(`${A} ${B} refs/heads/${"x".repeat(500)}\n`);
		const body = line.repeat(Math.ceil((2 * MAX_COMMAND_BYTES) / line.length));
		await expect(
			readCommands(Readable.from([Buffer.from(body)])),
		).rejects.toThrow("too long");
	});

	test("an empty body has no commands", async () => {
		expect((await readCommands(Readable.from([]))).refs).toEqual([]);
	});
});

test.describe("discardBody", () => {
	test("reads a body within the limit to its end", async () => {
		const body = Readable.from([Buffer.alloc(600), Buffer.alloc(400)]);
		expect(await discardBody(body, 1000)).toBe(true);
		expect(body.readableEnded).toBe(true);
	});

	test("stops past the limit and leaves the rest unread", async () => {
		const body = new PassThrough();
		body.write(Buffer.alloc(600));
		body.write(Buffer.alloc(600));
		body.write(Buffer.alloc(600));
		expect(await discardBody(body, 1000)).toBe(false);
		expect(body.isPaused()).toBe(true);
		// The third chunk is still there.
		expect(body.readableLength).toBeGreaterThan(0);
	});

	test("a body destroyed before its end is not drained", async () => {
		const body = new PassThrough();
		const drained = discardBody(body, 1000);
		body.write(Buffer.alloc(10));
		body.destroy();
		expect(await drained).toBe(false);
	});
});

test.describe("refusalResponse", () => {
	const message = "No room left.";

	test("with side-band-64k: the message on band 2, the report on band 1, then a flush", () => {
		const response = refusalResponse(
			{
				refs: ["refs/heads/main"],
				capabilities: new Set(["report-status", "side-band-64k"]),
			},
			message,
		).toString("latin1");
		const report = `${pkt("unpack ok\n") + pkt("ng refs/heads/main push refused\n")}0000`;
		expect(response).toBe(
			`${pkt(`\x02${message}\n`) + pkt(`\x01${report}`)}0000`,
		);
	});

	test("without a side-band only the report goes, and without report-status nothing", () => {
		const refs = ["refs/heads/main"];
		expect(
			refusalResponse(
				{ refs, capabilities: new Set(["report-status-v2"]) },
				message,
			).toString(),
		).toBe(
			`${pkt("unpack ok\n") + pkt("ng refs/heads/main push refused\n")}0000`,
		);
		expect(
			refusalResponse({ refs, capabilities: new Set() }, message).length,
		).toBe(0);
	});

	test("no commands get no answer", () => {
		expect(
			refusalResponse(
				{ refs: [], capabilities: new Set(["side-band-64k"]) },
				message,
			).length,
		).toBe(0);
	});
});

test.describe("PackTooLargeNotice", () => {
	const report = `${pkt("unpack index-pack abnormal exit\n") + pkt("ng refs/heads/main unpacker error\n")}0000`;
	const refused =
		pkt("\x02fatal: pack exceeds maximum allowed size\n") +
		pkt(`\x01${report}`) +
		"0000";

	/// The response passed through the notice, cut into chunks of `size` bytes.
	async function through(response: string, size: number): Promise<string> {
		const bytes = Buffer.from(response, "latin1");
		const chunks: Buffer[] = [];
		for (let at = 0; at < bytes.length; at += size) {
			chunks.push(bytes.subarray(at, at + size));
		}
		const notice = new PackTooLargeNotice(() => "Too large: 1 KB free.");
		return text(Readable.from(chunks).pipe(notice));
	}

	test("adds the message on band 2 before the report of the failed unpack, however the response is cut", async () => {
		const expected =
			pkt("\x02fatal: pack exceeds maximum allowed size\n") +
			pkt("\x02Too large: 1 KB free.\n") +
			pkt(`\x01${report}`) +
			"0000";
		for (const size of [1, 3, 7, 1000]) {
			expect(await through(refused, size)).toBe(expected);
		}
	});

	test("leaves any other response as it is", async () => {
		const accepted = `${pkt(`\x01${pkt("unpack ok\n")}${pkt("ok refs/heads/main\n")}0000`)}0000`;
		const hook =
			pkt("\x02MSG-WRONG-REF only main\n") +
			pkt(
				`\x01${pkt("unpack ok\n")}${pkt("ng refs/heads/main pre-receive hook declined\n")}0000`,
			) +
			"0000";
		const plain = `${pkt("unpack index-pack abnormal exit\n")}0000`;
		for (const response of [accepted, hook, plain]) {
			expect(await through(response, 5)).toBe(response);
		}
	});
});
