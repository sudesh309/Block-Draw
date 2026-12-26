import { parseDiagramText } from "../../model/diagramText";
import { buildDiagram, type Built } from "../../model/diagramBuild";
import { writeDiagram } from "../../model/diagramWrite";
import { isBlock, isConnector, type DrawElement } from "../../model/types";
import { DRAWN } from "../blocks";
import { shortcut } from "../commands";
import { clearEl, el } from "../dom";
import type { Editor } from "../Editor";
import { readPastedDiagram } from "../pasteDiagram";
import { iconButton } from "./controls";

/** Typing pauses this long before the drawing follows. */
const PAUSE = 400;

let panels = 0;

const EXAMPLE = `frame Placing an order
  Shop website [Next.js] -> Order service [Go]: checkout
  Order service -> Orders [PostgreSQL] (database)

Order service: owner = Orders team`;

const CHEATSHEET: [string, string][] = [
	["A -> B: label", "a link; also <->, --, ..> (dashed) and ~> (moving)"],
	["A -> B, C -> D", "several links at once"],
	["Orders [PostgreSQL] (database)", "a type and a shape: decision, ellipse, rectangle, hexagon, input, text"],
	["frame Payment", "a frame; indent the lines that belong in it"],
	["Orders: Keeps every order", "a description"],
	["Orders: owner = Ana, color = green", "properties; also link, comment, shape"],
	["db = Order database", "a short name to use in other lines"],
	["layout down", "arrange everything (or: layout right)"],
	["theme minimal", "also 3d, futuristic, classic"],
];

/**
 * The drawing as text, both ways: typing changes the drawing after a pause, and changes on the
 * canvas rewrite the text. While someone types, every version of the text is applied to the drawing
 * as it was when they started, so a half-typed or cut line does not cost a block its place or picture.
 */
export class TextPanel {
	readonly el: HTMLDivElement;
	private readonly area: HTMLTextAreaElement;
	private readonly status: HTMLDivElement;
	/** The drawing the text is applied to, and what each name in the text stands for in it. */
	private base: readonly DrawElement[] = [];
	private refs: ReadonlyMap<string, string> = new Map();
	/** The drawing as last shown or made by this panel, and its text: moving a block changes one but not the other. */
	private shown: readonly DrawElement[] | null = null;
	private canonical = "";
	private made: Built | null = null;
	private timer = 0;
	private applied = "";
	/** This typing already has its undo step. */
	private undoStep = false;

	constructor(private readonly ed: Editor) {
		this.el = el("div", "bd-text-panel bd-panel", ed.root);
		const head = el("div", "bd-panel-head", this.el);
		const title = el("div", "bd-panel-title", head, "Text");
		title.id = `bd-text-title-${++panels}`;
		iconButton(head, "close", `Close — ${shortcut("text")}`, () => this.toggle(false));
		this.area = el("textarea", "bd-input bd-text-source", this.el);
		this.area.spellcheck = false;
		this.area.placeholder = EXAMPLE;
		this.area.readOnly = ed.options.readOnly;
		// not aria-label: Obsidian shows that as a tooltip over the panel
		this.area.setAttribute("aria-labelledby", title.id);
		this.status = el("div", "bd-text-status", this.el);
		this.status.setAttribute("role", "status");
		const help = el("details", "bd-text-help", this.el);
		el("summary", "", help, "What you can write");
		const list = el("dl", "", help);
		for (const [code, what] of CHEATSHEET) {
			el("dt", "", list, code);
			el("dd", "", list, what);
		}
		ed.listen(this.el, "pointerdown", (e) => e.stopPropagation());
		ed.listen(this.area, "keydown", (e) => this.onKey(e as KeyboardEvent));
		ed.listen(this.area, "input", () => {
			window.clearTimeout(this.timer);
			this.timer = window.setTimeout(() => this.apply(), PAUSE);
		});
		ed.listen(this.area, "paste", (e) => this.onPaste(e as ClipboardEvent));
		ed.listen(this.area, "blur", () => {
			this.apply();
			this.rebase();
		});
	}

	isOpen(): boolean {
		return this.el.classList.contains("is-open");
	}

	toggle(open = !this.isOpen()): void {
		if (open === this.isOpen()) return;
		if (!open) this.apply();
		const wasFitted = this.ed.elements.length > 0 && this.ed.view.isFitted();
		this.el.classList.toggle("is-open", open);
		// "Zoom to fit" uses the space beside the panel, unless the panel leaves hardly any.
		const width = open ? this.el.offsetWidth + 10 : 0;
		this.ed.view.covered = width < this.ed.view.viewSize().width / 2 ? width : 0;
		if (wasFitted) this.ed.zoomToFit({ animate: true });
		this.shown = null;
		if (open) {
			this.update();
			this.area.focus({ preventScroll: true });
			this.area.setSelectionRange(0, 0);
		} else this.ed.root.focus({ preventScroll: true });
		this.ed.requestRender();
	}

	/** Follows the drawing: a change that does not show in the text (a move, a color) leaves the text as typed. */
	update(): void {
		const now = this.ed.elements;
		if (!this.isOpen() || this.shown === now || this.ed.pointer.isBusy()) return;
		const first = this.shown === null;
		this.shown = now;
		const written = writeDiagram(now);
		if (!first && written.text === this.canonical) {
			if (this.made) this.refs = this.made.refs;
			this.made = null;
			this.base = now;
			this.undoStep = false;
			return;
		}
		window.clearTimeout(this.timer);
		this.canonical = written.text;
		this.refs = written.refs;
		this.base = now;
		this.made = null;
		this.undoStep = false;
		this.applied = written.text;
		const { scrollTop, selectionStart } = this.area;
		this.area.value = written.text;
		this.area.setSelectionRange(selectionStart, selectionStart);
		this.area.scrollTop = scrollTop;
		this.report([]);
	}

	/** Makes the drawing what the text says. Text with a mistake in it waits until the mistake is gone. */
	private apply(): void {
		window.clearTimeout(this.timer);
		const { ed } = this;
		if (ed.destroyed) return;
		this.update();
		const text = this.area.value;
		if (text === this.applied || ed.options.readOnly || !this.isOpen() || ed.pointer.isBusy() || this.shown !== ed.elements) return;
		this.applied = text;
		const diagram = parseDiagramText(text);
		if (diagram.problems.length) {
			this.report(diagram.problems.map((p) => `Line ${p.line}: ${p.text}`));
			return;
		}
		this.made = buildDiagram(diagram, { existing: this.base, refs: this.refs, newIds: this.made?.refs, ...DRAWN });
		const follow = !ed.elements.length || ed.view.isFitted();
		this.shown = this.made.elements;
		this.canonical = writeDiagram(this.made.elements).text;
		ed.commit(this.made.elements, { skipHistory: this.undoStep });
		this.shown = ed.elements;
		this.undoStep = true;
		this.report([]);
		if (follow) ed.zoomToFit({ animate: true });
	}

	/** Typing is over: the next typing starts from the drawing as it is now, with an undo step of its own. */
	private rebase(): void {
		if (!this.made || this.shown !== this.ed.elements) return;
		this.base = this.made.elements;
		this.refs = this.made.refs;
		this.made = null;
		this.undoStep = false;
	}

	private report(problems: string[]): void {
		clearEl(this.status);
		this.status.classList.toggle("is-problem", problems.length > 0);
		if (!problems.length) {
			const blocks = this.ed.elements.filter(isBlock).length;
			const links = this.ed.elements.filter(isConnector).length;
			this.status.textContent = `${blocks} ${blocks === 1 ? "block" : "blocks"} · ${links} ${links === 1 ? "link" : "links"}`;
			return;
		}
		for (const p of problems.slice(0, 4)) el("div", "", this.status, p);
		el("div", "bd-text-waiting", this.status, "The drawing waits until this is fixed.");
	}

	private insert(text: string): void {
		const { area } = this;
		area.setRangeText(text, area.selectionStart, area.selectionEnd, "end");
		area.dispatchEvent(new Event("input", { bubbles: true }));
	}

	private onKey(e: KeyboardEvent): void {
		e.stopPropagation();
		if (e.isComposing) return;
		if (e.key === "Escape") {
			this.ed.root.focus({ preventScroll: true });
			e.preventDefault();
		} else if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !this.area.readOnly) {
			// The next line starts where this one does; the line after "frame …" starts inside it.
			const line = this.area.value.slice(0, this.area.selectionStart).split("\n").pop() ?? "";
			const indent = (/^\s*/.exec(line)?.[0] ?? "") + (/^\s*frame\s+\S/.test(line) ? "  " : "");
			if (!indent || !line.trim()) return;
			e.preventDefault();
			this.insert(`\n${indent}`);
		}
	}

	/** A pasted Mermaid flowchart, or a `blockdraw` block from a note, arrives as Block Draw's own text. */
	private onPaste(e: ClipboardEvent): void {
		const found = readPastedDiagram(e.clipboardData?.getData("text/plain") ?? "");
		if (!found || this.area.readOnly) return;
		e.preventDefault();
		const { elements } = buildDiagram(found);
		const layout = found.layout && !this.area.value.trim() ? `layout ${found.layout}\n\n` : "";
		this.insert(layout + writeDiagram(elements, { colors: true }).text);
		if (found.problems.length) this.ed.host.notice(`${found.problems.length} lines of the pasted diagram could not be read: ${found.problems[0].text}`);
	}
}
