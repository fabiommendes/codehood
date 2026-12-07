/**
 * The bubblewrap command line that runs a build with only the files it needs.
 */

import { lstatSync, readlinkSync } from "node:fs";
import path from "node:path";

/** What a sandboxed build may see. */
export interface SandboxMounts {
	/// Read and write: the source, the output, the compiler's cache, the scratch home.
	writable: string[];
	/// Read only: the node install, `elm`, the CLI package and what it loads.
	readonly: string[];
	/// The working directory of the build.
	cwd: string;
	/// The environment of the build; nothing else is passed.
	env: Record<string, string>;
}

/// Top-level directories that are links into `/usr` on a merged-usr system.
const SYSTEM_LINKS = ["/bin", "/sbin", "/lib", "/lib32", "/lib64"];

/**
 * The `bwrap` arguments that recreate the top-level links into `/usr` as the machine has them.
 *
 * Distributions differ: `/lib64` points to `usr/lib` on Arch and to `usr/lib64` on Debian and Ubuntu.
 *
 * @params root Where the system is read from; tests pass a folder that imitates one.
 */
export function systemLinkArgs(root = "/"): string[] {
	const args: string[] = [];
	for (const link of SYSTEM_LINKS) {
		const stats = lstatSync(path.join(root, link), { throwIfNoEntry: false });
		if (!stats) continue;
		if (stats.isSymbolicLink()) {
			args.push("--symlink", readlinkSync(path.join(root, link)), link);
		} else {
			args.push("--ro-bind", link, link);
		}
	}
	return args;
}

/// Files of `/etc` a build needs: certificates, name resolution, the loader cache.
const ETC_FILES = [
	"/etc/ssl",
	"/etc/ca-certificates",
	"/etc/pki",
	"/etc/resolv.conf",
	"/etc/hosts",
	"/etc/nsswitch.conf",
	"/etc/host.conf",
	"/etc/ld.so.cache",
];

/// Whether `file` lies in `/usr`, which is mounted anyway.
function inUsr(file: string): boolean {
	return file === "/usr" || file.startsWith("/usr/");
}

/// Drops paths already covered by another entry of the list.
function outermost(paths: string[]): string[] {
	const unique = [...new Set(paths)];
	return unique.filter(
		(file) =>
			!unique.some(
				(other) => other !== file && file.startsWith(`${other}${path.sep}`),
			),
	);
}

/**
 * The `bwrap` arguments (up to, not including, the command) for `mounts`.
 *
 * Everything is a new namespace but the network: the build sees an empty root
 * with `/usr`, the listed folders and a few files of `/etc`. The server's
 * storage, database, `.env` and checkout are not in it.
 */
export function bwrapArgs(mounts: SandboxMounts): string[] {
	const args = [
		"--unshare-all",
		"--share-net",
		"--die-with-parent",
		"--new-session",
		"--ro-bind",
		"/usr",
		"/usr",
	];
	args.push(...systemLinkArgs());
	for (const file of ETC_FILES) args.push("--ro-bind-try", file, file);
	args.push("--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp");
	const writable = outermost(mounts.writable);
	for (const dir of outermost(mounts.readonly.filter((d) => !inUsr(d)))) {
		args.push("--ro-bind", dir, dir);
	}
	for (const dir of writable) args.push("--bind", dir, dir);
	args.push("--clearenv");
	for (const [name, value] of Object.entries(mounts.env)) {
		args.push("--setenv", name, value);
	}
	args.push("--chdir", mounts.cwd);
	return args;
}
