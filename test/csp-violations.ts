import type { BrowserContext } from "@playwright/test";

/// Name of the binding the page calls for every `securitypolicyviolation`.
const BINDING = "__reportCspViolation";

/// Violations seen since the last {@link takeCspViolations}. A worker runs one test at a time, so one list serves every context.
let violations: string[] = [];

const guarded = new WeakSet<BrowserContext>();

/// Runs in every frame before its own scripts: reports each violation to the binding.
function listen(binding: string): void {
	document.addEventListener("securitypolicyviolation", (event) => {
		// The runner frame has a policy of its own, set by the runner.
		if (location.pathname.startsWith("/runner/")) return;
		const report = (
			window as unknown as Record<string, (text: string) => void>
		)[binding];
		const source = event.sourceFile
			? ` from ${event.sourceFile}:${event.lineNumber}`
			: "";
		report?.(
			`${event.violatedDirective} blocked ${event.blockedURI || "inline"} on ${event.documentURI}${source}`,
		);
	});
}

/**
 * Makes `context` record every `securitypolicyviolation` of its pages and frames.
 *
 * Idempotent. The listener is installed before the page's own scripts, so a
 * violation during load is not missed.
 */
export async function watchCspViolations(
	context: BrowserContext,
): Promise<void> {
	if (guarded.has(context)) return;
	guarded.add(context);
	await context.exposeFunction(BINDING, (text: string) => {
		violations.push(text);
	});
	await context.addInitScript(listen, BINDING);
}

/// The violations recorded since the last call, which are then forgotten.
export function takeCspViolations(): string[] {
	const taken = violations;
	violations = [];
	return taken;
}
