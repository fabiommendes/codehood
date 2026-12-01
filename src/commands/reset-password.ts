import { password as passwordPrompt } from "@inquirer/prompts";
import { Command } from "commander";
import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";

/** @model AuthLifecycle.ManageResetPassword */
export const resetPasswordCommand = new Command("reset-password")
	.description("Reset the password for a given user")
	.argument("<email>", "email address of the user")
	.action(async (email: string) => {
		const user = await db.user.findOne({ email }, FULL_ACCESS);
		if (!user) {
			console.error(`No user with email ${email}.`);
			process.exitCode = 1;
			return;
		}

		const password = await passwordPrompt({
			message: "New password:",
			mask: "*",
		});
		const confirmation = await passwordPrompt({
			message: "Confirm password:",
			mask: "*",
		});
		if (password !== confirmation) {
			console.error("Passwords do not match.");
			process.exitCode = 1;
			return;
		}

		// resetPassword, not updatePassword: the old password's sessions end too.
		await db.user.resetPassword(
			{ username: user.username, newPassword: password },
			FULL_ACCESS,
		);
		console.log(`Password updated for ${user.email}; sessions ended.`);
	});
