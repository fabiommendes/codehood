/**
 * Configuration of this Codehood instance.
 *
 * A deployment points `CODEHOOD_CONFIG` at its own file instead of editing
 * this one. Values marked "build-time constant" are baked into the build: in
 * production they change with the next `pnpm run build`; the dev server
 * restarts by itself when this file changes. The others are read again at
 * every boot, which is why they may come from the environment.
 *
 * Process settings and secrets stay in the environment: `ENVIRONMENT`,
 * `DATABASE_URL`, `DEBUG`, `LOG_ENV`.
 */

import scheme from "@codehood/runner-scheme";
import { defineConfig, env } from "@/config";
import { defaultRunners, elm, lua, prolog } from "@/runner/plugins";

export default defineConfig({
	instance: {
		publicUrl: "http://localhost:4321", // build-time constant
		locale: "en", // build-time constant; a locale of i18n/project.inlang
		timeZone: "America/Sao_Paulo", // build-time constant
		// Regex over the whole school id (e.g. "[0-9]{9}"); empty accepts any.
		schoolIdPattern: env("SCHOOL_ID_PATTERN", ""),
	},
	storage: {
		resourceRoot: env("RESOURCE_ROOT", "./storage/resources"),
		// symlink, hardlink or copy.
		attachmentLinkMode: env("ATTACHMENT_LINK_MODE", "symlink"),
		quota: {
			instructor: env("BLOB_QUOTA_INSTRUCTOR", "1gb"),
			student: env("BLOB_QUOTA_STUDENT", "200mb"),
		},
		repositoryRoot: env("REPOSITORY_ROOT", "./storage/repos"),
		autosaveRoot: env("AUTOSAVE_ROOT", "./storage/autosaves"),
		assignment: {
			maxRepoBytes: env("ASSIGNMENT_MAX_REPO", "50mb"),
			maxFileBytes: env("ASSIGNMENT_MAX_FILE", "10mb"),
		},
	},
	components: {
		// Builds of interactive components need `elm` 0.19.2 and `bwrap`.
		enabled: true,
		elm: env("ELM_BIN", "elm"),
		elmHome: env("ELM_HOME_DIR", "./storage/elm-home"),
		timeoutMs: env("COMPONENTS_TIMEOUT_MS", "120000"),
		memory: env("COMPONENTS_MEMORY", "1gb"),
		concurrency: env("COMPONENTS_CONCURRENCY", "1"),
		// false runs builds without bubblewrap: for development only.
		sandbox: true,
	},
	exam: {
		// Milliseconds a typed answer may wait to be saved while the student keeps typing.
		autosaveIntervalMs: env("EXAM_AUTOSAVE_INTERVAL_MS", "30000"),
	},
	runner: {
		// build-time constant. Null: in development, publicUrl on the other
		// loopback name (localhost <-> 127.0.0.1); in production, no code runner.
		origin: null,
		// build-time constant. Without this key, defaultRunners(): Python,
		// JavaScript and TypeScript.
		languages: [...defaultRunners(), lua(), prolog(), elm(), scheme()],
	},
});
