import { isBlock, isConnector, isFrame } from "../model/types";
import type { DependencyTrace } from "../model/graph";
import { easeInOut } from "../geometry/cameraPath";
import { svgEl } from "./dom";
import type { Editor } from "./Editor";

/** How strongly something outside the frame being presented still shows. */
const OUTSIDE = 0.1;
/** Later hops of a long chain appear together, so a spotlight never takes long to build up. */
const MAX_HOP_DELAY = 6;
const FADE_MS = 450;
/** Frame titles are 14 px in the editor. Presented, the current frame's title is the slide's title. */
const TITLE_SCALE = 1.2;
const SLIDE_TITLE_SCALE = 1.75;

interface Tween {
	from: number;
	to: number;
	t0: number;
}

type Focus = "in" | "edge" | "out";

/**
 * What presentation mode adds to the drawn elements, without touching the drawing: everything
 * outside the current frame steps back, and a spotlight shows its links by direction, hop by hop,
 * with a packet travelling along each link the way the data goes. The look is in styles.css.
 */
export class PresentStage {
	private frameId: string | null = null;
	/** Frame nodes are rebuilt whenever the zoom changes, so CSS cannot fade them: this does. */
	private readonly fades = new Map<string, Tween>();
	private readonly titles = new Map<string, Tween>();

	constructor(private readonly ed: Editor) {}

	/** The frame being presented; null shows everything. */
	setFrame(id: string | null): void {
		this.frameId = id;
	}

	clear(): void {
		this.frameId = null;
		this.fades.clear();
		this.titles.clear();
		this.ed.renderer.forEachNode((_, node) => {
			node.classList.remove("bd-focus-edge", "bd-focus-out", "bd-hop-up", "bd-hop-down");
			(node as SVGElement).style.removeProperty("opacity");
			(node as SVGElement).style.removeProperty("--bd-hop");
			removePackets(node);
		});
	}

	/** Applied after every render, because rendering may have rebuilt any node. */
	apply(trace: DependencyTrace | null): void {
		const now = performance.now();
		let fading = false;
		this.ed.renderer.forEachNode((id, node) => {
			const focus = trace ? "in" : this.focusOf(id);
			if (isFrame(this.ed.byId.get(id))) {
				(node as SVGElement).style.opacity = String(this.tween(this.fades, id, focus === "in" ? 1 : OUTSIDE, 1, now));
				fading ||= [this.fades, this.titles].some((m) => running(m.get(id), now));
				return;
			}
			node.classList.toggle("bd-focus-edge", focus === "edge");
			node.classList.toggle("bd-focus-out", focus === "out");
			const hop = trace?.hops?.get(id);
			node.classList.toggle("bd-hop-up", hop?.side === "up");
			node.classList.toggle("bd-hop-down", hop?.side === "down");
			if (hop) (node as SVGElement).style.setProperty("--bd-hop", String(Math.min(hop.n, MAX_HOP_DELAY)));
			if (node.classList.contains("bd-connector")) {
				if (hop) addPackets(node);
				else removePackets(node);
			}
		});
		if (fading) this.ed.requestRender();
	}

	/** How much larger than in the editor a frame's title is drawn right now. */
	titleScale(id: string): number {
		return this.tween(this.titles, id, id === this.frameId ? SLIDE_TITLE_SCALE : TITLE_SCALE, TITLE_SCALE, performance.now());
	}

	private focusOf(id: string): Focus {
		if (!this.frameId) return "in";
		const el = this.ed.byId.get(id);
		if (isFrame(el)) return el.id === this.frameId ? "in" : "out";
		if (isBlock(el)) return el.frameId === this.frameId ? "in" : "out";
		if (!isConnector(el)) return "in";
		const inside = [el.from.id, el.to.id].filter((end) => this.focusOf(end) === "in").length;
		return inside === 2 ? "in" : inside === 1 ? "edge" : "out";
	}

	/** The value now, on its way to `target`. A new target starts from wherever the value is. */
	private tween(values: Map<string, Tween>, id: string, target: number, initial: number, now: number): number {
		let v = values.get(id);
		if (!v || v.to !== target) {
			v = { from: v ? valueAt(v, now) : initial, to: target, t0: this.ed.view.reducedMotion() ? now - FADE_MS : now };
			values.set(id, v);
		}
		return valueAt(v, now);
	}
}

function running(v: Tween | undefined, now: number): boolean {
	return !!v && v.from !== v.to && now - v.t0 < FADE_MS;
}

function valueAt(v: Tween, now: number): number {
	return running(v, now) ? v.from + (v.to - v.from) * easeInOut(Math.max(0, now - v.t0) / FADE_MS) : v.to;
}

/** One packet per strand of the link. Each strand is already drawn in the direction it flows. */
function addPackets(node: Element): void {
	if (node.querySelector(".bd-packet")) return;
	for (const line of Array.from(node.querySelectorAll<SVGPathElement>(".bd-connector-line"))) {
		const packet = svgEl("path", { class: "bd-packet", d: line.getAttribute("d") ?? "", pathLength: 100 }, node as SVGElement);
		packet.style.strokeWidth = String(parseFloat(line.style.strokeWidth || "2") + 6);
	}
	// Filled arrowheads take the direction's color too.
	for (const part of Array.from(node.children) as SVGElement[]) {
		if (part.style.fill && part.style.fill !== "none") part.classList.add("bd-head-filled");
	}
}

function removePackets(node: Element): void {
	for (const packet of Array.from(node.querySelectorAll(".bd-packet"))) packet.remove();
}
