import { Command } from "commander";
import { FULL_ACCESS } from "@/auth/actor";
import { COMPONENTS } from "@/config/instance";
import { db } from "@/db";
import type { ServiceOpts } from "@/db/base-service";
import { setInstalledBuilder } from "@/db/services/component.service";
import {
	type BuildTools,
	builderVersion,
	type ComponentsConfig,
} from "@/services/component-build";
import { parseCourseSegment } from "@/urls";

/** What `manage components rebuild` prints and the exit code it ends with. */
export interface RebuildResult {
	output: string;
	exitCode: number;
}

/**
 * Queues again the failed builds of the installed builder, of one course or all.
 *
 * Fails, queuing nothing, when no builder is installed or `course` is malformed.
 *
 * @param settings the build settings and programs, which tests replace.
 */
export async function rebuildComponents(
	options: { course?: string },
	opts: ServiceOpts = FULL_ACCESS,
	settings: { config?: ComponentsConfig; tools?: BuildTools } = {},
): Promise<RebuildResult> {
	const config = settings.config ?? COMPONENTS;
	let course:
		| { discipline: string; instructor: string; edition: string }
		| undefined;
	if (options.course !== undefined) {
		const [discipline = "", rest = ""] = options.course.split("/");
		const segment = parseCourseSegment(rest);
		if (!discipline || !segment) {
			return {
				output: `"${options.course}" is not a course: expected <discipline>/<instructor>_<edition>.`,
				exitCode: 1,
			};
		}
		course = { discipline, ...segment };
	}
	const version = config.enabled
		? builderVersion(config, settings.tools)
		: null;
	if (version === null) {
		return {
			output:
				"The builder is not available: install codehood-components and the Elm compiler, and check components.enabled.",
			exitCode: 1,
		};
	}
	setInstalledBuilder(version);
	const queued = await db.componentBuild.requeueFailed(
		course ? { course } : {},
		opts,
	);
	return {
		output: `queued ${queued} build(s) again for ${version}`,
		exitCode: 0,
	};
}

const rebuildCommand = new Command("rebuild")
	.description(
		"Queue again the failed builds of the installed codehood-components, for one course or all",
	)
	.option("--course <course>", "e.g. cs101/ada_2026-2")
	.action(async (options: { course?: string }) => {
		try {
			const { output, exitCode } = await rebuildComponents(options);
			(exitCode === 0 ? console.log : console.error)(output);
			process.exitCode = exitCode;
		} catch (error) {
			console.error(error instanceof Error ? error.message : error);
			process.exitCode = 1;
		}
	});

export const componentsCommand = new Command("components")
	.description("Interactive components")
	.addCommand(rebuildCommand);
