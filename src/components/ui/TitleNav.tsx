/**
 * The title of a page that steps through a sequence (students of an exam,
 * questions to grade): arrows to the previous and the next item around the
 * heading, and the page's actions at its right.
 *
 * Each arrow is a link when given a URL and a button when given a function,
 * so it renders on the server from Astro (`<TitleNav onNext={href}>`, title
 * in the default slot, actions in `slot="actions"`) and works inside an island.
 * On wide screens the previous arrow hangs in the margin, so the title lines
 * up with the content below it.
 */
import { type JSX, Show } from "solid-js";
import Link from "@/components/ui/Link";
import type { LinkTarget } from "@/urls";

/// Where an arrow leads: a URL of the registry, or what to do on click.
export type TitleNavTarget = LinkTarget | (() => void);

export interface TitleNavProps {
	/// The heading's content.
	children: JSX.Element;
	/// The previous item; no arrow when absent.
	onPrevious?: TitleNavTarget | undefined;
	/// The next item; no arrow when absent.
	onNext?: TitleNavTarget | undefined;
	/// Accessible names of the arrows, e.g. "Previous student".
	previousLabel: string;
	nextLabel: string;
	/// Buttons and other actions, at the right of the title.
	actions?: JSX.Element;
	class?: string;
}

/** A page title with arrows to the neighbouring items and optional actions. */
export default function TitleNav(props: TitleNavProps): JSX.Element {
	return (
		<div
			class={`flex flex-wrap items-center justify-between gap-2 ${props.class ?? ""}`}
			data-title-nav
		>
			<div class="relative flex min-w-0 items-center gap-1">
				<Arrow
					target={props.onPrevious}
					label={props.previousLabel}
					direction="previous"
				/>
				<h2 class="page-subheader">{props.children}</h2>
				<Arrow target={props.onNext} label={props.nextLabel} direction="next" />
			</div>
			<Show when={props.actions}>
				<div class="flex flex-wrap items-center gap-2" data-title-actions>
					{props.actions}
				</div>
			</Show>
		</div>
	);
}

/// The left and right chevrons, in the stroke style of the grading icons.
const CHEVRONS = { previous: "m15 5-7 7 7 7", next: "m9 5 7 7-7 7" };

function Arrow(props: {
	target: TitleNavTarget | undefined;
	label: string;
	direction: "previous" | "next";
}): JSX.Element {
	const place =
		props.direction === "previous" ? "lg:absolute lg:right-full lg:mr-1" : "";
	const style = `btn btn-ghost btn-sm btn-square text-base-content/60 ${place}`;
	const icon = (
		<svg
			viewBox="0 0 24 24"
			class="size-4 fill-none stroke-current stroke-[1.5]"
			aria-hidden="true"
		>
			<path d={CHEVRONS[props.direction]} />
		</svg>
	);
	const target = props.target;
	if (target === undefined) {
		// Keeps the title in place when only the other arrow exists.
		return props.direction === "previous" ? (
			<span class={`${style} invisible`} aria-hidden="true" />
		) : null;
	}
	return typeof target !== "function" ? (
		<Link
			href={target}
			class={style}
			aria-label={props.label}
			title={props.label}
			data-action={props.direction}
		>
			{icon}
		</Link>
	) : (
		<button
			type="button"
			class={style}
			aria-label={props.label}
			title={props.label}
			data-action={props.direction}
			onClick={target}
		>
			{icon}
		</button>
	);
}
