// A stand-in for the `codehood-components` CLI. `build <source> --out <dir>`
// behaves as `<source>/fake.json` says, so a test shapes the exit code, the
// output, `index.json`, the run time and the memory use of the "build".
import { spawn } from "node:child_process";
import {
	appendFileSync,
	mkdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const source = args[1];
const out = args[args.indexOf("--out") + 1];
const script = JSON.parse(readFileSync(path.join(source, "fake.json"), "utf8"));

const index = {
	name: script.name ?? "demo",
	tag: "codehood-u-0123456789ab",
	hash: "0123456789ab",
	cliVersion: "9.9.9",
	componentVersion: "1.0.0",
	main: "Main",
	files: ["component.js", "index.json"],
	assets: [],
};

/// Records what the build could see, for the test to read from the artifact.
function writeProbe() {
	const probe = { env: Object.keys(process.env).sort(), reads: {}, args };
	for (const file of script.tryRead ?? []) {
		try {
			readFileSync(file);
			probe.reads[file] = "read";
		} catch (error) {
			probe.reads[file] = error.code;
		}
	}
	writeFileSync(path.join(out, "probe.json"), JSON.stringify(probe));
}

mkdirSync(out, { recursive: true });
if (script.log) process.stdout.write(`${script.log}\n`);
if (script.stderr) process.stderr.write(`${script.stderr}\n`);
if (script.flood) process.stdout.write("x".repeat(script.flood));
if (script.allocMb) {
	// Touch every page so the memory is really used, then wait to be killed.
	const memory = Buffer.alloc(script.allocMb * 1024 * 1024, 1);
	setInterval(() => memory[0]++, 1000);
	await new Promise(() => {});
}
if (script.grandchild) {
	// A process of its own that outlives this one unless the group is killed.
	spawn(
		process.execPath,
		[
			"-e",
			`setInterval(() => require("node:fs").appendFileSync(${JSON.stringify(script.grandchild)}, "."), 50)`,
		],
		{ stdio: "ignore" },
	);
	appendFileSync(script.grandchild, ".");
}
if (script.sleepMs) await new Promise((r) => setTimeout(r, script.sleepMs));
if (script.exit) process.exit(script.exit);
writeProbe();
if (script.noIndex) process.exit(0);
writeFileSync(path.join(out, "component.js"), "// component\n");
if (script.linkScriptTo) {
	rmSync(path.join(out, "component.js"));
	symlinkSync(script.linkScriptTo, path.join(out, "component.js"));
}
const body = script.rawIndex ?? JSON.stringify({ ...index, ...script.index });
writeFileSync(path.join(out, "index.json"), body);
