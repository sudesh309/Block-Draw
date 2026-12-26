import { autoLayout } from "./autoLayout";
import type { DiagramText, TextLink, TextNode } from "./diagramText";
import { TEXT_COLORS } from "./diagramText";
import { linkShape } from "./diagramWrite";
import { normalizeElements } from "./file";
import { freeSpot, makeRoom } from "./freeSpace";
import { newId } from "./ids";
import { deleteElements, updateElements, type ElementPatch } from "./ops";
import { applyDrawingTheme, drawingThemeById } from "./themes";
import { DEFAULT_BLOCK_STYLE, DEFAULT_CONNECTOR_STYLE, isBlock, isConnector, isFrame, type BlockElement, type Bounds, type ConnectorElement, type ConnectorStyle, type DrawElement, type FrameElement, type Point } from "./types";

export interface BuildOptions {
	/** The drawing to update; blocks and links the text still names keep their place and look. */
	existing?: readonly DrawElement[];
	/** Which element a name in the text stood for (WrittenDiagram.refs). */
	refs?: ReadonlyMap<string, string>;
	/** Ids an earlier version of the same text gave its new blocks and frames, so they keep them. */
	newIds?: ReadonlyMap<string, string>;
	/** Grows a new block until its text fits. */
	fit?: (b: BlockElement) => BlockElement;
	/** Leads links around blocks: `links`, and any link one of `newBlocks` was put on. */
	route?: (elements: readonly DrawElement[], links: ReadonlySet<string>, newBlocks: ReadonlySet<string>) => DrawElement[];
}

export interface Built {
	elements: DrawElement[];
	/** The element each name in the text stands for ("block:orders", "frame:after payment"). */
	refs: Map<string, string>;
}

const PAD = 40;
const TITLE = 50;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const raw = <T extends DrawElement>(el: Record<string, unknown>) => normalizeElements([el])[0] as T;

/** Pairs what the text names with what is in the drawing: by reference first, then by title. */
function pair<T extends BlockElement | FrameElement>(kind: string, wanted: readonly { key: string; title: string }[], have: readonly T[], refs?: ReadonlyMap<string, string>): Map<string, T> {
	const free = new Map(have.map((e) => [e.id, e]));
	const out = new Map<string, T>();
	const take = (key: string, el: T | undefined) => {
		if (!el || out.has(key)) return;
		out.set(key, el);
		free.delete(el.id);
	};
	for (const w of wanted) take(w.key, free.get(refs?.get(`${kind}:${w.key}`) ?? ""));
	for (const w of wanted) if (!out.has(w.key)) take(w.key, [...free.values()].find((e) => same(e.title, w.title)));
	return out;
}

/** One block gone and one new with a neighbour in common: that is a rename, so it stays the same block. */
function pairRenamed(d: DiagramText, blocks: readonly BlockElement[], links: readonly ConnectorElement[], byKey: Map<string, BlockElement>): void {
	const fresh = d.nodes.filter((n) => !byKey.has(n.key));
	const used = new Set([...byKey.values()].map((b) => b.id));
	const gone = blocks.filter((b) => !used.has(b.id));
	if (fresh.length !== 1 || gone.length !== 1) return;
	const [n, b] = [fresh[0], gone[0]];
	const now = new Set(d.links.filter((l) => l.from === n.key || l.to === n.key).map((l) => byKey.get(l.from === n.key ? l.to : l.from)?.id));
	const before = links.filter((c) => c.from.id === b.id || c.to.id === b.id).map((c) => (c.from.id === b.id ? c.to.id : c.from.id));
	if (before.some((id) => now.has(id)) || (!now.size && !before.length)) byKey.set(n.key, b);
}

function blockPatch(n: TextNode, frameId: string | null, frameIds: ReadonlyMap<string, string>, b: BlockElement): ElementPatch {
	const isNamed = b.style.fill !== DEFAULT_BLOCK_STYLE.fill && Object.values(TEXT_COLORS).includes(b.style.fill.toLowerCase());
	// No color in the text puts a named color back to the default, and leaves a custom or theme color alone.
	const fill = n.color ?? (n.color === null && isNamed ? DEFAULT_BLOCK_STYLE.fill : b.style.fill);
	const link = n.link?.startsWith("frame:") ? `frame:${frameIds.get(n.link.slice(6)) ?? ""}` : n.link;
	const properties = n.properties?.length ? n.properties : undefined;
	return {
		frameId,
		title: n.title,
		...(n.tag !== undefined ? { tag: n.tag } : {}),
		...(n.shape ? { shape: n.shape } : {}),
		...(n.description !== undefined ? { description: n.description } : {}),
		...(n.comment !== undefined ? { comment: n.comment } : {}),
		...(link !== undefined ? { link } : {}),
		...(fill !== b.style.fill ? { style: { ...b.style, fill } } : {}),
		...(n.properties && JSON.stringify(properties) !== JSON.stringify(b.properties) ? { properties } : {}),
	};
}

function linkStyle(l: TextLink): Pick<ConnectorStyle, "strokeStyle" | "flow" | "startArrow" | "endArrow"> {
	return { strokeStyle: l.line === "." ? "dashed" : "solid", flow: l.line === "~", startArrow: l.heads === 2 ? "arrow" : "none", endArrow: l.heads ? "arrow" : "none" };
}

const newLink = (from: string, to: string, l: TextLink): ConnectorElement => ({
	id: newId(),
	type: "connector",
	from: { id: from, side: "auto" },
	to: { id: to, side: "auto" },
	label: l.label,
	routing: "elbow",
	comment: "",
	commentOpen: false,
	style: { ...DEFAULT_CONNECTOR_STYLE, ...linkStyle(l) },
});

/** The links of the text; a link the drawing already has keeps its look and its bends. */
function buildLinks(d: DiagramText, ids: ReadonlyMap<string, string>, have: readonly ConnectorElement[]): Map<string, ConnectorElement> {
	const free = new Set(have);
	const out = new Map<TextLink, ConnectorElement>();
	const wanted = d.links.map((l) => ({ l, from: ids.get(l.from) as string, to: ids.get(l.to) as string }));
	const joins = (c: ConnectorElement, from: string, to: string, either: boolean) => {
		const s = linkShape(c);
		return (s.from === from && s.to === to) || (either && s.from === to && s.to === from);
	};
	for (const exact of [true, false]) {
		for (const { l, from, to } of wanted) {
			if (out.has(l)) continue;
			const c = [...free].find((x) => joins(x, from, to, l.heads !== 1 || !exact) && (!exact || x.label === l.label));
			if (!c) continue;
			free.delete(c);
			const s = linkShape(c);
			const kept = s.line === l.line && s.heads === l.heads && joins(c, from, to, l.heads !== 1);
			const turned = c.from.id === from ? c : { ...c, from: c.to, to: c.from, ...(c.waypoints ? { waypoints: [...c.waypoints].reverse() } : {}) };
			const next = kept ? c : { ...turned, style: { ...c.style, ...linkStyle(l) } };
			out.set(l, next.label === l.label ? next : { ...next, label: l.label });
		}
	}
	const result = new Map<string, ConnectorElement>();
	for (const { l, from, to } of wanted) {
		const c = out.get(l) ?? newLink(from, to, l);
		result.set(c.id, c);
	}
	return result;
}

/** Elements for a diagram written as text. */
export function buildDiagram(d: DiagramText, opts: BuildOptions = {}): Built {
	const existing = opts.existing ?? [];
	const fit = opts.fit ?? ((b: BlockElement) => b);
	const oldBlocks = existing.filter(isBlock);
	const oldFrames = existing.filter(isFrame);
	const oldLinks = existing.filter(isConnector);
	const frameByKey = pair("frame", d.frames, oldFrames, opts.refs);
	const lostFrames = oldFrames.filter((f) => ![...frameByKey.values()].includes(f));
	const newFrames = d.frames.filter((f) => !frameByKey.has(f.key));
	if (lostFrames.length === 1 && newFrames.length === 1) frameByKey.set(newFrames[0].key, lostFrames[0]);
	const blockByKey = pair("block", d.nodes, oldBlocks, opts.refs);
	pairRenamed(d, oldBlocks, oldLinks, blockByKey);

	const taken = new Set(existing.map((e) => e.id));
	const freshId = (ref: string) => {
		const id = opts.newIds?.get(ref) ?? "";
		return id && !taken.has(id) ? id : newId();
	};
	const frameIds = new Map(d.frames.map((f) => [f.key, frameByKey.get(f.key)?.id ?? freshId(`frame:${f.key}`)]));
	const blockIds = new Map(d.nodes.map((n) => [n.key, blockByKey.get(n.key)?.id ?? freshId(`block:${n.key}`)]));
	const links = buildLinks(d, blockIds, oldLinks);

	const patches = new Map<string, ElementPatch>();
	for (const f of d.frames) if (frameByKey.has(f.key)) patches.set(frameIds.get(f.key) as string, { title: f.title, ...(f.description !== undefined ? { description: f.description } : {}) });
	const added: DrawElement[] = [];
	/** Blocks that need a place, and where they would like to be (null: next to what they are linked to). */
	const toPlace = new Map<string, Point | null>();
	for (const f of d.frames) if (!frameByKey.has(f.key)) added.push(raw({ id: frameIds.get(f.key), type: "frame", title: f.title, description: f.description, width: 1, height: 1 }));
	for (const n of d.nodes) {
		const id = blockIds.get(n.key) as string;
		const frameId = n.frame ? (frameIds.get(n.frame) ?? null) : null;
		const old = blockByKey.get(n.key);
		if (!old || old.frameId !== frameId) toPlace.set(id, null);
		if (old) patches.set(id, blockPatch(n, frameId, frameIds, old));
		else {
			const b = raw<BlockElement>({ id, type: "block" });
			const grown = fit({ ...b, ...(blockPatch(n, frameId, frameIds, b) as Partial<BlockElement>) });
			added.push({ ...grown, height: Math.ceil(grown.height / 20) * 20 });
		}
	}

	// Blocks leave a frame that is gone before it is deleted: only what the text no longer names goes.
	let els = updateElements(existing, patches);
	const keep = new Set([...frameIds.values(), ...blockIds.values(), ...links.keys()]);
	els = deleteElements(els, els.filter((e) => !keep.has(e.id)).map((e) => e.id));
	els = els.map((e) => links.get(e.id) ?? e);
	const unchanged = new Set<DrawElement>(oldBlocks);
	els = els.map((e) => {
		if (!isBlock(e) || unchanged.has(e)) return e;
		const grown = fit(e);
		// more text made it taller: where it is, there may be no room for it any more
		if (grown.height > e.height && !toPlace.has(e.id)) toPlace.set(e.id, { x: e.x, y: e.y });
		return grown;
	});
	const kept = new Set(els.map((e) => e.id));
	els = [...els, ...added, ...[...links.values()].filter((c) => !kept.has(c.id))];
	els = orderFrames(els, [...frameIds.values()]);

	const fresh = !oldBlocks.some((b) => keep.has(b.id)) && !oldFrames.some((f) => keep.has(f.id));
	els = fresh || d.layout ? arrange(els, d.layout ?? "right") : placeNew(els, toPlace);
	const before = new Map(oldBlocks.map((b) => [b.id, b]));
	const moved = new Set(els.filter((e) => isBlock(e) && (before.get(e.id)?.x !== e.x || before.get(e.id)?.y !== e.y)).map((e) => e.id));
	const old = new Set(oldLinks.map((c) => c.id));
	const loose = new Set(els.filter((e) => isConnector(e) && (!old.has(e.id) || moved.has(e.from.id) || moved.has(e.to.id))).map((e) => e.id));
	els = els.map((e) => (isConnector(e) && loose.has(e.id) ? withoutBends(e) : e));
	els = opts.route?.(els, loose, moved) ?? els;
	const theme = d.theme ? drawingThemeById(d.theme) : null;
	const refs = new Map([...[...frameIds].map(([k, id]): [string, string] => [`frame:${k}`, id]), ...[...blockIds].map(([k, id]): [string, string] => [`block:${k}`, id])]);
	return { elements: theme ? applyDrawingTheme(els, theme) : els, refs };
}

/** Frames in the order of the text (it is the order of the slides), in the places frames had in the list. */
function orderFrames(els: readonly DrawElement[], ids: readonly string[]): DrawElement[] {
	const byId = new Map(els.map((e) => [e.id, e]));
	let i = 0;
	return els.map((e) => (isFrame(e) ? (byId.get(ids[i++]) ?? e) : e));
}

const boundsOf = (boxes: readonly Bounds[]): Bounds => {
	const x = Math.min(...boxes.map((b) => b.x));
	const y = Math.min(...boxes.map((b) => b.y));
	return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
};

/** Bends lead around blocks where they were; once an end of the link has moved they are of no use. */
function withoutBends(c: ConnectorElement): ConnectorElement {
	if (!c.waypoints) return c;
	const { waypoints: _bends, ...rest } = c;
	return { ...rest, from: { ...c.from, side: "auto" }, to: { ...c.to, side: "auto" } };
}

/** Lays everything out along the links: first the inside of each frame, then the frames and the blocks outside them. */
export function arrange(elements: readonly DrawElement[], direction: "right" | "down"): DrawElement[] {
	const boxes = elements.filter((e): e is BlockElement | FrameElement => !isConnector(e));
	if (!boxes.length) return elements.slice();
	const origin = boundsOf(boxes);
	const links = elements.filter(isConnector);
	const longest = Math.max(0, ...links.map((c) => Math.max(...c.label.split("\n").map((l) => l.length))));
	const layerGap = direction === "right" ? Math.min(240, Math.max(80, Math.ceil((longest * 8 + 50) / 20) * 20)) : 80;
	const pos = new Map<string, Bounds>();
	const lay = (els: readonly DrawElement[]) => {
		// every block starts at the same place, so that nothing of the old arrangement decides the new one
		const flat = els.map((e) => (isBlock(e) ? { ...e, x: 0, y: 0, frameId: null } : e));
		const moved = autoLayout(flat, { direction, layerGap });
		for (const e of flat) if (isBlock(e)) pos.set(e.id, { ...e, x: moved.get(e.id)?.x ?? 0, y: moved.get(e.id)?.y ?? 0 });
	};
	const frames = boxes.filter(isFrame);
	const frameIds = new Set(frames.map((f) => f.id));
	const top = new Map<string, string>();
	const outer: BlockElement[] = [];
	for (const f of frames) {
		const members = boxes.filter((b): b is BlockElement => isBlock(b) && b.frameId === f.id);
		for (const m of members) top.set(m.id, f.id);
		lay([...members, ...links]);
		const inner = members.length ? boundsOf(members.map((m) => pos.get(m.id) as Bounds)) : { width: 160, height: 60 };
		const width = Math.max(inner.width + PAD * 2, Math.min(400, f.title.length * 9 + 40));
		outer.push(raw({ id: f.id, type: "block", width, height: inner.height + TITLE + PAD }));
	}
	for (const b of boxes) {
		if (!isBlock(b) || (b.frameId && frameIds.has(b.frameId))) continue;
		top.set(b.id, b.id);
		outer.push(b);
	}
	const between = links.map((c): ConnectorElement => ({ ...c, from: { ...c.from, id: top.get(c.from.id) ?? "" }, to: { ...c.to, id: top.get(c.to.id) ?? "" } }));
	lay([...outer, ...between.filter((c) => c.from.id !== c.to.id)]);

	const moved = new Map<string, Bounds>();
	for (const f of frames) moved.set(f.id, pos.get(f.id) as Bounds);
	return elements.map((e): DrawElement => {
		if (isConnector(e)) return e;
		const p = pos.get(e.id) as Bounds;
		if (isFrame(e)) return { ...e, x: origin.x + p.x, y: origin.y + p.y, width: p.width, height: p.height };
		const f = e.frameId ? moved.get(e.frameId) : undefined;
		return { ...e, x: origin.x + p.x + (f ? f.x + PAD : 0), y: origin.y + p.y + (f ? f.y + TITLE : 0) };
	});
}

/** Puts new blocks and frames in free space; everything else stays, unless a frame has to grow into it. */
function placeNew(elements: readonly DrawElement[], toPlace: ReadonlyMap<string, Point | null>): DrawElement[] {
	let els = elements.slice();
	const waiting = new Set(toPlace.keys());
	const isNewFrame = (e: DrawElement): e is FrameElement => isFrame(e) && e.width === 1 && e.height === 1;
	const boxesNow = () => els.filter((e): e is BlockElement | FrameElement => !isConnector(e) && !waiting.has(e.id) && !isNewFrame(e));

	for (const f of els.filter(isNewFrame)) {
		const inside = new Set(els.filter((e) => isBlock(e) && e.frameId === f.id).map((e) => e.id));
		const part = arrange(els.filter((e) => e.id === f.id || inside.has(e.id) || (isConnector(e) && inside.has(e.from.id) && inside.has(e.to.id))), "right");
		const size = part.find((e): e is FrameElement => e.id === f.id && isFrame(e)) as FrameElement;
		const others = boxesNow();
		const all = others.length ? boundsOf(others) : { x: 0, y: 0, width: -100, height: 0 };
		const [dx, dy] = [all.x + all.width + 100 - size.x, all.y - size.y];
		const at = new Map(part.map((e) => [e.id, isConnector(e) ? e : { ...e, x: e.x + dx, y: e.y + dy }]));
		els = els.map((e) => at.get(e.id) ?? e);
		for (const id of inside) waiting.delete(id);
	}

	for (const [id, stay] of toPlace) {
		if (!waiting.has(id)) continue;
		const b = els.find((e) => e.id === id) as BlockElement;
		const placed = new Map(els.filter((e): e is BlockElement => isBlock(e) && !waiting.has(e.id)).map((e) => [e.id, e]));
		const near = els
			.filter(isConnector)
			.map((c) => ({ other: placed.get(c.from.id === id ? c.to.id : c.to.id === id ? c.from.id : ""), after: c.to.id === id }))
			.filter((n) => n.other && n.other.frameId === b.frameId)
			.sort((p, q) => Number(q.after) - Number(p.after))[0];
		const next = near?.other;
		const wish = stay ?? (next ? { x: near.after ? next.x + next.width + 80 : next.x - b.width - 80, y: next.y + (next.height - b.height) / 2 } : null);
		const frame = els.find((e): e is FrameElement => isFrame(e) && e.id === b.frameId);
		if (frame) {
			const room = makeRoom(els, frame, b, waiting, wish);
			els = room.elements;
			els = els.map((e) => (e.id === id ? { ...b, ...room.at } : e));
		} else {
			const others = boxesNow();
			const all = others.length ? boundsOf(others) : { x: 0, y: 0, width: 0, height: -PAD };
			const start = wish ?? { x: all.x, y: all.y + all.height + PAD };
			const at = freeSpot(b, start, others) ?? { x: all.x, y: all.y + all.height + PAD };
			els = els.map((e) => (e.id === id ? { ...b, ...at } : e));
		}
		waiting.delete(id);
	}
	return els;
}
