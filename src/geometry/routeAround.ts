import { isBlock, isConnector, type BlockElement, type Bounds, type ConnectorElement, type DrawElement, type Side } from "../model/types";
import { add, dist, expand, scale, segmentCrossesBox, SIDE_DIR, SIDES, simplifyPolyline, type Point } from "./geom";
import { routeConnector, type Route } from "./routing";
import { sideAnchor } from "./shapes";
import { routeThrough } from "./viaRoutes";

/*
 * Gives links bends that lead them around blocks. Used where Block Draw places blocks itself
 * (diagrams written as text): the automatic routes in routing.ts only look at the two ends of a link.
 */

const STUB = 20;
/** Room kept between a link and the blocks it passes. */
const CLEAR = 10;
const BEND = 50;
const CROSSING = 60;
/** Lying on another link costs this many times the length of the stretch. */
const OVERLAP = 6;
/** Above this many blocks only the ones around a link are considered, and very long searches are given up. */
const MANY_BLOCKS = 60;
const MAX_STEPS = 60_000;

const HEADINGS: Point[] = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
const headingOf = (p: Point) => HEADINGS.findIndex((h) => h.x === p.x && h.y === p.y);

interface Segment {
	a: Point;
	b: Point;
	link: ConnectorElement;
}

function routeOf(c: ConnectorElement, blocks: ReadonlyMap<string, BlockElement>): Route | null {
	const [a, b] = [blocks.get(c.from.id), blocks.get(c.to.id)];
	if (!a || !b) return null;
	const from = { bounds: a, shape: a.shape, side: c.from.side };
	const to = { bounds: b, shape: b.shape, side: c.to.side };
	return c.waypoints?.length ? routeThrough(c.routing, from, to, c.waypoints) : routeConnector(c.routing, from, to);
}

/** Links out of one block, or into one, may share a line; others would become hard to tell apart. */
const mayShare = (p: ConnectorElement, q: ConnectorElement) => p.from.id === q.from.id || p.to.id === q.to.id;

/** Length two segments share. */
function shared(a: Point, b: Point, s: Segment): number {
	const across = Math.abs(a.y - b.y) < 0.5 ? "y" : "x";
	const along = across === "y" ? "x" : "y";
	if (Math.abs(s.a[across] - s.b[across]) > 0.5 || Math.abs(a[across] - s.a[across]) > 4) return 0;
	return Math.max(0, Math.min(Math.max(a[along], b[along]), Math.max(s.a[along], s.b[along])) - Math.max(Math.min(a[along], b[along]), Math.min(s.a[along], s.b[along])));
}

function crosses(a: Point, b: Point, s: Segment): boolean {
	const flat = a.y === b.y;
	if (flat === (Math.abs(s.a.y - s.b.y) < 0.5)) return false;
	const [h1, h2, v1, v2] = flat ? [a, b, s.a, s.b] : [s.a, s.b, a, b];
	return v1.x > Math.min(h1.x, h2.x) && v1.x < Math.max(h1.x, h2.x) && h1.y > Math.min(v1.y, v2.y) && h1.y < Math.max(v1.y, v2.y);
}

/**
 * Links that run through a block, or along a link they have nothing to do with, get bends that avoid
 * it. Only `links` are changed, and links without bends that a block in `newBlocks` came to lie on.
 */
export function routeAround(elements: readonly DrawElement[], links: ReadonlySet<string>, newBlocks: ReadonlySet<string>): DrawElement[] {
	const blocks = new Map(elements.filter(isBlock).map((b) => [b.id, b]));
	const placed: Segment[] = [];
	const keep = (c: ConnectorElement, points: readonly Point[]) => {
		for (let i = 1; i < points.length; i++) placed.push({ a: points[i - 1], b: points[i], link: c });
	};
	const waiting: ConnectorElement[] = [];
	for (const c of elements.filter(isConnector)) {
		const route = routeOf(c, blocks);
		if (!route || route.curved) continue;
		const legs = route.points.slice(1).map((b, i) => [route.points[i], b] as const);
		const runsInto = (b: BlockElement) => b.id !== c.from.id && b.id !== c.to.id && legs.some(([p, q]) => segmentCrossesBox(p, q, b));
		const all = links.has(c.id);
		const blocked = () => [...blocks.values()].some((b) => (all || newBlocks.has(b.id)) && runsInto(b));
		const covered = () => placed.some((s) => !mayShare(s.link, c) && legs.some(([p, q]) => shared(p, q, s) > STUB / 2));
		if (c.routing === "elbow" && !c.waypoints?.length && (blocked() || (all && covered()))) waiting.push(c);
		else keep(c, route.points);
	}
	const found = new Map<string, ConnectorElement>();
	for (const c of waiting) {
		const next = search(c, blocks, placed) ?? c;
		found.set(c.id, next);
		keep(next, routeOf(next, blocks)?.points ?? []);
	}
	return found.size ? elements.map((e) => found.get(e.id) ?? e) : elements.slice();
}

/** Cheapest path (length, bends, crossings) over the lines that pass beside the blocks and through their middles. */
function search(c: ConnectorElement, blocks: ReadonlyMap<string, BlockElement>, placed: readonly Segment[]): ConnectorElement | null {
	const from = blocks.get(c.from.id) as BlockElement;
	const to = blocks.get(c.to.id) as BlockElement;
	const reach: Bounds = expand({ x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.max(from.x + from.width, to.x + to.width) - Math.min(from.x, to.x), height: Math.max(from.y + from.height, to.y + to.height) - Math.min(from.y, to.y) }, 300);
	const near = [...blocks.values()].filter((b) => blocks.size <= MANY_BLOCKS || (b.x < reach.x + reach.width && b.x + b.width > reach.x && b.y < reach.y + reach.height && b.y + b.height > reach.y));
	const walls = near.map((b) => expand(b, CLEAR - 1));
	const stubs = (b: BlockElement) => SIDES.map((side) => ({ side, p: add(sideAnchor(b.shape, b, side), scale(SIDE_DIR[side], STUB)) })).filter(({ p }) => !walls.some((w) => p.x > w.x && p.x < w.x + w.width && p.y > w.y && p.y < w.y + w.height));
	const starts = stubs(from);
	const ends = stubs(to);
	const lines = (axis: "x" | "y", size: "width" | "height") => {
		const all = new Set([...starts, ...ends].map((s) => s.p[axis]));
		for (const b of near) for (const v of [b[axis] - 40, b[axis] - 20, b[axis] + b[size] + 20, b[axis] + b[size] + 40]) all.add(v);
		return [...all].sort((p, q) => p - q);
	};
	const xs = lines("x", "width");
	const ys = lines("y", "height");
	const [col, row] = [new Map(xs.map((v, i) => [v, i])), new Map(ys.map((v, i) => [v, i]))];
	const id = (i: number, j: number, h: number) => (j * xs.length + i) * 4 + h;

	const cost = new Map<number, number>();
	const came = new Map<number, number>();
	const done = new Set<number>();
	const heap = new Heap();
	const guess = (p: Point) => Math.min(...ends.map((e) => Math.abs(e.p.x - p.x) + Math.abs(e.p.y - p.y)));
	const offer = (key: number, value: number, p: Point, before: number) => {
		if (value >= (cost.get(key) ?? Infinity)) return;
		cost.set(key, value);
		came.set(key, before);
		heap.push(value + guess(p), key);
	};
	for (const s of starts) offer(id(col.get(s.p.x) as number, row.get(s.p.y) as number, headingOf(SIDE_DIR[s.side])), 0, s.p, -1);
	const goals = new Map<number, Side>();
	for (const e of ends) goals.set(id(col.get(e.p.x) as number, row.get(e.p.y) as number, headingOf(scale(SIDE_DIR[e.side], -1))), e.side);

	const others = placed.filter((s) => s.link.id !== c.id);
	for (let steps = 0; steps < MAX_STEPS; steps++) {
		const key = heap.pop();
		if (key === null) return null;
		if (done.has(key)) continue;
		done.add(key);
		const h = key % 4;
		const at = (key - h) / 4;
		const [i, j] = [at % xs.length, Math.floor(at / xs.length)];
		const here = { x: xs[i], y: ys[j] };
		const side = goals.get(key);
		if (side) return withPath(c, key, came, xs, ys, side);
		const base = cost.get(key) as number;
		HEADINGS.forEach((d, n) => {
			if (n === (h ^ 1)) return; // straight back
			if (n !== h) offer(id(i, j, n), base + BEND, here, key);
		});
		const d = HEADINGS[h];
		const [ni, nj] = [i + d.x, j + d.y];
		if (ni < 0 || nj < 0 || ni >= xs.length || nj >= ys.length) continue;
		const next = { x: xs[ni], y: ys[nj] };
		if (walls.some((w) => segmentCrossesBox(here, next, w))) continue;
		let value = base + dist(here, next);
		for (const s of others) {
			if (!mayShare(s.link, c)) value += shared(here, next, s) * OVERLAP;
			if (crosses(here, next, s)) value += CROSSING;
		}
		offer(id(ni, nj, h), value, next, key);
	}
	return null;
}

function withPath(c: ConnectorElement, end: number, came: ReadonlyMap<number, number>, xs: readonly number[], ys: readonly number[], toSide: Side): ConnectorElement {
	const points: Point[] = [];
	let first = end;
	for (let key = end; key >= 0; key = came.get(key) ?? -1) {
		const at = (key - (key % 4)) / 4;
		points.unshift({ x: xs[at % xs.length], y: ys[Math.floor(at / xs.length)] });
		first = key;
	}
	const fromSide = SIDES.find((s) => headingOf(SIDE_DIR[s]) === first % 4) as Side;
	const path = simplifyPolyline(points);
	// a path without a corner still needs a point to pass through, or the automatic route would be taken
	const corners = path.slice(1, -1);
	const waypoints = (corners.length ? corners : [{ x: (path[0].x + path[path.length - 1].x) / 2, y: (path[0].y + path[path.length - 1].y) / 2 }]);
	return { ...c, from: { ...c.from, side: fromSide }, to: { ...c.to, side: toSide }, waypoints };
}

/** Smallest first. */
class Heap {
	private readonly items: [number, number][] = [];

	push(rank: number, key: number): void {
		const a = this.items;
		let i = a.push([rank, key]) - 1;
		while (i > 0) {
			const up = (i - 1) >> 1;
			if (a[up][0] <= a[i][0]) break;
			[a[up], a[i]] = [a[i], a[up]];
			i = up;
		}
	}

	pop(): number | null {
		const a = this.items;
		const top = a[0];
		const last = a.pop();
		if (!top || !last) return null;
		if (a.length) {
			a[0] = last;
			for (let i = 0; ; ) {
				let small = i;
				for (const k of [2 * i + 1, 2 * i + 2]) if (k < a.length && a[k][0] < a[small][0]) small = k;
				if (small === i) break;
				[a[small], a[i]] = [a[i], a[small]];
				i = small;
			}
		}
		return top[1];
	}
}
