import type { Route } from "../../geometry/routing";
import { parseLink } from "../../model/links";
import { isBlock, isConnector, isFrame, type BlockElement, type Bounds, type ConnectorElement, type DrawingFile, type Point } from "../../model/types";
import { LIGHT_THEME, isTransparent, resolveStroke, resolveTextColor, toHex6 } from "../../render/colors";
import { routeFor } from "../../render/elements";
import { fontDefinitionById } from "../../render/fonts";
import type { SlidesRequest } from "./transport";

/*
 * Google Slides export: every frame becomes a slide built from native, editable Slides objects.
 * Blocks become shapes with their text, a table block becomes a Slides table, links become
 * connector lines attached to the shapes they join (Slides re-routes them when a shape moves),
 * and a link's label becomes a small text box. The frame title is the slide title and the frame
 * description goes into the speaker notes.
 *
 * Every request built here is checked against the published Slides API schema in
 * tests/gslides.test.ts, and replayed against a model of the API's object rules.
 */

/** What goes on one slide. */
export interface SlideSpec {
	title: string;
	notes: string;
	/** Area of the canvas shown on the slide. */
	bounds: Bounds;
	blocks: BlockElement[];
	connectors: ConnectorElement[];
}

const EMU_PER_PT = 12700;
/** Canvas units are CSS pixels: 1 px = 0.75 pt. A drawing is never scaled up beyond its real size. */
const MAX_PT_PER_UNIT = 0.75;
const MARGIN_PT = 24;
const TITLE_TOP_PT = 14;
const TITLE_HEIGHT_PT = 40;
const CONTENT_TOP_PT = 64;
/** Slides tables larger than this are written as text instead (the editor's own limit is 20×20). */
const MAX_TABLE_SIZE = 20;
const MIN_FONT_PT = 6;

/**
 * Which slides an export makes: the one frame given; else one per frame, in frame order, plus
 * one for blocks outside every frame; or a single slide when the drawing has no frames.
 */
export function slidePlan(drawing: DrawingFile, title: string, frameId: string | null = null): SlideSpec[] {
	const els = drawing.elements;
	const blocks = els.filter(isBlock);
	const connectors = els.filter(isConnector);
	const make = (slideTitle: string, notes: string, members: BlockElement[], bounds: Bounds | null): SlideSpec | null => {
		const ids = new Set(members.map((b) => b.id));
		const box = bounds ?? boxOf(members);
		if (!box) return null;
		return { title: slideTitle, notes, bounds: box, blocks: members, connectors: connectors.filter((c) => ids.has(c.from.id) && ids.has(c.to.id)) };
	};
	const frames = els.filter(isFrame).filter((f) => !frameId || f.id === frameId);
	if (frameId) return frames.map((f) => make(f.title.trim() || "Frame", f.description, blocks.filter((b) => b.frameId === f.id), f)).filter(isSpec);
	if (!frames.length) return [make(title, "", blocks, null)].filter(isSpec);
	const framed = new Set(frames.map((f) => f.id));
	const loose = blocks.filter((b) => !b.frameId || !framed.has(b.frameId));
	return [
		...frames.map((f) => make(f.title.trim() || "Frame", f.description, blocks.filter((b) => b.frameId === f.id), f)),
		loose.length ? make("Other blocks", "", loose, null) : null,
	].filter(isSpec);
}

const isSpec = (s: SlideSpec | null): s is SlideSpec => s !== null;

function boxOf(items: readonly Bounds[]): Bounds | null {
	if (!items.length) return null;
	const x = Math.min(...items.map((b) => b.x));
	const y = Math.min(...items.map((b) => b.y));
	return { x, y, width: Math.max(...items.map((b) => b.x + b.width)) - x, height: Math.max(...items.map((b) => b.y + b.height)) - y };
}

/* ------------------------------------------------------------ helpers */

const dim = (emu: number) => ({ magnitude: Math.max(1, Math.round(emu)), unit: "EMU" });
const pt = (v: number) => ({ magnitude: Math.round(v * 100) / 100, unit: "PT" });

function rgb(color: string | null): { red: number; green: number; blue: number } | null {
	const hex = toHex6(color);
	if (!hex) return null;
	const n = (i: number) => Math.round((parseInt(hex.slice(i, i + 2), 16) / 255) * 1000) / 1000;
	return { red: n(1), green: n(3), blue: n(5) };
}

const solid = (c: { red: number; green: number; blue: number }) => ({ solidFill: { color: { rgbColor: c } } });

function placement(pageId: string, x: number, y: number, w: number, h: number) {
	return {
		pageObjectId: pageId,
		size: { width: dim(w), height: dim(h) },
		transform: { scaleX: 1, scaleY: 1, shearX: 0, shearY: 0, translateX: Math.round(x), translateY: Math.round(y), unit: "EMU" },
	};
}

const SHAPE_TYPES: Record<BlockElement["shape"], string> = {
	rounded: "ROUND_RECTANGLE",
	rectangle: "RECTANGLE",
	ellipse: "ELLIPSE",
	diamond: "DIAMOND",
	parallelogram: "PARALLELOGRAM",
	hexagon: "HEXAGON",
	cylinder: "CAN",
	// A text block is a rectangle without fill or outline: unlike a text box it can hold connectors.
	text: "RECTANGLE",
};

const DASH = { solid: "SOLID", dashed: "DASH", dotted: "DOT" } as const;
const ARROW = { none: "NONE", arrow: "OPEN_ARROW", triangle: "FILL_ARROW", dot: "FILL_CIRCLE" } as const;
const LINE_CATEGORY = { straight: "STRAIGHT", elbow: "BENT", curved: "CURVED" } as const;
const ALIGN = { left: "START", center: "CENTER", right: "END" } as const;
const V_ALIGN = { top: "TOP", middle: "MIDDLE", bottom: "BOTTOM" } as const;

/** Text with styled runs, inserted into a shape (or a table cell) with one insert and a few style updates. */
interface RichText {
	text: string;
	runs: { start: number; end: number; style: Record<string, unknown>; fields: string }[];
}

function textRequests(objectId: string, t: RichText, base: { style: Record<string, unknown>; fields: string }, extra: Record<string, unknown> = {}): SlidesRequest[] {
	if (!t.text) return [];
	const out: SlidesRequest[] = [
		{ insertText: { objectId, ...extra, text: t.text, insertionIndex: 0 } },
		{ updateTextStyle: { objectId, ...extra, textRange: { type: "ALL" }, style: base.style, fields: base.fields } },
	];
	for (const r of t.runs) {
		if (r.end <= r.start) continue;
		out.push({ updateTextStyle: { objectId, ...extra, textRange: { type: "FIXED_RANGE", startIndex: r.start, endIndex: r.end }, style: r.style, fields: r.fields } });
	}
	return out;
}

/* ------------------------------------------------------------ builder */

/** Stable, valid object ids: letters, digits and underscores, 5 to 50 characters. */
export class IdMaker {
	private n = 0;
	constructor(private readonly prefix: string) {
		if (!/^[A-Za-z0-9][A-Za-z0-9_]{2,30}$/.test(prefix)) throw new Error(`Bad object id prefix ${prefix}`);
	}
	next(kind: string): string {
		return `${this.prefix}_${kind}${++this.n}`;
	}
}

/**
 * Requests that draw one slide (which must already exist with id `slideId`) on a page of the
 * given size in EMU.
 */
export function buildSlide(spec: SlideSpec, slideId: string, page: { width: number; height: number }, ids: IdMaker): SlidesRequest[] {
	const out: SlidesRequest[] = [];
	const W = page.width;
	const H = page.height;
	const margin = MARGIN_PT * EMU_PER_PT;

	// Slide title.
	const titleId = ids.next("title");
	out.push({ createShape: { objectId: titleId, shapeType: "TEXT_BOX", elementProperties: placement(slideId, margin, TITLE_TOP_PT * EMU_PER_PT, W - 2 * margin, TITLE_HEIGHT_PT * EMU_PER_PT) } });
	out.push(
		...textRequests(titleId, { text: spec.title.replace(/\s+/g, " ").trim(), runs: [] }, {
			style: { fontSize: pt(24), bold: true, foregroundColor: { opaqueColor: { rgbColor: rgb(LIGHT_THEME.ink) } } },
			fields: "fontSize,bold,foregroundColor",
		}),
	);

	// Fit the frame (or the blocks) into the area under the title, centered, never enlarged.
	const areaW = W - 2 * margin;
	const areaH = H - CONTENT_TOP_PT * EMU_PER_PT - margin;
	// Fit everything that is drawn: the frame, its blocks (one may stick out) and the link routes.
	const byId = new Map<string, BlockElement>(spec.blocks.map((blk) => [blk.id, blk]));
	const routes = new Map<string, Route>();
	for (const c of spec.connectors) {
		const from = byId.get(c.from.id);
		const to = byId.get(c.to.id);
		if (from && to) routes.set(c.id, routeFor(c, from, to));
	}
	const b = boxOf([spec.bounds, ...spec.blocks, ...[...routes.values()].map((r) => r.bounds)]) ?? spec.bounds;
	const scale = Math.min(areaW / Math.max(1, b.width), areaH / Math.max(1, b.height), MAX_PT_PER_UNIT * EMU_PER_PT);
	const offX = margin + (areaW - b.width * scale) / 2;
	const offY = CONTENT_TOP_PT * EMU_PER_PT + (areaH - b.height * scale) / 2;
	const X = (x: number) => offX + (x - b.x) * scale;
	const Y = (y: number) => offY + (y - b.y) * scale;
	/** Canvas length (e.g. a font size in px) to points on the slide. */
	const P = (v: number) => (v * scale) / EMU_PER_PT;

	const shapeIds = new Map<string, { id: string; connectable: boolean }>();
	for (const blk of spec.blocks) {
		const table = blk.table && blk.table.length <= MAX_TABLE_SIZE && blk.table[0].length <= MAX_TABLE_SIZE ? blk.table : null;
		if (table) {
			const id = ids.next("table");
			out.push(...tableRequests(id, slideId, blk, table, X(blk.x), Y(blk.y), blk.width * scale, blk.height * scale, P));
			shapeIds.set(blk.id, { id, connectable: false });
		} else {
			const id = ids.next("shape");
			out.push(...shapeRequests(id, slideId, blk, X(blk.x), Y(blk.y), blk.width * scale, blk.height * scale, P));
			shapeIds.set(blk.id, { id, connectable: true });
		}
	}

	for (const c of spec.connectors) {
		const route = routes.get(c.id);
		const a = shapeIds.get(c.from.id);
		const z = shapeIds.get(c.to.id);
		if (!route || !a || !z) continue;
		out.push(...connectorRequests(ids, slideId, c, route, a, z, { X, Y, P, W, H }));
	}
	return out;
}

function blockText(blk: BlockElement, P: (v: number) => number): RichText {
	const parts: { text: string; style: Record<string, unknown>; fields: string }[] = [];
	const size = blk.style.fontSize;
	if (blk.tag.trim()) parts.push({ text: blk.tag.trim().toUpperCase(), style: { fontSize: pt(Math.max(MIN_FONT_PT, P(size * 0.62))) }, fields: "fontSize" });
	const title = blk.title.trim() || (blk.image ? "Picture" : blk.table ? "Table" : "");
	if (title) parts.push({ text: title, style: { bold: true }, fields: "bold" });
	if (blk.descriptionOpen && blk.description.trim()) parts.push({ text: blk.description.trim(), style: { fontSize: pt(Math.max(MIN_FONT_PT, P(size * 0.8))) }, fields: "fontSize" });
	if (blk.table && !(blk.table.length <= MAX_TABLE_SIZE && blk.table[0].length <= MAX_TABLE_SIZE)) {
		parts.push({ text: blk.table.map((r) => r.join("  |  ")).join("\n"), style: { fontSize: pt(Math.max(MIN_FONT_PT, P(size * 0.7))) }, fields: "fontSize" });
	}
	let text = "";
	const runs: RichText["runs"] = [];
	for (const p of parts) {
		if (text) text += "\n";
		runs.push({ start: text.length, end: text.length + p.text.length, style: p.style, fields: p.fields });
		text += p.text;
	}
	return { text, runs };
}

function altText(blk: BlockElement): string {
	const lines = [blk.comment.trim(), ...(blk.properties ?? []).map(([k, v]) => `${k}: ${v}`)].filter(Boolean);
	if (blk.image) lines.unshift("Picture in Block Draw (not copied to Slides)");
	return lines.join("\n").slice(0, 2000);
}

function shapeRequests(id: string, slideId: string, blk: BlockElement, x: number, y: number, w: number, h: number, P: (v: number) => number): SlidesRequest[] {
	const out: SlidesRequest[] = [{ createShape: { objectId: id, shapeType: SHAPE_TYPES[blk.shape], elementProperties: placement(slideId, x, y, w, h) } }];
	const st = blk.style;
	const props: Record<string, unknown> = { contentAlignment: V_ALIGN[st.textVAlign] };
	const fields = ["contentAlignment"];
	const fill = blk.shape === "text" || isTransparent(st.fill) ? null : rgb(st.fill);
	if (fill) {
		props.shapeBackgroundFill = solid(fill);
		fields.push("shapeBackgroundFill.solidFill.color");
	} else {
		props.shapeBackgroundFill = { propertyState: "NOT_RENDERED" };
		fields.push("shapeBackgroundFill.propertyState");
	}
	const stroke = rgb(resolveStroke(st.stroke, LIGHT_THEME));
	if (blk.shape === "text" || st.strokeWidth <= 0 || !stroke || isTransparent(st.stroke)) {
		props.outline = { propertyState: "NOT_RENDERED" };
		fields.push("outline.propertyState");
	} else {
		props.outline = { outlineFill: solid(stroke), weight: pt(Math.max(0.25, P(st.strokeWidth))), dashStyle: DASH[st.strokeStyle] };
		fields.push("outline.outlineFill.solidFill.color", "outline.weight", "outline.dashStyle");
	}
	const link = parseLink(blk.link);
	if (link?.kind === "url" && /^https?:\/\//i.test(link.url)) {
		props.link = { url: link.url };
		fields.push("link");
	}
	out.push({ updateShapeProperties: { objectId: id, shapeProperties: props, fields: fields.join(",") } });

	const color = rgb(resolveTextColor(st.textColor, st.fill, LIGHT_THEME)) ?? rgb(LIGHT_THEME.ink);
	const text = blockText(blk, P);
	out.push(
		...textRequests(id, text, {
			style: { fontSize: pt(Math.max(MIN_FONT_PT, P(st.fontSize))), fontFamily: fontDefinitionById(st.fontFamily).label, foregroundColor: { opaqueColor: { rgbColor: color } } },
			fields: "fontSize,fontFamily,foregroundColor",
		}),
	);
	if (text.text) out.push({ updateParagraphStyle: { objectId: id, textRange: { type: "ALL" }, style: { alignment: ALIGN[st.textAlign] }, fields: "alignment" } });
	const alt = altText(blk);
	if (alt || blk.title.trim()) out.push({ updatePageElementAltText: { objectId: id, title: blk.title.trim().slice(0, 500), description: alt } });
	return out;
}

function tableRequests(id: string, slideId: string, blk: BlockElement, rows: string[][], x: number, y: number, w: number, h: number, P: (v: number) => number): SlidesRequest[] {
	const out: SlidesRequest[] = [{ createTable: { objectId: id, elementProperties: placement(slideId, x, y, w, h), rows: rows.length, columns: rows[0].length } }];
	const size = pt(Math.max(MIN_FONT_PT, P(blk.style.fontSize * 0.75)));
	const color = { opaqueColor: { rgbColor: rgb(LIGHT_THEME.ink) } };
	rows.forEach((row, r) =>
		row.forEach((cell, c) => {
			const cellLocation = { rowIndex: r, columnIndex: c };
			out.push(...textRequests(id, { text: cell, runs: [] }, { style: { fontSize: size, bold: r === 0, foregroundColor: color }, fields: "fontSize,bold,foregroundColor" }, { cellLocation }));
		}),
	);
	return out;
}

interface Mapper {
	X: (x: number) => number;
	Y: (y: number) => number;
	P: (v: number) => number;
	/** Page size in EMU. */
	W: number;
	H: number;
}

function connectorRequests(ids: IdMaker, slideId: string, c: ConnectorElement, route: Route, a: { id: string; connectable: boolean }, z: { id: string; connectable: boolean }, m: Mapper): SlidesRequest[] {
	const out: SlidesRequest[] = [];
	const glued = a.connectable && z.connectable && a.id !== z.id;
	const id = ids.next("link");
	out.push({ createLine: { objectId: id, category: glued ? LINE_CATEGORY[c.routing] : "STRAIGHT", elementProperties: linePlacement(slideId, route.start, route.end, m) } });
	const st = c.style;
	const color = rgb(resolveStroke(st.stroke, LIGHT_THEME)) ?? rgb(LIGHT_THEME.ink);
	const props: Record<string, unknown> = {
		lineFill: solid(color as { red: number; green: number; blue: number }),
		weight: pt(Math.max(0.25, m.P(st.strokeWidth))),
		dashStyle: DASH[st.strokeStyle],
		startArrow: ARROW[st.startArrow],
		endArrow: ARROW[st.endArrow],
	};
	const fields = ["lineFill.solidFill.color", "weight", "dashStyle", "startArrow", "endArrow"];
	if (glued) {
		// Site 0 exists on every preset shape used here; rerouteLine then picks the closest sites.
		props.startConnection = { connectedObjectId: a.id, connectionSiteIndex: 0 };
		props.endConnection = { connectedObjectId: z.id, connectionSiteIndex: 0 };
		fields.push("startConnection", "endConnection");
	}
	out.push({ updateLineProperties: { objectId: id, lineProperties: props, fields: fields.join(",") } });
	if (glued) out.push({ rerouteLine: { objectId: id } });

	const label = c.label.replace(/\s+/g, " ").trim();
	if (label) {
		const size = Math.max(MIN_FONT_PT, m.P(13));
		const w = Math.min(220, label.length * size * 0.6 + 12) * EMU_PER_PT;
		const h = (size * 1.6 + 6) * EMU_PER_PT;
		const lid = ids.next("label");
		const clamp = (v: number, size: number, page: number) => Math.max(0, Math.min(page - size, v));
		const lx = clamp(m.X(route.labelPos.x) - w / 2, w, m.W);
		const ly = clamp(m.Y(route.labelPos.y) - h / 2, h, m.H);
		out.push({ createShape: { objectId: lid, shapeType: "TEXT_BOX", elementProperties: placement(slideId, lx, ly, w, h) } });
		out.push({ updateShapeProperties: { objectId: lid, shapeProperties: { shapeBackgroundFill: solid(rgb(LIGHT_THEME.background) as { red: number; green: number; blue: number }), contentAlignment: "MIDDLE" }, fields: "shapeBackgroundFill.solidFill.color,contentAlignment" } });
		out.push(
			...textRequests(lid, { text: label, runs: [] }, { style: { fontSize: pt(size), foregroundColor: { opaqueColor: { rgbColor: color } } }, fields: "fontSize,foregroundColor" }),
			{ updateParagraphStyle: { objectId: lid, textRange: { type: "ALL" }, style: { alignment: "CENTER" }, fields: "alignment" } },
		);
	}
	return out;
}

/** A line's box from start to end; a negative scale mirrors it so it runs in the right direction. */
function linePlacement(pageId: string, start: Point, end: Point, m: Mapper) {
	const x1 = m.X(start.x);
	const y1 = m.Y(start.y);
	const dx = m.X(end.x) - x1;
	const dy = m.Y(end.y) - y1;
	return {
		pageObjectId: pageId,
		size: { width: dim(Math.abs(dx)), height: dim(Math.abs(dy)) },
		transform: { scaleX: dx < 0 ? -1 : 1, scaleY: dy < 0 ? -1 : 1, shearX: 0, shearY: 0, translateX: Math.round(x1), translateY: Math.round(y1), unit: "EMU" },
	};
}
