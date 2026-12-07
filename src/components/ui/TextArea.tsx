import { createEffect, type JSX, splitProps } from "solid-js";

type Props = Omit<JSX.TextareaHTMLAttributes<HTMLTextAreaElement>, "value"> & {
	value: string;
};

/**
 * A `<textarea>` whose text follows `value`, also on an island rendered by the server.
 *
 * The server writes `value` as an attribute, which a textarea ignores, and hydration does not set the property: a
 * plain `<textarea value>` of an island starts empty. This one writes the property once the island runs.
 */
export default function TextArea(props: Props): JSX.Element {
	const [own, rest] = splitProps(props, ["value"]);
	let element: HTMLTextAreaElement | undefined;
	createEffect(() => {
		const text = own.value;
		if (element && element.value !== text) element.value = text;
	});
	return <textarea ref={element} {...rest} />;
}
