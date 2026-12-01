import { actions } from "astro:actions";
import { type JSX, Show } from "solid-js";
import { createSchemaForm } from "@/components/form/create-schema-form";
import Field from "@/components/form/Field";
import FormAlert from "@/components/form/FormAlert";
import Alert from "@/components/ui/Alert";
import { rollCallOpen } from "@/core/schemas/roll-call";
import { m } from "@/i18n";
import { courseRoutes } from "@/urls";

export interface OpenRollCallDialogProps {
	/// The course's URL segments, as the roll call actions take them.
	discipline: string;
	course: string;
	/// The meeting's week and time slot slug.
	week: number;
	timeSlot: string;
	/// The opening button's text; "Roll call" by default.
	label?: string;
	/// Shown above the form, e.g. when the roll call would open outside the meeting.
	warning?: string | undefined;
	/// Whether the meeting is marked as a holiday, which the dialog warns about.
	holiday?: boolean;
}

/**
 * A "Roll call" button that opens a dialog to start the meeting's roll call.
 *
 * The dialog asks whether the roll call counts as an invite, opens it and
 * sends the instructor to its management page. A meeting marked as a holiday
 * gets a warning first, since the instructor may still open its roll call.
 */
export default function OpenRollCallDialog(
	props: OpenRollCallDialogProps,
): JSX.Element {
	let dialog: HTMLDialogElement | undefined;
	const form = createSchemaForm(rollCallOpen, {
		id: `open-roll-call-${props.discipline}-${props.course}-${props.week}-${props.timeSlot}`,
		action: actions.rollCall.open,
		hidden: {
			discipline: props.discipline,
			course: props.course,
			week: String(props.week),
			timeSlot: props.timeSlot,
		},
		onSuccess: () => {
			window.location.href = courseRoutes.rollCall({
				discipline: props.discipline,
				course: props.course,
				week: String(props.week),
				timeSlot: props.timeSlot,
			});
		},
	});

	return (
		<>
			<button
				type="button"
				class="btn btn-outline btn-sm"
				onClick={() => dialog?.showModal()}
			>
				{props.label ?? m.attendance_roll_call()}
			</button>
			<dialog ref={dialog} class="modal">
				<div class="modal-box">
					<h3 class="text-lg font-bold">{m.attendance_open_title()}</h3>
					<p class="mt-2 text-sm text-base-content/70">
						{m.attendance_open_body()}
					</p>
					<Show when={props.holiday}>
						<Alert variant="warning" class="mt-3">
							<span>{m.attendance_open_holiday()}</span>
						</Alert>
					</Show>
					<Show when={props.warning}>
						<Alert variant="warning" class="mt-3">
							<span>{props.warning}</span>
						</Alert>
					</Show>
					<form
						noValidate
						class="mt-4 flex flex-col gap-3"
						onSubmit={form.submit}
					>
						<FormAlert error={form.error()} />
						<Field {...form.field("actsAsInvite")} />
						<div class="modal-action">
							<button
								type="button"
								class="btn btn-ghost"
								disabled={form.busy()}
								onClick={() => dialog?.close()}
							>
								{m.attendance_cancel()}
							</button>
							<button
								type="submit"
								class="btn btn-primary"
								disabled={form.busy()}
							>
								{m.attendance_open_submit()}
							</button>
						</div>
					</form>
				</div>
				<form method="dialog" class="modal-backdrop">
					<button type="submit">{m.attendance_close_backdrop()}</button>
				</form>
			</dialog>
		</>
	);
}
