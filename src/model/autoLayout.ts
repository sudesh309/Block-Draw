import { buildGraph, components, layers, type BlockGraph } from "./graphAnalysis";
import { isBlock, isFrame, type BlockElement, type DrawElement, type FrameElement } from "./types";

export type LayoutDirection = "right" | "down";

export interface LayoutOptions {
	direction: LayoutDirection;
	/** Only these blocks move (all blocks when absent). */
	only?: ReadonlySet<string>;
	/** Space between layers / between blocks in a layer, in canvas units. */
	layerGap?: number;
	nodeGap?: number;
	/** Positions are rounded to this step. */
	grid?: number;
}

export interface LayoutPatch {
	x?: number;
	y?: number;
	width?: number;
	height?: number;
}

/** Room left inside a frame around laid-out blocks; the top leaves room for the title. */
const FRAME_PAD = 30;
const FRAME_TITLE = 40;

/**
 * Layered ("Sugiyama") layout: links flow in one direction, blocks are ranked by their longest
 * chain of predecessors, then each layer is reordered to cut crossings. Every frame (and the
 * blocks outside frames) is laid out on its own and stays where it was; a frame grows to fit.
 * Returns the new position of every block that moves, and the new size of frames that grow.
 */
export function autoLayout(elements: readonly DrawElement[], opts: LayoutOptions): Map<string, LayoutPatch> {
	const layerGap = opts.layerGap ?? 80;
	const nodeGap = opts.nodeGap ?? 40;
	const grid = opts.grid ?? 10;
	const snap = (v: number) => (grid > 0 ? Math.round(v / grid) * grid : v);
	const down = opts.direction === "down";
	const main = (b: { width: number; height: number }) => (down ? b.height : b.width);
	const cross = (b: { width: number; height: number }) => (down ? b.width : b.height);

	const blocks = elements.filter((e): e is BlockElement => isBlock(e) && (!opts.only || opts.only.has(e.id)));
	const groups = new Map<string | null, BlockElement[]>();
	for (const b of blocks) {
		const list = groups.get(b.frameId) ?? [];
		list.push(b);
		groups.set(b.frameId, list);
	}

	const patches = new Map<string, LayoutPatch>();
	for (const [frameId, members] of groups) {
		if (members.length < 2) continue;
		const byId = new Map(members.map((b) => [b.id, b]));
		const g = buildGraph(elements, new Set(byId.keys()));
		const origin = { x: Math.min(...members.map((b) => b.x)), y: Math.min(...members.map((b) => b.y)) };
		const frame = elements.find((e): e is FrameElement => isFrame(e) && e.id === frameId);
		if (frame) {
			origin.x = Math.max(origin.x, frame.x + FRAME_PAD);
			origin.y = Math.max(origin.y, frame.y + FRAME_TITLE);
		}

		// Components side by side across the flow; lone blocks share one row after them.
		let offset = 0;
		const comps = components(g);
		const singles = comps.filter((c) => c.length === 1).flat();
		for (const comp of comps.filter((c) => c.length > 1)) {
			const placed = layoutComponent(g, comp, byId, { down, layerGap, nodeGap, main, cross });
			let extent = 0;
			for (const [id, p] of placed) {
				const b = byId.get(id) as BlockElement;
				const pos = down ? { x: origin.x + offset + p.cross, y: origin.y + p.main } : { x: origin.x + p.main, y: origin.y + offset + p.cross };
				patches.set(id, { x: snap(pos.x), y: snap(pos.y) });
				extent = Math.max(extent, p.cross + cross(b));
			}
			offset += extent + nodeGap * 2;
		}
		let along = 0;
		for (const id of readingSort(singles, byId)) {
			const b = byId.get(id) as BlockElement;
			const pos = down ? { x: origin.x + offset, y: origin.y + along } : { x: origin.x + along, y: origin.y + offset };
			patches.set(id, { x: snap(pos.x), y: snap(pos.y) });
			along += main(b) + nodeGap;
		}

		if (frame) {
			let right = frame.x + frame.width;
			let bottom = frame.y + frame.height;
			for (const b of members) {
				const p = patches.get(b.id);
				right = Math.max(right, (p?.x ?? b.x) + b.width + FRAME_PAD);
				bottom = Math.max(bottom, (p?.y ?? b.y) + b.height + FRAME_PAD);
			}
			if (right > frame.x + frame.width || bottom > frame.y + frame.height) {
				patches.set(frame.id, { width: snap(right - frame.x + grid / 2), height: snap(bottom - frame.y + grid / 2) });
			}
		}
	}
	for (const [id, p] of patches) {
		const el = elements.find((e) => e.id === id);
		if (isBlock(el) && p.x === el.x && p.y === el.y) patches.delete(id);
	}
	return patches;
}

function readingSort(ids: string[], byId: Map<string, BlockElement>): string[] {
	return [...ids].sort((a, b) => {
		const p = byId.get(a) as BlockElement;
		const q = byId.get(b) as BlockElement;
		return p.y - q.y || p.x - q.x;
	});
}

interface ComponentOpts {
	down: boolean;
	layerGap: number;
	nodeGap: number;
	main: (b: BlockElement) => number;
	cross: (b: BlockElement) => number;
}

/** Positions of one connected group: `main` along the flow, `cross` across it, from 0. */
function layoutComponent(full: BlockGraph, comp: string[], byId: Map<string, BlockElement>, o: ComponentOpts): Map<string, { main: number; cross: number }> {
	const members = new Set(comp);
	const g: BlockGraph = {
		nodes: full.nodes.filter((n) => members.has(n)),
		edges: full.edges.filter((e) => members.has(e.from)),
		out: full.out,
		inc: full.inc,
	};
	const rank = layers(g);
	const depth = Math.max(...rank.values()) + 1;
	const rows: string[][] = Array.from({ length: depth }, () => []);
	const crossPos = (id: string) => {
		const b = byId.get(id) as BlockElement;
		return o.down ? b.x : b.y;
	};
	for (const n of [...g.nodes].sort((a, b) => crossPos(a) - crossPos(b))) rows[rank.get(n) ?? 0].push(n);

	// Barycenter sweeps: order each layer by the mean position of its neighbours in the layer before.
	const position = new Map<string, number>();
	const index = () => rows.forEach((row) => row.forEach((n, i) => position.set(n, i)));
	index();
	const neighbours = (n: string, upward: boolean) =>
		upward ? (g.inc.get(n) ?? []).map((e) => e.from).concat((g.out.get(n) ?? []).filter((e) => (rank.get(e.to) ?? 0) < (rank.get(n) ?? 0)).map((e) => e.to))
		: (g.out.get(n) ?? []).map((e) => e.to).concat((g.inc.get(n) ?? []).filter((e) => (rank.get(e.from) ?? 0) > (rank.get(n) ?? 0)).map((e) => e.from));
	for (let sweep = 0; sweep < 8; sweep++) {
		const upward = sweep % 2 === 0;
		const order = upward ? rows.map((_, i) => i).slice(1) : rows.map((_, i) => i).reverse().slice(1);
		for (const r of order) {
			const near = rows[r].map((n) => {
				const adj = neighbours(n, upward).filter((m) => members.has(m) && rank.get(m) === r + (upward ? -1 : 1));
				const bary = adj.length ? adj.reduce((s, m) => s + (position.get(m) ?? 0), 0) / adj.length : (position.get(n) ?? 0);
				return { n, bary };
			});
			near.sort((a, b) => a.bary - b.bary);
			rows[r] = near.map((x) => x.n);
			index();
		}
	}

	// Layers along the flow; each layer centred across it on the widest one.
	const sizes = rows.map((row) => row.reduce((s, n) => s + o.cross(byId.get(n) as BlockElement), 0) + o.nodeGap * (row.length - 1));
	const widest = Math.max(...sizes);
	const result = new Map<string, { main: number; cross: number }>();
	let along = 0;
	rows.forEach((row, r) => {
		const thick = Math.max(...row.map((n) => o.main(byId.get(n) as BlockElement)));
		let at = (widest - sizes[r]) / 2;
		for (const n of row) {
			const b = byId.get(n) as BlockElement;
			result.set(n, { main: along + (thick - o.main(b)) / 2, cross: at });
			at += o.cross(b) + o.nodeGap;
		}
		along += thick + o.layerGap;
	});
	return result;
}
