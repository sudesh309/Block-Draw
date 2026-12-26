import { cameraPath, easeInOut } from "../geometry/cameraPath";
import { center, clamp, intersects, type Point } from "../geometry/geom";
import type { Bounds } from "../model/types";
import { contentBounds } from "../render/scene";
import type { Editor } from "./Editor";
import { MAX_ZOOM, MIN_ZOOM, type Viewport } from "./types";

/** Room kept free around what is shown, in screen pixels. */
export interface Insets {
	top: number;
	right: number;
	bottom: number;
	left: number;
}

/** Pan, zoom and the mapping between screen and drawing coordinates of one editor. */
export class ViewportController {
	private animation: number | null = null;
	private lastSize = { width: 0, height: 0 };
	/** View change requested before the canvas had a size (applied on first layout). */
	private pendingView: (() => void) | null = null;

	/** Width at the right edge that a panel covers. */
	covered = 0;

	constructor(private readonly ed: Editor) {}

	/**
	 * Runs a viewport change now if the canvas is laid out, otherwise on its first layout.
	 * Only the latest pending change is kept (e.g. "go to frame" wins over "zoom to fit").
	 */
	whenSized(fn: () => void): void {
		const r = this.ed.svg.getBoundingClientRect();
		if (r.width > 0 && r.height > 0 && this.lastSize.width > 0) {
			this.pendingView = null;
			fn();
		} else {
			this.pendingView = fn;
		}
	}

	viewSize(): { width: number; height: number } {
		const ed = this.ed;
		const r = ed.svg.getBoundingClientRect();
		return { width: r.width || ed.root.clientWidth || 800, height: r.height || ed.root.clientHeight || 600 };
	}

	clientToScreen(clientX: number, clientY: number): Point {
		const r = this.ed.svg.getBoundingClientRect();
		return { x: clientX - r.left, y: clientY - r.top };
	}

	screenToWorld(p: Point): Point {
		const vp = this.ed.vp;
		return { x: (p.x - vp.x) / vp.zoom, y: (p.y - vp.y) / vp.zoom };
	}

	worldToScreen(p: Point): Point {
		const vp = this.ed.vp;
		return { x: p.x * vp.zoom + vp.x, y: p.y * vp.zoom + vp.y };
	}

	clientToWorld(clientX: number, clientY: number): Point {
		return this.screenToWorld(this.clientToScreen(clientX, clientY));
	}

	setViewport(vp: Viewport, opts: { silent?: boolean } = {}): void {
		const ed = this.ed;
		ed.vp = { x: vp.x, y: vp.y, zoom: clamp(vp.zoom, MIN_ZOOM, MAX_ZOOM) };
		this.applyGridClass();
		ed.textEditor.reposition();
		if (!opts.silent) ed.onViewportChange?.(ed.vp);
		ed.requestRender();
	}

	panBy(dx: number, dy: number): void {
		this.stopAnimation();
		const vp = this.ed.vp;
		this.setViewport({ ...vp, x: vp.x + dx, y: vp.y + dy });
	}

	zoomAt(factor: number, screen?: Point): void {
		this.stopAnimation();
		const size = this.viewSize();
		const s = screen ?? { x: size.width / 2, y: size.height / 2 };
		const zoom = clamp(this.ed.vp.zoom * factor, MIN_ZOOM, MAX_ZOOM);
		const w = this.screenToWorld(s);
		this.setViewport({ zoom, x: s.x - w.x * zoom, y: s.y - w.y * zoom });
	}

	zoomTo(zoom: number): void {
		this.zoomAt(zoom / this.ed.vp.zoom);
	}

	/** Viewport that shows `b` centered in the space left inside the padding. */
	viewportFor(b: Bounds, padding: number | Insets = 48, maxZoom = 2): Viewport {
		const size = this.viewSize();
		const p = typeof padding === "number" ? { top: padding, right: padding + this.covered, bottom: padding, left: padding } : padding;
		const width = size.width - p.left - p.right;
		const height = size.height - p.top - p.bottom;
		const zoom = clamp(Math.min(width / Math.max(b.width, 1), height / Math.max(b.height, 1)), MIN_ZOOM, maxZoom);
		const c = center(b);
		return { zoom, x: p.left + width / 2 - c.x * zoom, y: p.top + height / 2 - c.y * zoom };
	}

	/** The drawing point in the middle of the view. */
	center(): Point {
		const { width, height } = this.viewSize();
		return this.screenToWorld({ x: (width - this.covered) / 2, y: height / 2 });
	}

	/** Whether any of `b` is on screen now. */
	overlaps(b: Bounds): boolean {
		const { width, height } = this.viewSize();
		const a = this.screenToWorld({ x: 0, y: 0 });
		return intersects(b, { ...a, width: width / this.ed.vp.zoom, height: height / this.ed.vp.zoom });
	}

	/** Whether all of `b` is on screen in the view `vp`. */
	shows(b: Bounds, vp: Viewport): boolean {
		const size = this.viewSize();
		const [x, y] = [b.x * vp.zoom + vp.x, b.y * vp.zoom + vp.y];
		return x >= 0 && y >= 0 && x + b.width * vp.zoom <= size.width && y + b.height * vp.zoom <= size.height;
	}

	zoomToBounds(b: Bounds, opts: { animate?: boolean; padding?: number | Insets; maxZoom?: number } = {}): void {
		const target = this.viewportFor(b, opts.padding ?? 48, opts.maxZoom ?? 2);
		this.animateTo(target, opts.animate === false ? 0 : undefined);
	}

	zoomToFit(opts: { animate?: boolean; maxZoom?: number } = {}): void {
		const b = contentBounds(this.ed.elements);
		if (!b) {
			const size = this.viewSize();
			this.setViewport({ x: size.width / 2, y: size.height / 2, zoom: 1 });
			return;
		}
		this.zoomToBounds(b, { animate: opts.animate, maxZoom: opts.maxZoom ?? 1 });
	}

	/** Whether the whole drawing is shown as zoomToFit() shows it, or is about to be. */
	isFitted(): boolean {
		const b = contentBounds(this.ed.elements);
		if (!b || this.animation !== null) return !!b;
		const [want, vp] = [this.viewportFor(b, 48, 1), this.ed.vp];
		return Math.abs(want.x - vp.x) + Math.abs(want.y - vp.y) < 2 && Math.abs(want.zoom - vp.zoom) < 0.001;
	}

	zoomToSelection(): void {
		const b = this.ed.selectionBounds();
		if (b) this.zoomToBounds(b, { maxZoom: 1.5 });
	}

	/** True when the system asks for less motion: views then change at once. */
	reducedMotion(): boolean {
		return this.ed.win.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
	}

	/** Moves the view along a camera path. `duration` is in ms, or worked out from the path's length; 0 moves at once. */
	animateTo(target: Viewport, duration: number | ((length: number) => number) = 320): void {
		const ed = this.ed;
		this.stopAnimation();
		if (duration === 0 || this.reducedMotion()) return this.setViewport(target);
		const { width, height } = this.viewSize();
		const viewOf = (vp: Viewport) => ({ cx: (width / 2 - vp.x) / vp.zoom, cy: (height / 2 - vp.y) / vp.zoom, width: width / vp.zoom });
		const path = cameraPath(viewOf(ed.vp), viewOf(target));
		const ms = typeof duration === "number" ? duration : duration(path.length);
		const t0 = performance.now();
		const step = (now: number) => {
			if (ed.destroyed) return;
			const t = clamp((now - t0) / ms, 0, 1);
			this.animation = t < 1 ? ed.win.requestAnimationFrame(step) : null;
			if (t === 1) return this.setViewport(target);
			const v = path.at(easeInOut(t));
			const zoom = width / v.width;
			this.setViewport({ zoom, x: width / 2 - v.cx * zoom, y: height / 2 - v.cy * zoom }, { silent: true });
		};
		this.animation = ed.win.requestAnimationFrame(step);
	}

	stopAnimation(): void {
		if (this.animation !== null) {
			this.ed.win.cancelAnimationFrame(this.animation);
			this.animation = null;
		}
	}

	resize(): void {
		const ed = this.ed;
		const r = ed.root.getBoundingClientRect();
		if (r.width === 0 || r.height === 0) return;
		const first = this.lastSize.width === 0;
		// keep the center of the view stable when the pane is resized
		if (!first) {
			ed.vp = {
				...ed.vp,
				x: ed.vp.x + (r.width - this.lastSize.width) / 2,
				y: ed.vp.y + (r.height - this.lastSize.height) / 2,
			};
		}
		this.lastSize = { width: r.width, height: r.height };
		if (first && this.pendingView) {
			const apply = this.pendingView;
			this.pendingView = null;
			apply();
		}
		ed.textEditor.reposition();
		ed.requestRender();
	}

	applyGridClass(): void {
		const ed = this.ed;
		const gs = ed.options.gridSize * ed.vp.zoom;
		const step = gs < 10 ? gs * 5 : gs;
		ed.canvas.style.setProperty("--bd-grid-step", `${step}px`);
		ed.canvas.style.setProperty("--bd-grid-x", `${ed.vp.x}px`);
		ed.canvas.style.setProperty("--bd-grid-y", `${ed.vp.y}px`);
		ed.canvas.classList.toggle("bd-show-grid", ed.options.showGrid && step >= 6);
	}
}
