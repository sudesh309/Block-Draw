import { unionBounds } from "../geometry/geom";
import { traceMembers, type DependencyTrace } from "../model/graph";
import { isBlock, isConnector, isFrame, type Bounds } from "../model/types";
import { contentBounds } from "../render/scene";
import type { Editor } from "./Editor";

export interface Slide {
	title: string;
	/** The frame's description: speaker notes shown under the slide's title. */
	notes: string;
	frameId: string | null;
	bounds: Bounds;
}

/** An overview of the whole drawing (unless one frame holds it all), then one slide per frame in frame order. */
export function presentSlides(ed: Editor): Slide[] {
	const slides: Slide[] = [];
	const all = contentBounds(ed.elements);
	const frames = ed.frames();
	if (all && (frames.length !== 1 || ed.elements.some((e) => isBlock(e) && !e.frameId))) {
		slides.push({ title: frames.length ? "Overview" : "Drawing", notes: "", frameId: null, bounds: all });
	}
	for (const f of frames) {
		slides.push({
			title: f.title || "Frame",
			notes: f.description.trim(),
			frameId: f.id,
			bounds: { x: f.x, y: f.y, width: f.width, height: f.height },
		});
	}
	return slides;
}

/** Where a dependency chain lies, and that area grown to whole frames: they say which part of the system a block belongs to. */
export function chainBounds(ed: Editor, trace: DependencyTrace): { chain: Bounds | null; withFrames: Bounds | null } {
	const parts: Bounds[] = [];
	const frames: Bounds[] = [];
	for (const id of traceMembers(trace)) {
		const el = ed.byId.get(id);
		if (isBlock(el)) {
			parts.push(el);
			const frame = el.frameId ? ed.byId.get(el.frameId) : null;
			if (isFrame(frame)) frames.push(frame);
		} else if (isConnector(el)) {
			const route = ed.renderer.route(el)?.route;
			if (route) parts.push(route.bounds);
		}
	}
	return { chain: unionBounds(parts), withFrames: unionBounds([...parts, ...frames]) };
}
