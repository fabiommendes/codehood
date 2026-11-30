/**
 * Lines of code from scc (https://github.com/boyter/scc), a Go binary.
 *
 * The version is pinned so snapshots of different releases count lines the
 * same way. Lookup order: `$SCC_BIN`, then the pinned binary in
 * `~/.cache/codehood/scc/<version>/scc`. When neither exists, the release
 * tarball is downloaded there and checked against the pinned SHA-256
 * (`pnpm run metrics -- --install-scc` does only this step). A `scc` on the
 * PATH is used only when it reports the pinned version.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const SCC_VERSION = "4.1.0";

/// From the release's `checksums.txt`.
const SCC_ASSETS: Record<string, { name: string; sha256: string }> = {
	"linux-x64": {
		name: "scc_Linux_x86_64.tar.gz",
		sha256: "c7328436d3027f4357d3d7853f7dc3ac2bbcb4ca08f1adad91a27c593884079b",
	},
	"linux-arm64": {
		name: "scc_Linux_arm64.tar.gz",
		sha256: "6e0d2a1f8d3540ba7df185477dec40bb7340f1b214bfd303147de5cad2bd7b8b",
	},
};

const cacheDir = path.join(
	process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache"),
	"codehood",
	"scc",
	SCC_VERSION,
);
const cachedBin = path.join(cacheDir, "scc");

function versionOf(bin: string): string | null {
	const result = spawnSync(bin, ["--version"], { encoding: "utf8" });
	if (result.status !== 0) return null;
	return /(\d+\.\d+\.\d+)/.exec(result.stdout)?.[1] ?? null;
}

function installHelp(): string {
	return [
		`scc ${SCC_VERSION} not found. Either:`,
		"  - run `pnpm run metrics -- --install-scc` (downloads the pinned release",
		`    to ${cacheDir} and checks its SHA-256), or`,
		"  - install it yourself (a release from github.com/boyter/scc/releases,",
		"    AUR `scc`, Homebrew `scc`) and point SCC_BIN at the binary.",
	].join("\n");
}

/// Downloads and verifies the pinned release into the cache folder.
export async function installScc(): Promise<string> {
	if (versionOf(cachedBin) === SCC_VERSION) {
		console.info(`metrics: scc ${SCC_VERSION} already at ${cachedBin}`);
		return cachedBin;
	}
	const asset = SCC_ASSETS[`${process.platform}-${process.arch}`];
	if (!asset) {
		throw new Error(
			`No pinned scc build for ${process.platform}-${process.arch}.\n${installHelp()}`,
		);
	}
	const url = `https://github.com/boyter/scc/releases/download/v${SCC_VERSION}/${asset.name}`;
	fs.mkdirSync(cacheDir, { recursive: true });
	const tarball = path.join(cacheDir, asset.name);
	console.info(`metrics: installing scc ${SCC_VERSION} from ${url}`);
	const sha256Of = () =>
		fs.existsSync(tarball)
			? createHash("sha256").update(fs.readFileSync(tarball)).digest("hex")
			: null;
	// A complete tarball left by an interrupted install is not fetched again.
	if (sha256Of() !== asset.sha256) {
		// curl resumes (`-C -`) a partial download: the GitHub CDN can be slow.
		const curl = spawnSync(
			"curl",
			["-fL", "--progress-bar", "--retry", "3", "-C", "-", "-o", tarball, url],
			{ stdio: "inherit" },
		);
		if (curl.status !== 0) throw new Error(`curl failed for ${url}`);
	}
	const sha256 = sha256Of();
	if (sha256 !== asset.sha256) {
		if (sha256) fs.rmSync(tarball);
		throw new Error(
			`scc checksum mismatch: expected ${asset.sha256}, got ${sha256}`,
		);
	}
	const tar = spawnSync("tar", ["-xzf", tarball, "-C", cacheDir, "scc"], {
		stdio: "inherit",
	});
	if (tar.status !== 0) throw new Error(`could not extract ${tarball}`);
	fs.rmSync(tarball);
	fs.chmodSync(cachedBin, 0o755);
	console.info(`metrics: installed scc ${SCC_VERSION} at ${cachedBin}`);
	return cachedBin;
}

/// The scc binary to run, installing the pinned one when none is found.
export async function locateScc(): Promise<string> {
	const fromEnv = process.env.SCC_BIN;
	if (fromEnv) {
		const version = versionOf(fromEnv);
		if (!version) throw new Error(`SCC_BIN=${fromEnv} does not run.`);
		if (version !== SCC_VERSION) {
			console.warn(
				`metrics: SCC_BIN is scc ${version}, snapshots pin ${SCC_VERSION}`,
			);
		}
		return fromEnv;
	}
	if (fs.existsSync(cachedBin)) return cachedBin;
	if (versionOf("scc") === SCC_VERSION) return "scc";
	try {
		return await installScc();
	} catch (error) {
		throw new Error(`${(error as Error).message}\n\n${installHelp()}`);
	}
}

export type SccFile = {
	/** Path relative to the repository root. */
	file: string;
	language: string;
	lines: number;
	code: number;
	comment: number;
	blank: number;
	complexity: number;
};

type SccJsonLanguage = {
	Name: string;
	Files: {
		Location: string;
		Language: string;
		Lines: number;
		Code: number;
		Comment: number;
		Blank: number;
		Complexity: number;
	}[];
};

/**
 * Every file scc counts under `repoRoot`, honouring `.gitignore`. Per file,
 * so the caller can join it with the module map.
 */
export function runScc(bin: string, repoRoot: string): SccFile[] {
	const result = spawnSync(
		bin,
		["--by-file", "--format", "json", "--no-cocomo", "--no-size", "."],
		{ cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
	);
	if (result.status !== 0) {
		throw new Error(`scc failed (exit ${result.status}): ${result.stderr}`);
	}
	const languages = JSON.parse(result.stdout) as SccJsonLanguage[];
	return languages.flatMap((language) =>
		language.Files.map((f) => ({
			file: path.relative(repoRoot, path.resolve(repoRoot, f.Location)),
			language: language.Name,
			lines: f.Lines,
			code: f.Code,
			comment: f.Comment,
			blank: f.Blank,
			complexity: f.Complexity,
		})),
	);
}
