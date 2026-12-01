/**
 * The code editor of the runner widget: CodeMirror 6 with the VS Code keymap
 * and the site's code themes (the ones of the read-only view), behind a
 * small interface.
 *
 * Everything from CodeMirror is loaded with dynamic `import()` inside
 * `createEditor`; no other module imports it, so a page with a list of
 * snippets downloads none of it until an editor is focused.
 */

import type { LanguageId } from "@codehood/runner/protocol";
import type { AnnotationType, Extension, Transaction } from "@codemirror/state";
import { runnerInfo } from "@/runner/languages";

/** What the widget needs from an editor. */
export interface RunnerEditor {
	/** The current source. */
	getCode(): string;

	/** Replaces the whole source without calling `onChange`. */
	setCode(code: string): void;

	/** Makes the editor read-only (still focusable and selectable) or writable. */
	setReadOnly(readOnly: boolean): void;

	/**
	 * Shades the range `from`..`to` of the source as inserted, shows `removed` struck out at `from`, and scrolls to it; `null` clears both.
	 */
	setHighlight(
		range: { from: number; to: number; removed?: string } | null,
	): void;

	/** Underlines each problem at its place, replacing the previous ones; `[]` clears them. */
	showDiagnostics(diagnostics: readonly EditorDiagnostic[]): void;

	focus(): void;
	destroy(): void;
}

/// A problem in the source: 1-based `line`, 0-based `column`.
export interface EditorDiagnostic {
	line: number;
	column: number;
	message: string;
}

export interface CreateEditorOptions {
	parent: HTMLElement;
	doc: string;
	language: LanguageId;
	readOnly: boolean;
	/// Accessible name of the editor.
	label: string;
	/// Description announced with the editor: how Tab works and how to leave.
	tabHint: string;
	/// Called with the full source after each edit, and the CodeMirror user event behind it when there is a single one (`input.paste`, `undo`, ...).
	onChange(code: string, userEvent?: string): void;
	/// Called by Ctrl/Cmd+Enter.
	onRun(): void;
	/// Called each time the editor receives focus.
	onFocus(): void;
}

/// Columns of one level of indentation, in every language.
const INDENT_WIDTH = 4;

/// Gives each editor's hint element its own id.
let hints = 0;

/**
 * Creates the editor in `options.parent`.
 *
 * Ctrl/Cmd+Enter calls `onRun`; it is bound with `Prec.highest` so the VS
 * Code keymap cannot take it first.
 */
export async function createEditor(
	options: CreateEditorOptions,
): Promise<RunnerEditor> {
	const loadSupport = runnerInfo(options.language)?.editor;
	const [
		state,
		view,
		commands,
		language,
		vscode,
		lint,
		autocomplete,
		search,
		colors,
		support,
	] = await Promise.all([
		import("@codemirror/state"),
		import("@codemirror/view"),
		import("@codemirror/commands"),
		import("@codemirror/language"),
		import("@replit/codemirror-vscode-keymap"),
		import("@codemirror/lint"),
		import("@codemirror/autocomplete"),
		import("@codemirror/search"),
		import("./shiki-highlight").then((shiki) =>
			shiki.shikiHighlighting(options.language),
		),
		// The plugin's language support: indentation, brackets, folding.
		loadSupport
			? loadSupport().then(
					(module) => module.default() as Extension | Promise<Extension>,
				)
			: [],
	]);
	const { Compartment, EditorState, Prec, StateEffect, StateField } = state;
	const {
		Decoration,
		WidgetType,
		EditorView,
		keymap,
		crosshairCursor,
		drawSelection,
		dropCursor,
		highlightActiveLine,
		highlightSpecialChars,
		lineNumbers,
		rectangularSelection,
	} = view;

	/// Tab without a selection, as in VS Code: spaces up to the next tab stop.
	const insertSpaces = (target: InstanceType<typeof EditorView>): boolean => {
		const { state: current } = target;
		if (current.readOnly) return false;
		target.dispatch(
			current.update(
				current.changeByRange((range) => {
					const column = range.head - current.doc.lineAt(range.head).from;
					const spaces = " ".repeat(INDENT_WIDTH - (column % INDENT_WIDTH));
					return {
						changes: { from: range.head, insert: spaces },
						range: state.EditorSelection.cursor(range.head + spaces.length),
					};
				}),
				{ scrollIntoView: true, userEvent: "input.indent" },
			),
		);
		return true;
	};

	/// Marks changes made by `setCode`, which do not reach `onChange`.
	const external = state.Annotation.define<boolean>();
	const readOnly = new Compartment();
	/// The range `setHighlight` shades, kept in place as the source changes.
	const setMark = StateEffect.define<{
		from: number;
		to: number;
		removed?: string;
	} | null>();
	const shade = Decoration.mark({ class: "cm-replay-mark" });
	/// Text the shaded change took out, shown struck out where it was.
	class Removed extends WidgetType {
		constructor(readonly text: string) {
			super();
		}
		override eq(other: Removed) {
			return other.text === this.text;
		}
		toDOM() {
			const element = document.createElement("del");
			element.className = "cm-replay-removed";
			element.textContent = this.text;
			return element;
		}
	}
	const marked = StateField.define({
		create: () => Decoration.none,
		update(marks, transaction) {
			let next = marks.map(transaction.changes);
			for (const effect of transaction.effects) {
				if (!effect.is(setMark)) continue;
				const range = effect.value;
				const ranges = [];
				if (range?.removed) {
					ranges.push(
						Decoration.widget({
							widget: new Removed(range.removed),
							side: -1,
						}).range(range.from),
					);
				}
				if (range && range.to > range.from) {
					ranges.push(shade.range(range.from, range.to));
				}
				next = Decoration.set(ranges);
			}
			return next;
		},
		provide: (field) => EditorView.decorations.from(field),
	});
	const readOnlyExtensions = (value: boolean) => [
		EditorState.readOnly.of(value),
		EditorView.contentAttributes.of({ "aria-readonly": String(value) }),
	];

	// The colors are the `--code-*` properties of the site's code themes
	// (`CODE_THEME_CSS`), so the editor follows the site's theme toggle.
	const theme = EditorView.theme({
		"&": {
			backgroundColor: "var(--code-bg)",
			color: "var(--code-fg)",
			fontSize: "var(--code-font-size)",
		},
		".cm-scroller": {
			fontFamily: "inherit",
			lineHeight: "1.25rem",
			overflow: "auto",
		},
		".cm-content": { caretColor: "var(--code-fg)", padding: "0.5rem 0" },
		".cm-line": { padding: "0 0.75rem" },
		// The focus ring is drawn by the widget, above the sticky gutter.
		"&.cm-focused": { outline: "none" },
		".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--code-fg)" },
		".cm-activeLine": { backgroundColor: "var(--code-active-line)" },
		"&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
			{ backgroundColor: "var(--code-selection)" },
		".cm-gutters": {
			backgroundColor: "var(--code-bg)",
			color: "var(--code-muted)",
			border: "none",
		},
		".cm-activeLineGutter": {
			backgroundColor: "transparent",
			color: "var(--code-fg)",
		},
		".cm-panels": {
			backgroundColor: "var(--code-panel)",
			color: "var(--code-fg)",
		},
		".cm-tooltip": {
			backgroundColor: "var(--code-panel)",
			color: "var(--code-fg)",
			border: "1px solid var(--code-border)",
		},
		".cm-diagnostic": { fontFamily: "inherit", whiteSpace: "pre-wrap" },
		".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
			backgroundColor: "var(--code-selection)",
			outline: "1px solid var(--code-muted)",
		},
		".cm-selectionMatch": { backgroundColor: "var(--code-active-line)" },
		".cm-replay-mark": {
			backgroundColor:
				"color-mix(in oklab, var(--color-success) 28%, transparent)",
		},
		".cm-replay-removed": {
			backgroundColor:
				"color-mix(in oklab, var(--color-error) 22%, transparent)",
			color: "var(--code-muted)",
			textDecoration: "line-through",
			whiteSpace: "pre-wrap",
		},
		// Fixed width: the static view reserves the same space (`[data-line-numbers]`).
		".cm-foldGutter": { width: "16px" },
		".cm-foldGutter .cm-gutterElement": {
			padding: "0",
			textAlign: "center",
			cursor: "pointer",
		},
		".cm-foldPlaceholder": {
			backgroundColor: "var(--code-panel)",
			color: "var(--code-muted)",
			border: "1px solid var(--code-border)",
		},
		".cm-panel.cm-search": { fontFamily: "inherit", padding: "0.25rem 0.5rem" },
		".cm-panel.cm-search input, .cm-panel.cm-search button": {
			color: "inherit",
			backgroundColor: "var(--code-bg)",
			border: "1px solid var(--code-border)",
			borderRadius: "0.25rem",
			backgroundImage: "none",
		},
		".cm-searchMatch": { backgroundColor: "var(--code-active-line)" },
		".cm-searchMatch-selected": { backgroundColor: "var(--code-selection)" },
		".cm-tooltip-autocomplete > ul": { fontFamily: "inherit" },
		".cm-tooltip-autocomplete > ul > li[aria-selected]": {
			backgroundColor: "var(--code-selection)",
			color: "var(--code-fg)",
		},
	});

	const hintId = `runner-editor-hint-${++hints}`;
	const hint = document.createElement("span");
	hint.id = hintId;
	hint.className = "sr-only";
	hint.textContent = options.tabHint;
	options.parent.append(hint);

	const editor = new EditorView({
		parent: options.parent,
		state: EditorState.create({
			doc: options.doc,
			extensions: [
				Prec.highest(
					keymap.of([
						{
							key: "Mod-Enter",
							run: () => {
								options.onRun();
								return true;
							},
						},
					]),
				),
				keymap.of([
					{
						key: "Tab",
						// With the completion list open, Tab accepts or does nothing: right
						// after the list opens CodeMirror refuses to accept, and spaces
						// typed then would be a surprise.
						run: (target) => {
							if (autocomplete.completionStatus(target.state) === "active") {
								autocomplete.acceptCompletion(target);
								return true;
							}
							return target.state.selection.ranges.some((range) => !range.empty)
								? commands.indentMore(target)
								: insertSpaces(target);
						},
						shift: commands.indentLess,
						preventDefault: true,
					},
				]),
				// Esc drops extra cursors and selections, as in VS Code; with a
				// single cursor it does nothing, so Esc then Tab still leaves.
				keymap.of([{ key: "Escape", run: commands.simplifySelection }]),
				keymap.of(vscode.vscodeKeymap),
				commands.history(),
				EditorState.allowMultipleSelections.of(true),
				EditorState.tabSize.of(INDENT_WIDTH),
				language.indentUnit.of(" ".repeat(INDENT_WIDTH)),
				drawSelection(),
				dropCursor(),
				rectangularSelection(),
				crosshairCursor(),
				highlightActiveLine(),
				highlightSpecialChars(),
				search.highlightSelectionMatches(),
				search.search({ top: true }),
				language.bracketMatching(),
				language.indentOnInput(),
				language.foldGutter(),
				autocomplete.closeBrackets(),
				autocomplete.autocompletion(),
				colors,
				theme,
				marked,
				support,
				readOnly.of(readOnlyExtensions(options.readOnly)),
				EditorView.contentAttributes.of({
					"aria-label": options.label,
					"aria-describedby": hintId,
				}),
				lineNumbers(),
				EditorView.updateListener.of((update) => {
					if (
						update.docChanged &&
						!update.transactions.some((t) => t.annotation(external))
					) {
						options.onChange(
							update.state.doc.toString(),
							userEventOf(update.transactions, state.Transaction.userEvent),
						);
					}
				}),
				EditorView.domEventHandlers({
					focus: () => {
						options.onFocus();
					},
				}),
			],
		}),
	});

	return {
		getCode: () => editor.state.doc.toString(),
		setCode(code) {
			editor.dispatch({
				changes: { from: 0, to: editor.state.doc.length, insert: code },
				annotations: external.of(true),
			});
			editor.dispatch(lint.setDiagnostics(editor.state, []));
		},
		setHighlight(range) {
			const length = editor.state.doc.length;
			const clamped = range && {
				from: Math.min(range.from, length),
				to: Math.min(range.to, length),
				...(range.removed !== undefined && { removed: range.removed }),
			};
			editor.dispatch({
				effects: [
					setMark.of(clamped),
					...(clamped
						? [EditorView.scrollIntoView(clamped.from, { y: "nearest" })]
						: []),
				],
			});
		},
		setReadOnly(value) {
			editor.dispatch({
				effects: readOnly.reconfigure(readOnlyExtensions(value)),
			});
		},
		showDiagnostics(diagnostics) {
			const { doc } = editor.state;
			const marks = diagnostics
				.filter((d) => d.line <= doc.lines)
				.map((d) => {
					const line = doc.line(d.line);
					const from = Math.min(line.from + d.column, line.to);
					// One character, so a mark at the end of a line stays visible.
					return {
						from,
						to: Math.min(from + 1, line.to),
						severity: "error" as const,
						message: d.message,
					};
				});
			editor.dispatch(lint.setDiagnostics(editor.state, marks));
		},
		focus() {
			editor.focus();
		},
		destroy() {
			editor.destroy();
			hint.remove();
		},
	};
}

/// The user event shared by every transaction that changed the document, or undefined when there is none or they differ; never throws.
function userEventOf(
	transactions: readonly Transaction[],
	annotation: AnnotationType<string>,
): string | undefined {
	try {
		const events = new Set(
			transactions
				.filter((transaction) => transaction.docChanged)
				.map((transaction) => transaction.annotation(annotation)),
		);
		return events.size === 1 ? [...events][0] : undefined;
	} catch {
		return undefined;
	}
}
