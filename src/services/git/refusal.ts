import { type Readable, Transform, type TransformCallback } from "node:stream";

/// A refusal of a push answered by the server itself, before any object
/// arrives: the commands at the start of a `receive-pack` request are read,
/// and the answer is what `git receive-pack --stateless-rpc` would send if its
/// hook had refused them all. The pack that follows is read only to be
/// dropped, never written anywhere.

/// Most bytes of commands read before the request is refused as malformed.
/// A push to `main` takes about 200.
export const MAX_COMMAND_BYTES = 64 * 1024;

/// What a rejected ref reports, after the message itself.
const REJECTED = "push refused";

/// The largest payload of a pkt-line of side-band-64k, after its band byte.
const BAND_PAYLOAD = 65515;

/// The largest payload of a pkt-line of the old side-band.
const OLD_BAND_PAYLOAD = 995;

/** Thrown when the commands of a push cannot be read. */
export class PushCommandError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PushCommandError";
	}
}

/** The commands of a push and the capabilities the client chose. */
export type PushCommands = { refs: string[]; capabilities: Set<string> };

const COMMAND = /^[0-9a-f]{40} [0-9a-f]{40} (\S+)$/;
const SHALLOW = /^shallow [0-9a-f]{40}$/;

/**
 * Parses the pkt-lines of `buffer` up to the flush that ends the commands.
 *
 * Returns null while the flush has not arrived.
 *
 * @throws PushCommandError when a line is malformed.
 */
export function parseCommands(buffer: Buffer): PushCommands | null {
	const refs: string[] = [];
	let capabilities: Set<string> | null = null;
	let at = 0;
	while (at + 4 <= buffer.length) {
		const hex = buffer.toString("latin1", at, at + 4);
		if (!/^[0-9a-f]{4}$/.test(hex)) {
			throw new PushCommandError("malformed pkt-line length");
		}
		const length = Number.parseInt(hex, 16);
		if (length === 0) return { refs, capabilities: capabilities ?? new Set() };
		if (length < 4) throw new PushCommandError("unexpected special pkt-line");
		if (at + length > buffer.length) return null;
		let line = buffer.toString("utf8", at + 4, at + length);
		at += length;
		if (line.endsWith("\n")) line = line.slice(0, -1);
		if (capabilities === null) {
			const nul = line.indexOf("\0");
			if (nul >= 0) {
				capabilities = new Set(
					line
						.slice(nul + 1)
						.split(" ")
						.filter(Boolean),
				);
				line = line.slice(0, nul);
			}
		}
		if (SHALLOW.test(line) && refs.length === 0) continue;
		const match = COMMAND.exec(line);
		if (!match) throw new PushCommandError("malformed push command");
		refs.push(match[1] as string);
		capabilities ??= new Set();
	}
	return null;
}

/**
 * Reads the commands at the start of a push body, and no further than the
 * chunk that holds their flush: the stream is left paused, unread past it.
 *
 * @throws PushCommandError when they are malformed, longer than
 * {@link MAX_COMMAND_BYTES} or cut short.
 */
export function readCommands(input: Readable): Promise<PushCommands> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let size = 0;
		const done = (error: Error | null, commands?: PushCommands) => {
			input.off("data", onData);
			input.off("end", onEnd);
			input.off("error", onError);
			input.off("close", onClose);
			input.pause();
			if (error) reject(error);
			else resolve(commands as PushCommands);
		};
		const onData = (chunk: Buffer) => {
			chunks.push(chunk);
			size += chunk.length;
			let commands: PushCommands | null;
			try {
				commands = parseCommands(Buffer.concat(chunks, size));
			} catch (error) {
				done(error as Error);
				return;
			}
			if (commands) done(null, commands);
			else if (size > MAX_COMMAND_BYTES) {
				done(new PushCommandError("push commands too long"));
			}
		};
		const onEnd = () => {
			// No commands at all: what `git` sends to probe the server.
			if (size === 0) done(null, { refs: [], capabilities: new Set() });
			else done(new PushCommandError("push commands cut short"));
		};
		const onError = (error: Error) => done(error);
		// Destroyed with no error: the request is gone.
		const onClose = () => done(new PushCommandError("push body closed"));
		input.on("data", onData);
		input.once("end", onEnd);
		input.once("error", onError);
		input.once("close", onClose);
	});
}

/// One pkt-line.
function pkt(payload: Buffer): Buffer {
	const length = (payload.length + 4).toString(16).padStart(4, "0");
	return Buffer.concat([Buffer.from(length, "latin1"), payload]);
}

const FLUSH = Buffer.from("0000", "latin1");

/// `data` split into pkt-lines of `band`.
function banded(band: number, data: Buffer, max: number): Buffer[] {
	const lines: Buffer[] = [];
	for (let at = 0; at < data.length; at += max) {
		lines.push(
			pkt(Buffer.concat([Buffer.from([band]), data.subarray(at, at + max)])),
		);
	}
	return lines;
}

/**
 * The response of `receive-pack` that rejects every ref of `commands`, with
 * `message` for the client to print as `remote:` lines.
 *
 * The message travels only when the client chose a side-band, as a hook's
 * output does.
 */
export function refusalResponse(
	commands: PushCommands,
	message: string,
): Buffer {
	if (commands.refs.length === 0) return Buffer.alloc(0);
	const { capabilities } = commands;
	const reports =
		capabilities.has("report-status") || capabilities.has("report-status-v2");
	// "ok" because nothing was unpacked that could fail; `git` would print a
	// failed unpack as an error of its own.
	const report = reports
		? Buffer.concat([
				pkt(Buffer.from("unpack ok\n")),
				...commands.refs.map((ref) =>
					pkt(Buffer.from(`ng ${ref} ${REJECTED}\n`)),
				),
				FLUSH,
			])
		: Buffer.alloc(0);
	const max = capabilities.has("side-band-64k")
		? BAND_PAYLOAD
		: capabilities.has("side-band")
			? OLD_BAND_PAYLOAD
			: 0;
	if (max === 0) return report;
	return Buffer.concat([
		...banded(2, Buffer.from(`${message}\n`), max),
		...banded(1, report, max),
		FLUSH,
	]);
}

/**
 * Reads the commands of a push from `input` and refuses them all with `message`.
 *
 * @throws PushCommandError when the commands cannot be read.
 */
export async function refuseCommands(
	input: Readable | undefined,
	message: string,
): Promise<Buffer> {
	if (!input) return Buffer.alloc(0);
	return refusalResponse(await readCommands(input), message);
}

/**
 * Reads and drops the rest of `input`, up to `limit` bytes.
 *
 * Resolves true once the stream ended within the limit. Past the limit it
 * stops reading, leaves the stream paused and resolves false; so it does when
 * the stream fails or closes before its end.
 */
export function discardBody(input: Readable, limit: number): Promise<boolean> {
	if (input.readableEnded) return Promise.resolve(true);
	if (input.destroyed) return Promise.resolve(false);
	return new Promise((resolve) => {
		let size = 0;
		const done = (ended: boolean) => {
			input.off("data", onData);
			input.off("end", onEnd);
			input.off("error", onFail);
			input.off("close", onFail);
			input.pause();
			resolve(ended);
		};
		const onData = (chunk: Buffer) => {
			size += chunk.length;
			if (size > limit) done(false);
		};
		const onEnd = () => done(true);
		const onFail = () => done(false);
		input.on("data", onData);
		input.once("end", onEnd);
		input.once("error", onFail);
		input.once("close", onFail);
		input.resume();
	});
}

/// What `index-pack` and `unpack-objects` print, through `receive-pack` on
/// side-band channel 2, when a pack is over `receive.maxInputSize`.
const PACK_TOO_LARGE = "fatal: pack exceeds maximum allowed size";

/**
 * Passes the response of `receive-pack` through and, when git refused the pack
 * for being over `receive.maxInputSize`, adds `message` on side-band channel 2
 * right before the report that says the unpack failed.
 *
 * git's own lines stay. Without a side-band there is no channel for the
 * message, and the response passes unchanged; so does anything that is not a
 * well-formed stream of pkt-lines.
 */
export class PackTooLargeNotice extends Transform {
	#pending = Buffer.alloc(0);
	#seen = false;
	#done = false;

	/** @param message The message, read once it is needed; null adds nothing. */
	constructor(private readonly message: () => string | null) {
		super();
	}

	override _transform(
		chunk: Buffer,
		_encoding: BufferEncoding,
		callback: TransformCallback,
	): void {
		if (this.#done) {
			callback(null, chunk);
			return;
		}
		const buffer = Buffer.concat([this.#pending, chunk]);
		const out: Buffer[] = [];
		let at = 0;
		while (!this.#done && at + 4 <= buffer.length) {
			const hex = buffer.toString("latin1", at, at + 4);
			const length = /^[0-9a-f]{4}$/.test(hex) ? Number.parseInt(hex, 16) : -1;
			if (length === 0) {
				out.push(buffer.subarray(at, at + 4));
				at += 4;
				continue;
			}
			if (length < 5) {
				// Not side-band pkt-lines: nothing to add.
				this.#done = true;
				break;
			}
			if (at + length > buffer.length) break;
			const line = buffer.subarray(at, at + length);
			at += length;
			const band = line[4];
			const payload = line.subarray(5);
			if (band === 2 && payload.toString("utf8").includes(PACK_TOO_LARGE)) {
				this.#seen = true;
			} else if (band === 1 && this.#seen) {
				this.#done = true;
				const message = unpackFailed(payload) ? this.message() : null;
				// The old side-band's payload fits either.
				if (message) {
					out.push(...banded(2, Buffer.from(`${message}\n`), OLD_BAND_PAYLOAD));
				}
			}
			out.push(line);
		}
		if (this.#done) {
			out.push(buffer.subarray(at));
			this.#pending = Buffer.alloc(0);
		} else {
			// An incomplete line waits for the rest of it.
			this.#pending = Buffer.from(buffer.subarray(at));
		}
		callback(null, Buffer.concat(out));
	}

	override _flush(callback: TransformCallback): void {
		callback(null, this.#pending);
	}
}

/// Whether the report that starts `payload` says the unpack failed.
function unpackFailed(payload: Buffer): boolean {
	const hex = payload.toString("latin1", 0, 4);
	if (!/^[0-9a-f]{4}$/.test(hex)) return false;
	const line = payload.toString("utf8", 4, Number.parseInt(hex, 16));
	return line.startsWith("unpack ") && !line.startsWith("unpack ok");
}
