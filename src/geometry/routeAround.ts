import { isBlock, isConnector, type BlockElement, type Bounds, type ConnectorElement, type DrawElement, type Side } from "../model/types";
import { add, expand, scale, segmentCrossesBox, SIDE_DIR, SIDES, simplifyPolyline, type Point } from "./geom";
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
/** Steps for all links of a drawing together; links after that keep their automatic route. */
const ALL_STEPS = 600_000;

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
	const budget = { steps: ALL_STEPS };
	for (const c of waiting) {
		const next = (budget.steps > 0 && search(c, blocks, placed, budget)) || c;
		found.set(c.id, next);
		keep(next, routeOf(next, blocks)?.points ?? []);
	}
	return found.size ? elements.map((e) => found.get(e.id) ?? e) : elements.slice();
}

/** Cheapest path (length, bends, crossings) over the lines that pass beside the blocks and through their middles. */
function search(c: ConnectorElement, blocks: ReadonlyMap<string, BlockElement>, placed: readonly Segment[], budget: { steps: number }): ConnectorElement | null {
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

	const { right, down } = stretches(c, xs, ys, walls, placed);
	const size = xs.length * ys.length * 4;
	const cost = new Float64Array(size).fill(Infinity);
	const came = new Int32Array(size).fill(-1);
	const done = new Uint8Array(size);
	const heap = new Heap();
	const guess = (p: Point) => Math.min(...ends.map((e) => Math.abs(e.p.x - p.x) + Math.abs(e.p.y - p.y)));
	const offer = (key: number, value: number, p: Point, before: number) => {
		if (value >= cost[key]) return;
		cost[key] = value;
		came[key] = before;
		heap.push(value + guess(p), key);
	};
	for (const s of starts) offer(id(col.get(s.p.x) as number, row.get(s.p.y) as number, headingOf(SIDE_DIR[s.side])), 0, s.p, -1);
	const goals = new Map<number, Side>();
	for (const e of ends) goals.set(id(col.get(e.p.x) as number, row.get(e.p.y) as number, headingOf(scale(SIDE_DIR[e.side], -1))), e.side);

	for (let steps = 0; steps < MAX_STEPS; steps++) {
		budget.steps--;
		const key = heap.pop();
		if (key === null) return null;
		if (done[key]) continue;
		done[key] = 1;
		const h = key % 4;
		const at = (key - h) / 4;
		const [i, j] = [at % xs.length, Math.floor(at / xs.length)];
		const here = { x: xs[i], y: ys[j] };
		const side = goals.get(key);
		if (side) return withPath(c, key, came, xs, ys, side);
		const base = cost[key];
		HEADINGS.forEach((d, n) => {
			if (n === (h ^ 1)) return; // straight back
			if (n !== h) offer(id(i, j, n), base + BEND, here, key);
		});
		const d = HEADINGS[h];
		const [ni, nj] = [i + d.x, j + d.y];
		if (ni < 0 || nj < 0 || ni >= xs.length || nj >= ys.length) continue;
		const next = { x: xs[ni], y: ys[nj] };
		const stretch = (d.x ? right : down)[Math.min(j, nj) * xs.length + Math.min(i, ni)];
		if (stretch < Infinity) offer(id(ni, nj, h), base + stretch, next, key);
	}
	return null;
}

/** What it costs to go from each crossing of the lines to the next one, rightward and downward; Infinity through a block. */
function stretches(c: ConnectorElement, xs: readonly number[], ys: readonly number[], walls: readonly Bounds[], placed: readonly Segment[]): { right: Float64Array; down: Float64Array } {
	const w = xs.length;
	const right = new Float64Array(w * ys.length).fill(Infinity);
	const down = new Float64Array(w * ys.length).fill(Infinity);
	for (let j = 0; j < ys.length; j++) {
		for (let i = 0; i < w; i++) {
			if (i + 1 < w) right[j * w + i] = xs[i + 1] - xs[i];
			if (j + 1 < ys.length) down[j * w + i] = ys[j + 1] - ys[j];
		}
	}
	/** The stretches along `line` that touch (from, to) by more than a point. */
	const spans = (line: readonly number[], from: number, to: number, run: (i: number) => void) => {
		for (let i = Math.max(0, after(line, from) - 1); i + 1 < line.length && line[i] < to; i++) if (line[i + 1] > from) run(i);
	};
	/** The lines strictly between `from` and `to`. */
	const between = (line: readonly number[], from: number, to: number, run: (i: number) => void) => {
		for (let i = after(line, from); i < line.length && line[i] < to; i++) run(i);
	};
	for (const b of walls) {
		between(ys, b.y, b.y + b.height, (j) => spans(xs, b.x, b.x + b.width, (i) => void (right[j * w + i] = Infinity)));
		between(xs, b.x, b.x + b.width, (i) => spans(ys, b.y, b.y + b.height, (j) => void (down[j * w + i] = Infinity)));
	}
	for (const s of placed) {
		const flat = Math.abs(s.a.y - s.b.y) < 0.5;
		const [along, across, going, passing] = flat ? [xs, ys, right, down] : [ys, xs, down, right];
		const [from, to] = flat ? [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)] : [Math.min(s.a.y, s.b.y), Math.max(s.a.y, s.b.y)];
		const at = flat ? s.a.y : s.a.x;
		const cell = (p: number, q: number) => (flat ? q * w + p : p * w + q);
		if (!mayShare(s.link, c)) {
			between(across, at - 4, at + 4, (q) => spans(along, from, to, (p) => void (going[cell(p, q)] += (Math.min(to, along[p + 1]) - Math.max(from, along[p])) * OVERLAP)));
		}
		const q = after(across, at) - 1;
		if (q >= 0 && q + 1 < across.length) between(along, from, to, (p) => void (passing[cell(p, q)] += CROSSING));
	}
	return { right, down };
}

/** Index of the first number in the sorted list that is larger than `v`. */
function after(line: readonly number[], v: number): number {
	let [lo, hi] = [0, line.length];
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (line[mid] > v) hi = mid;
		else lo = mid + 1;
	}
	return lo;
}

function withPath(c: ConnectorElement, end: number, came: Int32Array, xs: readonly number[], ys: readonly number[], toSide: Side): ConnectorElement {
	const points: Point[] = [];
	let first = end;
	for (let key = end; key >= 0; key = came[key]) {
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
