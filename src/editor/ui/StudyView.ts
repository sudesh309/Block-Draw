import { bigPicture } from "../../model/bigPicture";
import { frameChildren } from "../../model/ops";
import { MIN_QUIZ_BLOCKS, Quiz } from "../../model/quiz";
import { containsPoint } from "../../model/space";
import { blockName } from "../../model/story";
import { isBlock, isConnector, isFrame, type BlockElement, type DrawElement } from "../../model/types";
import { SCREEN_THEME } from "../../render/colors";
import { sceneToSvg } from "../../render/scene";
import { toDom } from "../../render/vnode";
import { DRAWN } from "../blocks";
import { clearEl, el, pointInSvg } from "../dom";
import type { Editor } from "../Editor";
import { iconButton } from "./controls";

/**
 * Another view of the drawing laid over the canvas: the big picture (each frame as one block) or the
 * quiz (find the blocks by name). It only shows; the drawing itself is never changed.
 */
export class StudyView {
	readonly el: HTMLDivElement;
	private readonly line: HTMLDivElement;
	private readonly stage: HTMLDivElement;
	private readonly actions: HTMLDivElement;
	private shown: readonly DrawElement[] = [];
	private onBlock: ((b: BlockElement) => void) | null = null;

	constructor(private readonly ed: Editor) {
		this.el = el("div", "bd-study", ed.root);
		this.el.tabIndex = -1;
		const head = el("div", "bd-study-head", this.el);
		this.line = el("div", "bd-study-line", head);
		this.line.setAttribute("role", "status");
		this.actions = el("div", "bd-study-actions", head);
		iconButton(head, "close", "Close — Esc", () => this.close());
		this.stage = el("div", "bd-study-stage", this.el);
		for (const type of ["pointerdown", "wheel", "dblclick", "contextmenu"]) ed.listen(this.el, type, (e) => e.stopPropagation());
		ed.listen(this.el, "keydown", (e) => {
			e.stopPropagation(); // no editing behind this view
			if ((e as KeyboardEvent).key === "Escape") this.close();
		});
		ed.listen(this.stage, "click", (e) => {
			const b = this.under(e as MouseEvent);
			if (b) this.onBlock?.(b);
		});
		ed.listen(this.stage, "mousemove", (e) => this.stage.classList.toggle("is-link", !!this.onBlock && !!this.under(e as MouseEvent)));
	}

	isOpen(): boolean {
		return this.el.classList.contains("is-open");
	}

	close(): void {
		this.el.classList.remove("is-open");
		clearEl(this.stage);
		this.ed.root.focus({ preventScroll: true });
	}

	private under(e: MouseEvent): BlockElement | undefined {
		const svg = this.stage.querySelector("svg");
		const p = svg && pointInSvg(svg, e);
		return p ? this.shown.filter(isBlock).reverse().find((b) => containsPoint(b, p)) : undefined;
	}

	private show(elements: readonly DrawElement[], onBlock: ((b: BlockElement) => void) | null): void {
		this.shown = elements;
		this.onBlock = onBlock;
		clearEl(this.stage);
		const { node, width, height } = sceneToSvg(elements, { theme: SCREEN_THEME, background: false, padding: 40 });
		const svg = toDom(node) as SVGSVGElement;
		svg.removeAttribute("width");
		svg.removeAttribute("height");
		// no larger than on the canvas at 125%
		svg.style.maxWidth = `min(100%, ${Math.ceil(width * 1.25)}px)`;
		svg.style.maxHeight = `min(100%, ${Math.ceil(height * 1.25)}px)`;
		this.stage.appendChild(svg);
		if (this.isOpen()) return;
		this.el.classList.add("is-open");
		this.el.focus({ preventScroll: true });
	}

	private say(strong: string, rest: string): void {
		clearEl(this.line);
		el("strong", "", this.line, strong);
		this.line.append(` ${rest}`);
	}

	private button(text: string, run: () => void): void {
		const b = el("button", "", this.actions, text);
		b.type = "button";
		b.addEventListener("click", () => {
			run();
			this.el.focus({ preventScroll: true });
		});
	}

	bigPicture(): void {
		this.ed.textEditor.commit();
		const elements = bigPicture(this.ed.elements, DRAWN);
		if (!elements) {
			this.ed.host.notice("The big picture shows each frame as one block. Put some blocks in frames first.");
			return;
		}
		clearEl(this.actions);
		this.say("The big picture.", "Click a part to see what is in it.");
		this.show(elements, (b) => {
			const target = this.ed.byId.get(b.id);
			this.close();
			if (target && !isConnector(target)) this.ed.view.zoomToBounds(target, { maxZoom: 1.25 });
		});
	}

	/** Asks for the blocks of the selected frame, or of the whole drawing. */
	quiz(): void {
		const ed = this.ed;
		ed.textEditor.commit();
		const only = ed.selection.size === 1 ? ed.byId.get([...ed.selection][0]) : undefined;
		let elements = ed.elements;
		if (isFrame(only)) {
			const ids = new Set(frameChildren(elements, only.id).map((b) => b.id));
			elements = elements.filter((e) => e === only || (isConnector(e) ? ids.has(e.from.id) && ids.has(e.to.id) : ids.has(e.id)));
		}
		this.ask(elements, new Quiz(elements));
	}

	private ask(elements: readonly DrawElement[], quiz: Quiz): void {
		if (quiz.total === 0 || new Quiz(elements).total < MIN_QUIZ_BLOCKS) {
			this.ed.host.notice(`A test needs at least ${MIN_QUIZ_BLOCKS} blocks with names.`);
			return;
		}
		const turn = (before: string) => {
			const now = quiz.current();
			clearEl(this.actions);
			if (!now) {
				const missed = new Set(quiz.missedIds());
				this.say(missed.size ? `${before}You found ${quiz.total - missed.size} of ${quiz.total} at the first try.` : `${before}You found all ${quiz.total} at the first try.`, missed.size ? "The orange ones are worth another look." : "");
				if (missed.size) this.button("Only the orange ones", () => this.ask(elements, new Quiz(elements, missed)));
				this.button("Start again", () => this.ask(elements, new Quiz(elements)));
				this.show(quiz.view(), null);
				return;
			}
			this.say(`${before}Where is ${blockName(now)}?`, `${quiz.answered() + 1} of ${quiz.total}`);
			this.button("Give me a clue", () => this.say(`Where is ${blockName(now)}?`, quiz.clue()));
			this.show(quiz.view(), (b) => {
				const result = quiz.answer(b.id);
				if (result === "right") turn("Yes. ");
				else if (result === "shown") turn(`${blockName(now)} is now orange. `);
				else if (result === "wrong") this.say(`Not that one. Where is ${blockName(now)}?`, quiz.clue());
			});
		};
		turn("");
	}
}
