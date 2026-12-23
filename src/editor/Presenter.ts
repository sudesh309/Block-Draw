import { pressedKey } from "../kernel/commands";
import { parseFrameLink } from "../model/links";
import type { DependencyTrace } from "../model/graph";
import { isBlock, isConnector, type Bounds } from "../model/types";
import { clearEl, el } from "./dom";
import type { Editor } from "./Editor";
import { chainBounds, presentSlides, type Slide } from "./presentSlides";
import { PresentStage } from "./presentStage";
import { buildPresentGuide } from "./ui/presentGuide";
import { fillPresentLegend } from "./ui/presentLegend";
import { iconButton } from "./ui/controls";
import type { Viewport } from "./types";
import type { Insets } from "./viewport";

/** Space around a slide: the legend and the frame's title go above it, the notes and the control bar below. */
const SLIDE_INSETS: Insets = { top: 96, right: 56, bottom: 84, left: 56 };
const MAX_ZOOM = 3;
/** A longer move takes longer, within limits that neither rush the audience nor keep it waiting. */
const cameraTime = (length: number) => Math.min(1300, Math.max(600, length * 850));
/** The controls and the pointer disappear after this long without use. */
const IDLE_MS = 2500;
/** Moving the mouse this close to the bottom edge brings the controls back. */
const BAR_ZONE = 110;

/**
 * Full-screen presentation: an overview slide, then one slide per frame in frame order.
 * The canvas becomes read-only, panels are hidden, a laser pointer follows the mouse and
 * clicking a block spotlights its dependencies. What it adds to the drawn elements is in PresentStage.
 */
export class Presenter {
	private active = false;
	private slides: Slide[] = [];
	private index = 0;
	private saved: { vp: Viewport; readOnly: boolean } | null = null;
	private bar: HTMLDivElement | null = null;
	private titleEl: HTMLDivElement | null = null;
	private counterEl: HTMLDivElement | null = null;
	private progressEl: HTMLDivElement | null = null;
	private notesEl: HTMLDivElement | null = null;
	private startedAt = 0;
	private laser: HTMLDivElement | null = null;
	private legendEl: HTMLDivElement | null = null;
	private guideEl: HTMLDivElement | null = null;
	private laserOn = true;
	private legendKey = "";
	private enteredFullscreen = false;
	/** The camera left the slide to show a whole dependency chain. */
	private away = false;
	private barTimer = 0;
	private laserTimer = 0;
	private readonly stage: PresentStage;
	/** Comments the presenter opened or closed by clicking; view-only, never saved to the drawing. */
	private readonly commentOverrides = new Map<string, boolean>();
	private readonly off: (() => void)[] = [];

	constructor(private readonly ed: Editor) {
		this.stage = new PresentStage(ed);
	}

	isActive(): boolean {
		return this.active;
	}

	/** True while the laser pointer replaces the mouse cursor. */
	laserVisible(): boolean {
		return this.active && this.laserOn;
	}

	/** Whether a comment is shown right now: the presenter's own clicks win over the saved state. */
	commentOpen(el: { id: string; commentOpen: boolean }): boolean {
		return this.commentOverrides.get(el.id) ?? el.commentOpen;
	}

	/** How much larger than in the editor a frame's title is drawn. */
	frameTitleScale(id: string): number {
		return this.active ? this.stage.titleScale(id) : 1;
	}

	/** Shows or hides a comment for the rest of the presentation without changing the drawing. */
	toggleComment(id: string): void {
		const el = this.ed.byId.get(id);
		if (!isBlock(el) && !isConnector(el)) return;
		this.commentOverrides.set(id, !this.commentOpen(el));
		this.ed.requestRender();
	}

	start(): void {
		const ed = this.ed;
		if (this.active) return;
		this.slides = presentSlides(ed);
		if (!this.slides.length) {
			ed.host.notice("Add some blocks first — there is nothing to present yet.");
			return;
		}
		this.active = true;
		this.index = 0;
		this.commentOverrides.clear();
		this.saved = { vp: { ...ed.vp }, readOnly: ed.options.readOnly };
		ed.textEditor.commit();
		ed.setTool("select");
		ed.clearSelection();
		ed.setOptions({ readOnly: true });
		ed.root.classList.add("bd-presenting");
		if (this.laserOn) ed.root.classList.add("bd-laser-on");
		this.buildChrome();
		this.listen(ed.canvas, "pointerdown", (e) => this.onPointerDown(e as PointerEvent), true);
		this.listen(ed.root, "pointermove", (e) => {
			this.moveLaser(e as PointerEvent);
			if (ed.root.getBoundingClientRect().bottom - (e as PointerEvent).clientY < BAR_ZONE) this.showBar();
		});
		this.listen(ed.root, "pointerleave", () => this.laser?.classList.remove("is-visible"));
		this.listen(ed.doc, "fullscreenchange", () => {
			if (this.enteredFullscreen && !ed.doc.fullscreenElement) this.stop();
			else this.refit();
		});
		this.listen(ed.win, "resize", () => this.refit());
		this.startedAt = Date.now();
		const clock = ed.win.setInterval(() => this.showCounter(), 1000);
		this.off.push(() => {
			ed.win.clearInterval(clock);
			ed.win.clearTimeout(this.barTimer);
			ed.win.clearTimeout(this.laserTimer);
		});
		const req = ed.root.requestFullscreen?.bind(ed.root);
		if (req) {
			req()
				.then(() => (this.active ? void (this.enteredFullscreen = true) : ed.doc.exitFullscreen())) // it may have ended already
				.catch(() => undefined);
		}
		ed.focus();
		this.go(0, false);
		this.showBar();
	}

	stop(): void {
		const ed = this.ed;
		if (!this.active) return;
		this.active = false;
		for (const fn of this.off.splice(0)) fn();
		for (const node of [this.bar, this.laser, this.legendEl, this.guideEl, this.notesEl]) node?.remove();
		this.bar = this.laser = this.legendEl = this.guideEl = this.titleEl = this.counterEl = this.progressEl = this.notesEl = null;
		this.legendKey = "";
		this.commentOverrides.clear();
		this.stage.clear();
		this.away = false;
		ed.view.stopAnimation();
		ed.root.classList.remove("bd-presenting", "bd-bar-shown", "bd-away", "bd-laser-on", "bd-stage-dark", "bd-blank", "bd-notes-off");
		ed.clearTrace();
		if (this.enteredFullscreen && ed.doc.fullscreenElement === ed.root) void ed.doc.exitFullscreen().catch(() => undefined);
		this.enteredFullscreen = false;
		const saved = this.saved;
		this.saved = null;
		if (saved) {
			ed.setOptions({ readOnly: saved.readOnly });
			ed.whenSized(() => ed.setViewport(saved.vp));
		}
		ed.requestRender();
	}

	next(): void {
		if (this.index < this.slides.length - 1) this.go(this.index + 1);
	}

	previous(): void {
		if (this.index > 0) this.go(this.index - 1);
	}

	/** Keyboard handling while presenting; returns true when the key was used. */
	handleKey(e: KeyboardEvent): boolean {
		const key = pressedKey(e);
		switch (key) {
			case "ArrowRight":
			case "ArrowDown":
			case "PageDown":
			case " ":
			case "Enter":
				this.next();
				return true;
			case "ArrowLeft":
			case "ArrowUp":
			case "PageUp":
			case "Backspace":
			case "p":
				this.previous();
				return true;
			case "Home":
				this.go(0);
				return true;
			case "End":
				this.go(this.slides.length - 1);
				return true;
			case "Escape":
				if (this.guideEl?.classList.contains("is-open")) this.toggleGuide(false);
				else if (this.ed.traceRootId) this.clearSpotlight();
				else this.stop();
				return true;
			case "s":
				this.ed.root.classList.toggle("bd-stage-dark");
				return true;
			case "l":
				this.laserOn = !this.laserOn;
				this.ed.root.classList.toggle("bd-laser-on", this.laserOn);
				if (!this.laserOn) this.laser?.classList.remove("is-visible");
				return true;
			case "t":
				this.clearSpotlight();
				return true;
			case "n":
				this.ed.root.classList.toggle("bd-notes-off");
				if (!this.away) this.showSlide();
				return true;
			case "b":
				this.ed.root.classList.toggle("bd-blank");
				return true;
			case "?":
				this.toggleGuide();
				return true;
		}
		if (/^[1-9]$/.test(key)) {
			// 1 = overview (when there is one), then frames in order.
			const i = Number(key) - 1;
			if (i < this.slides.length) this.go(i);
			return true;
		}
		return false;
	}

	/* ------------------------------------------------------------------ */

	private buildChrome(): void {
		const ed = this.ed;
		this.bar = el("div", "bd-present-bar", ed.root);
		iconButton(this.bar, "back", "Previous — ←", () => this.previous());
		const info = el("div", "bd-present-info", this.bar);
		this.titleEl = el("div", "bd-present-title", info);
		this.counterEl = el("div", "bd-present-counter", info);
		iconButton(this.bar, "next", "Next — → or Space", () => this.next());
		iconButton(this.bar, "stage", "Light / dark stage — S", () => ed.root.classList.toggle("bd-stage-dark"));
		iconButton(this.bar, "help", "Legend & shortcuts — ?", () => this.toggleGuide());
		iconButton(this.bar, "close", "End presentation — Esc", () => this.stop());
		const track = el("div", "bd-present-progress", this.bar);
		this.progressEl = el("div", "bd-present-progress-fill", track);
		this.laser = el("div", "bd-laser", ed.root);
		this.legendEl = el("div", "bd-present-legend", ed.root);
		this.notesEl = el("div", "bd-present-notes", ed.root);
		this.guideEl = buildPresentGuide(ed.root, () => this.toggleGuide(false));
	}

	toggleGuide(force?: boolean): void {
		if (!this.guideEl) return;
		const open = force ?? !this.guideEl.classList.contains("is-open");
		this.guideEl.classList.toggle("is-open", open);
	}

	/** Called after every render. */
	update(): void {
		if (!this.active) return;
		const trace = this.ed.currentTrace();
		this.stage.apply(trace);
		this.updateLegend(trace);
	}

	private updateLegend(trace: DependencyTrace | null): void {
		if (!this.legendEl) return;
		const root = trace ? this.ed.byId.get(trace.rootId) : null;
		const key = trace && isBlock(root) ? [root.id, trace.upstream.size, trace.downstream.size].join() : "";
		if (key === this.legendKey) return;
		this.legendKey = key;
		clearEl(this.legendEl);
		this.legendEl.classList.toggle("is-visible", !!key);
		if (!trace || !isBlock(root)) return;
		fillPresentLegend(this.legendEl, root, trace, () => this.clearSpotlight());
	}

	private go(i: number, animate = true): void {
		const slide = this.slides[i];
		if (!slide) return;
		this.index = i;
		this.ed.clearTrace();
		if (this.titleEl) this.titleEl.textContent = slide.title;
		this.showCounter();
		if (this.notesEl) {
			this.notesEl.textContent = slide.notes;
			this.notesEl.classList.toggle("is-visible", !!slide.notes);
		}
		if (this.progressEl) this.progressEl.style.width = `${((i + 1) / this.slides.length) * 100}%`;
		this.stage.setFrame(slide.frameId);
		this.showSlide(animate);
	}

	/** Points the camera at the current slide. */
	private showSlide(animate = true): void {
		const slide = this.slides[this.index];
		this.setAway(false);
		if (slide) this.ed.view.animateTo(this.viewOf(slide.bounds), animate ? cameraTime : 0);
	}

	private viewOf(bounds: Bounds, maxZoom = MAX_ZOOM): Viewport {
		return this.ed.view.viewportFor(bounds, this.insets(), maxZoom);
	}

	/** Notes sit under the slide, so a slide with notes leaves room for them (up to a third of the screen). */
	private insets(): Insets {
		const notes = this.notesEl?.offsetHeight ?? 0;
		return { ...SLIDE_INSETS, bottom: SLIDE_INSETS.bottom + (notes ? Math.min(notes + 14, this.ed.view.viewSize().height / 3) : 0) };
	}

	/** Spotlights a block. When its dependencies reach beyond the slide, the camera pulls back to show them all. */
	private spotlight(id: string): void {
		const ed = this.ed;
		if (ed.traceRootId === id) return this.clearSpotlight();
		ed.traceBlock(id);
		const trace = ed.currentTrace();
		const slide = this.slides[this.index];
		if (!trace || !slide) return;
		const { chain, withFrames } = chainBounds(ed, trace);
		const slideView = this.viewOf(slide.bounds);
		if (!chain || !withFrames) return;
		const inSlide = ed.view.shows(chain, slideView);
		if (inSlide && !this.away) return;
		this.setAway(!inSlide);
		ed.view.animateTo(inSlide ? slideView : this.viewOf(withFrames, slideView.zoom), cameraTime);
	}

	/** The notes belong to the slide, so they go while the camera is elsewhere. */
	private setAway(away: boolean): void {
		this.away = away;
		this.ed.root.classList.toggle("bd-away", away);
	}

	private clearSpotlight(): void {
		this.ed.clearTrace();
		if (this.away) this.showSlide();
	}

	/** Slide number and the time since the presentation started. */
	private showCounter(): void {
		const s = Math.floor((Date.now() - this.startedAt) / 1000);
		const time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
		if (this.counterEl) this.counterEl.textContent = `${this.index + 1} / ${this.slides.length} · ${time}`;
	}

	private refit(): void {
		if (!this.active) return;
		this.ed.win.setTimeout(() => {
			if (this.active && !this.away) this.showSlide(false);
		}, 60);
	}

	/** Shows the control bar, and hides it again once it is left alone. */
	private showBar(): void {
		const { root, win } = this.ed;
		root.classList.add("bd-bar-shown");
		win.clearTimeout(this.barTimer);
		this.barTimer = win.setTimeout(() => {
			if (this.bar?.matches(":hover")) this.showBar();
			else root.classList.remove("bd-bar-shown");
		}, IDLE_MS);
	}

	private onPointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		const ed = this.ed;
		e.stopPropagation();
		e.preventDefault();
		const hit = ed.hitTest(ed.clientToWorld(e.clientX, e.clientY));
		if (hit?.kind === "link-badge") {
			const block = ed.byId.get(hit.id);
			const frameId = isBlock(block) ? parseFrameLink(block.link) : null;
			const target = frameId ? this.slides.findIndex((s) => s.frameId === frameId) : -1;
			if (target >= 0) this.go(target);
			else ed.followLink(hit.id);
			return;
		}
		if (hit?.kind === "comment-badge") {
			this.toggleComment(hit.id);
			return;
		}
		if (hit?.kind === "block") {
			this.spotlight(hit.id);
			return;
		}
		this.clearSpotlight();
	}

	private moveLaser(e: PointerEvent): void {
		if (!this.laser || !this.laserOn) return;
		const r = this.ed.root.getBoundingClientRect();
		this.laser.style.transform = `translate(${e.clientX - r.left}px, ${e.clientY - r.top}px)`;
		this.laser.classList.add("is-visible");
		this.ed.win.clearTimeout(this.laserTimer);
		this.laserTimer = this.ed.win.setTimeout(() => this.laser?.classList.remove("is-visible"), IDLE_MS);
	}

	private listen(target: EventTarget, type: string, fn: (e: Event) => void, capture = false): void {
		target.addEventListener(type, fn, capture);
		this.off.push(() => target.removeEventListener(type, fn, capture));
	}
}
