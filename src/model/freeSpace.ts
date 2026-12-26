import { translateElements } from "./ops";
import { isBlock, isConnector, isFrame, type BlockElement, type Bounds, type DrawElement, type FrameElement, type Point } from "./types";

/** Finding a place for a block where it covers nothing. */

const STEP = 20;
/** Space left around a placed block. */
const GAP = 20;
const RINGS = 60;
/** Room inside a frame: beside and below the blocks, and above them for its title. */
const SIDE = 20;
const TOP = 40;

const meets = (a: Bounds, b: Bounds, gap: number) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
const snap = (v: number) => Math.round(v / STEP) * STEP;

/** The free place nearest to `wish` for something of this size, inside `within` when given; null when there is none near. */
export function freeSpot(size: { width: number; height: number }, wish: Point, taken: readonly Bounds[], within?: Bounds): Point | null {
	const fits = (p: Point) => {
		const box = { x: p.x, y: p.y, width: size.width, height: size.height };
		if (within && (box.x < within.x || box.y < within.y || box.x + box.width > within.x + within.width || box.y + box.height > within.y + within.height)) return false;
		return !taken.some((t) => meets(box, t, GAP));
	};
	const [x, y] = [snap(wish.x), snap(wish.y)];
	if (fits(wish)) return { x: wish.x, y: wish.y };
	for (let r = 0; r <= RINGS; r++) {
		let best: { p: Point; d: number } | null = null;
		for (let i = -r; i <= r; i++) {
			for (const [i2, j] of [[i, -r], [i, r], [-r, i], [r, i]]) {
				const p = { x: x + i2 * STEP, y: y + j * STEP };
				const d = i2 * i2 + j * j;
				if ((!best || d < best.d) && fits(p)) best = { p, d };
			}
		}
		if (best) return best.p;
	}
	return null;
}

/**
 * A place for block `b` inside `frame`. A full frame grows downward (and wider for a wide block), and
 * what then lies in its way moves by as much, so nothing overlaps that did not before.
 */
export function makeRoom(elements: readonly DrawElement[], frame: FrameElement, b: BlockElement, ignore: ReadonlySet<string>, wish: Point | null): { elements: DrawElement[]; at: Point } {
	const inside = elements.filter((e): e is BlockElement => isBlock(e) && e.frameId === frame.id && !ignore.has(e.id));
	const area = { x: frame.x + SIDE, y: frame.y + TOP, width: frame.width - SIDE * 2, height: frame.height - TOP - SIDE };
	const at = freeSpot(b, wish ?? { x: area.x + SIDE, y: area.y + SIDE }, inside, area);
	if (at) return { elements: elements.slice(), at };
	const bottom = Math.max(area.y, ...inside.map((e) => e.y + e.height + GAP));
	const spot = { x: Math.max(area.x, Math.min(snap(wish?.x ?? area.x), area.x + area.width - b.width)), y: Math.ceil(bottom / STEP) * STEP };
	const width = Math.max(frame.width, spot.x + b.width + SIDE - frame.x);
	const height = Math.max(frame.height, spot.y + b.height + SIDE - frame.y);
	let els = elements.slice();
	const outside = () => els.filter((e): e is BlockElement | FrameElement => !isConnector(e) && e.id !== frame.id && !ignore.has(e.id) && !(isBlock(e) && e.frameId === frame.id));
	const shift = (axis: "x" | "y", edge: number, by: number, grown: Bounds) => {
		if (by <= 0 || !outside().some((o) => o[axis] >= edge && meets(grown, o, 0))) return;
		const moving = outside().filter((o) => !(isBlock(o) && els.some((f) => isFrame(f) && f.id === o.frameId)) && o[axis] >= edge);
		const ids = new Set(moving.map((o) => o.id));
		for (const e of els) if (isBlock(e) && e.frameId && ids.has(e.frameId)) ids.add(e.id);
		els = translateElements(els, ids, axis === "x" ? by : 0, axis === "y" ? by : 0);
	};
	shift("y", frame.y + frame.height, height - frame.height, { ...frame, height });
	shift("x", frame.x + frame.width, width - frame.width, { ...frame, width, height });
	els = els.map((e) => (e.id === frame.id ? { ...frame, width, height } : e));
	return { elements: els, at: spot };
}
