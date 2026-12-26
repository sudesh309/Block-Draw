import type { DependencyTrace } from "../../model/graph";
import { storyMarkdown, tellStory, type StoryStep } from "../../model/story";
import { isBlock, type DrawElement } from "../../model/types";
import { unionBounds } from "../../geometry/geom";
import { shortcut } from "../commands";
import { clearEl, el } from "../dom";
import type { Editor } from "../Editor";
import { besidePanels, iconButton } from "./controls";
import { StudyView } from "./StudyView";

/** Explains the drawing one block at a time, in plain sentences, and highlights what each step is about. */
export class ExplainPanel {
	readonly el: HTMLDivElement;
	readonly study: StudyView;
	private readonly list: HTMLOListElement;
	private readonly back: HTMLButtonElement;
	private readonly next: HTMLButtonElement;
	private seen: readonly DrawElement[] | null = null;
	private steps: StoryStep[] = [];
	private at = -1;

	constructor(private readonly ed: Editor) {
		this.study = new StudyView(ed);
		this.el = el("div", "bd-explain-panel bd-panel", ed.root);
		this.el.tabIndex = -1;
		const head = el("div", "bd-panel-head", this.el);
		el("div", "bd-panel-title", head, "Explain");
		iconButton(head, "copy-text", "Copy as a list for a note", () => void this.copy());
		iconButton(head, "close", `Close — ${shortcut("explain")}`, () => this.toggle(false));
		const views = el("div", "bd-graph-actions bd-explain-views", this.el);
		const button = (parent: HTMLElement, text: string, title: string, run: () => void) => {
			const b = el("button", "bd-graph-button", parent, text);
			b.type = "button";
			b.title = title;
			ed.listen(b, "click", run);
			return b;
		};
		button(views, "Big picture", `Each frame as one block — ${shortcut("big-picture")}`, () => this.study.bigPicture());
		button(views, "Test yourself", `Find the blocks by name — ${shortcut("quiz")}`, () => this.study.quiz());
		this.list = el("ol", "bd-explain-steps", this.el);
		const nav = el("div", "bd-graph-actions bd-explain-nav", this.el);
		this.back = button(nav, "← Back", "Previous step — ←", () => this.go(this.at - 1));
		this.next = button(nav, "Next →", "Next step — →", () => this.go(this.at + 1));
		ed.listen(this.el, "pointerdown", (e) => e.stopPropagation());
		ed.listen(this.el, "keydown", (e) => {
			const key = (e as KeyboardEvent).key;
			const step = key === "ArrowRight" || key === "ArrowDown" ? 1 : key === "ArrowLeft" || key === "ArrowUp" ? -1 : 0;
			if (step) this.go(this.at + step);
			else if (key !== "Escape" || !this.clearHighlight()) return; // the editor's shortcuts work here too
			e.preventDefault();
			e.stopPropagation();
		});
	}

	isOpen(): boolean {
		return this.el.classList.contains("is-open");
	}

	toggle(open = !this.isOpen()): void {
		if (open === this.isOpen()) return;
		if (open) this.ed.toolbar.text.toggle(false);
		besidePanels(this.ed, () => this.el.classList.toggle("is-open", open));
		this.seen = null;
		this.at = -1;
		if (open) {
			this.update();
			this.el.focus({ preventScroll: true });
		} else this.ed.root.focus({ preventScroll: true });
		this.ed.requestRender();
	}

	trace(): DependencyTrace | null {
		const s = this.isOpen() ? this.steps[this.at] : undefined;
		if (!s) return null;
		const nodes = new Set([...s.nodes].filter((id) => id !== s.id && isBlock(this.ed.byId.get(id))));
		return { rootId: s.id, upstream: new Set(), downstream: nodes, connectors: s.edges, label: `${this.at + 1} of ${this.steps.length}: ${s.title}` };
	}

	clearHighlight(): boolean {
		if (this.at < 0 || !this.isOpen()) return false;
		this.at = -1;
		this.mark();
		return true;
	}

	private go(to: number): void {
		if (to < 0 || to >= this.steps.length) return;
		this.at = to;
		const { ed } = this;
		if (ed.traceRootId) ed.clearTrace();
		const blocks = [...this.steps[to].nodes].map((id) => ed.byId.get(id)).filter(isBlock);
		const b = unionBounds(blocks);
		// a drawing that is readable as it stands keeps still; the eye follows better than when everything moves
		if (b && (ed.vp.zoom < 0.5 || !ed.view.shows(b, ed.vp))) ed.view.zoomToBounds(b, { padding: { top: 90, bottom: 90, left: 48, right: 48 + ed.view.covered }, maxZoom: 1 });
		this.mark();
		this.list.children[to]?.scrollIntoView({ block: "nearest" });
		this.el.focus({ preventScroll: true });
	}

	private mark(): void {
		[...this.list.children].forEach((li, i) => {
			li.classList.toggle("is-active", i === this.at);
			if (i === this.at) li.setAttribute("aria-current", "step");
			else li.removeAttribute("aria-current");
		});
		this.back.disabled = this.at <= 0;
		this.next.disabled = this.at >= this.steps.length - 1;
		this.ed.requestRender();
	}

	update(): void {
		const { ed } = this;
		if (!this.isOpen() || this.seen === ed.elements || ed.pointer.isBusy()) return;
		this.seen = ed.elements;
		const id = this.steps[this.at]?.id;
		this.steps = tellStory(ed.elements);
		this.at = this.at < 0 ? -1 : this.steps.findIndex((s) => s.id === id);
		clearEl(this.list);
		this.steps.forEach((s, i) => {
			const li = el("li", "bd-explain-step", this.list);
			el("div", "bd-explain-title", li, s.title);
			for (const line of s.sentences) el("div", "bd-explain-line", li, line);
			li.addEventListener("click", () => this.go(i));
		});
		if (!this.steps.length) el("li", "bd-explain-empty", this.list, "Draw some blocks and connect them. They are explained here, in the order of the arrows.");
		this.mark();
	}

	private async copy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(storyMarkdown(tellStory(this.ed.elements)));
			this.ed.host.notice("Explanation copied: paste it into a note.");
		} catch {
			this.ed.host.notice("The clipboard is not available.");
		}
	}
}
