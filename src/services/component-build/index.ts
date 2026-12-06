/**
 * Builds interactive components with the `codehood-components` CLI, in a
 * fenced child process. Touches no database: callers queue and store.
 */

export { type BuildIndex, buildIndex } from "./artifact";
export { artifactContentType } from "./content-type";
export { type ElmHomeStatus, ensureElmRegistry } from "./elm-home";
export {
	type BuildCapabilities,
	type BuildJob,
	type BuildOutcome,
	buildCapabilities,
	builderVersion,
	runBuild,
} from "./run";
export { artifactHeaders } from "./serve";
export { type BuildTools, type ComponentsConfig, locateTools } from "./tools";
