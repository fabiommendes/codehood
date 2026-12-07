// @ts-check

// Process settings (`ENVIRONMENT`, `CODEHOOD_CONFIG`) may live in `.env`; a
// variable already set in the environment wins.
import "dotenv/config";
import { fileURLToPath } from "node:url";
import node from "@astrojs/node";
import solidJs from "@astrojs/solid-js";
import { resolveRunnerOrigin } from "@codehood/runner/server/config";
import { runnerBundle } from "@codehood/runner/server/integration";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, logHandlers } from "astro/config";
import { dynamicRouterHook } from "@/api/registry/hook";
import { codehoodConfig, loadConfig } from "@/config/integration";
import { configPath } from "@/config/path";
import { urlPatterns } from "@/urls/integration";
import { inlineScriptHashes } from "./scripts/lib/csp";
import { localeDefine, paraglidePlugin } from "./scripts/lib/paraglide";

const root = fileURLToPath(new URL(".", import.meta.url));

/// The instance configuration (`codehood.config.ts`, or `CODEHOOD_CONFIG`).
const configFile = configPath(root, process.env);
const config = await loadConfig(configFile);

/// Public address of the instance. Behind a reverse proxy the server only
/// sees plain HTTP from 127.0.0.1, so it must trust the proxy's
/// `X-Forwarded-*` headers for this host; otherwise form posts fail the
/// origin check (`https://` page, `http://` request) and every client shares
/// the proxy's IP, which breaks the per-IP rate limits.
const publicUrl = new URL(config.instance.publicUrl);

/// Origin of the runner frame, resolved as the server does at runtime.
const environment = /^(prod|production)$/.test(process.env.ENVIRONMENT ?? "")
	? "prod"
	: "dev";
const runnerOrigin = resolveRunnerOrigin(
	config.runner.origin ?? undefined,
	publicUrl.origin,
	environment,
);

/// Hosts the server trusts `Host`/`X-Forwarded-Host` for: the app and the runner.
const allowedDomains = [publicUrl, runnerOrigin ? new URL(runnerOrigin) : null]
	.filter((url) => url !== null)
	.map((url) => ({
		protocol: url.protocol.slice(0, -1),
		hostname: url.hostname,
	}));

// https://astro.build/config
export default defineConfig({
	output: "server",
	site: publicUrl.origin,
	// No page goes through Astro's Markdown pipeline: code is highlighted by
	// `src/ui/highlight-code.ts`, whose inline styles `style-src` allows. Left
	// on, Astro's Shiki only warns that CSP and Shiki do not mix.
	markdown: { syntaxHighlight: false },
	security: {
		// Off because Astro's check also refuses a form-typed POST that carries no
		// `Origin` header, which is every multipart upload from the CLI.
		// `originMiddleware` applies the same rule to everything but requests
		// authenticated by an API key.
		checkOrigin: false,
		// A report carries up to 3 images of 2 MiB each, plus room for the multipart framing.
		actionBodySizeLimit: 8 * 1024 * 1024,
		allowedDomains,
		// Scripts are allowed by hash, never by nonce (ADR 0024). `script-src`
		// leaves out `'self'` here: `runnerOriginMiddleware` adds the `/_astro/`
		// folder, which the config cannot know. `strictDynamic` stays off, or
		// whatever the island loader imports would inherit the trust.
		csp: {
			algorithm: "SHA-256",
			scriptDirective: { hashes: inlineScriptHashes(root) },
			styleDirective: { resources: ["'self'", "'unsafe-inline'"] },
			directives: [
				"base-uri 'self'",
				"object-src 'none'",
				`frame-src ${runnerOrigin ?? "'none'"}`,
			],
		},
	},
	// A development instance answers on `localhost` and, for the runner origin,
	// on `127.0.0.1`: one address serves both names.
	server: environment === "dev" ? { host: "127.0.0.1" } : {},
	adapter: node({ mode: "standalone" }),
	integrations: [
		codehoodConfig(configFile, config),
		solidJs(),
		dynamicRouterHook(),
		runnerBundle(config.runner.languages),
		urlPatterns(),
	],
	vite: {
		plugins: [tailwindcss(), paraglidePlugin(root)],
		// Fixes the locale the build compiles for (`instance.locale`).
		define: localeDefine(root, config.instance.locale),
		// Sourcemaps let `pnpm coverage` (c8, run against the built webServer process)
		// map V8 coverage on the bundled output back to the original src/*.ts files.
		build: { sourcemap: !!process.env.COVERAGE },
		// `mdq` is linked from a sibling checkout as a dev dependency, so the
		// server bundle carries it and a production install never needs it.
		// The `@codehood/*` workspace packages ship TypeScript sources, which
		// Node cannot load on its own in the dev server.
		ssr: { noExternal: ["mdq", /^@codehood\//] },
		// The linked `mdq` has its own node_modules; one copy of each peer.
		resolve: { dedupe: ["zod", "solid-js"] },
		// The runner loads these with `import()` on first use. Found that late,
		// Vite re-optimizes and the page's stale request fails with 504
		// ("Outdated Optimize Dep"), which the runner shows as a load failure.
		// The exam page's edit history session is loaded the same way and
		// brings zod with it. The language editors and Shiki grammars of the
		// runner plugins, the statement renderer of `mdq` and the actions
		// client are also first met after startup; a re-optimization then
		// breaks every page already open ("Failed to fetch dynamically
		// imported module"). `mdq > x` names a dependency of the linked `mdq`,
		// which resolves from its own node_modules.
		optimizeDeps: {
			include: [
				"@xterm/xterm",
				"@xterm/addon-web-links",
				"@xterm/addon-fit",
				"@codemirror/state",
				"@codemirror/view",
				"@codemirror/commands",
				"@codemirror/language",
				"@codemirror/lint",
				"@codemirror/autocomplete",
				"@codemirror/search",
				"@codemirror/lang-javascript",
				"@codemirror/lang-python",
				"@codemirror/legacy-modes/mode/elm",
				"@codemirror/legacy-modes/mode/lua",
				"@codemirror/legacy-modes/mode/scheme",
				"@replit/codemirror-vscode-keymap",
				"shiki/core",
				"shiki/engine/javascript",
				"shiki/langs/elm.mjs",
				"shiki/langs/javascript.mjs",
				"shiki/langs/lua.mjs",
				"shiki/langs/prolog.mjs",
				"shiki/langs/python.mjs",
				"shiki/langs/scheme.mjs",
				"shiki/langs/typescript.mjs",
				"astro/actions/runtime/entrypoints/client.js",
				"mdq > @noble/hashes/sha2.js",
				"mdq > @noble/hashes/utils.js",
				"mdq > fraction.js",
				"mdq > markdown-it",
				"mdq > yaml",
				"zod",
				"zod/v4/core",
			],
		},
		// Nothing under these is served by the dev server. `cli/` alone carries a
		// Python virtualenv of ~9k files, and walking it slowed every dev start.
		// `storage/` and the databases change at runtime and must not trigger reloads.
		server: {
			watch: {
				ignored: [
					"cli",
					"test/.tmp",
					"tmp",
					"playwright-report",
					"coverage",
					// Mutation and metrics reports.
					"reports",
					"dist",
					"storage",
					"deploy",
					".base-ast-cache",
					".claude",
					".impeccable",
					// Stryker's sandboxes: copies of the project, config files included.
					".stryker-tmp",
				]
					.map((dir) => `${root}${dir}/**`)
					.concat(`${root}*.db*`, `${root}.idea/**`)
					// Dotfiles a sandboxed shell mounts over the project root. Listed
					// one by one so that `.env` changes still reach the watcher.
					.concat(
						[
							".bashrc",
							".bash_profile",
							".profile",
							".zshrc",
							".zprofile",
							".gitconfig",
							".gitmodules",
							".ripgreprc",
							".mcp.json",
						].map((file) => `${root}${file}`),
					),
			},
		},
	},
	logger: logHandlers.console({ level: "info" }),
});
