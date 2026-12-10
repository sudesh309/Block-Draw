import { isBlock, isConnector, type DrawElement } from "./types";

/** One link between two blocks. */
export interface GraphEdge {
	id: string;
	from: string;
	to: string;
}

/** The blocks of a drawing and the links between them, as a directed graph. */
export interface BlockGraph {
	/** Block ids, in drawing order. */
	nodes: string[];
	edges: GraphEdge[];
	/** Edges leaving / entering each block. */
	out: Map<string, GraphEdge[]>;
	inc: Map<string, GraphEdge[]>;
}

/** A run of blocks and the links between them, in order. */
export interface GraphPath {
	nodes: string[];
	edges: string[];
}

/** Builds the graph from the elements. Links whose ends are not both blocks are left out. */
export function buildGraph(elements: readonly DrawElement[], only?: ReadonlySet<string>): BlockGraph {
	const nodes = elements.filter((e) => isBlock(e) && (!only || only.has(e.id))).map((e) => e.id);
	const known = new Set(nodes);
	const out = new Map<string, GraphEdge[]>(nodes.map((n) => [n, []]));
	const inc = new Map<string, GraphEdge[]>(nodes.map((n) => [n, []]));
	const edges: GraphEdge[] = [];
	for (const e of elements) {
		if (!isConnector(e) || !known.has(e.from.id) || !known.has(e.to.id)) continue;
		const edge = { id: e.id, from: e.from.id, to: e.to.id };
		edges.push(edge);
		out.get(edge.from)?.push(edge);
		inc.get(edge.to)?.push(edge);
	}
	return { nodes, edges, out, inc };
}

/** Strongly connected components (Tarjan, iterative so deep chains cannot overflow the stack). */
export function stronglyConnected(g: BlockGraph): string[][] {
	const index = new Map<string, number>();
	const low = new Map<string, number>();
	const onStack = new Set<string>();
	const stack: string[] = [];
	const result: string[][] = [];
	let next = 0;
	for (const root of g.nodes) {
		if (index.has(root)) continue;
		const work: { node: string; edge: number }[] = [{ node: root, edge: 0 }];
		index.set(root, next);
		low.set(root, next++);
		stack.push(root);
		onStack.add(root);
		while (work.length) {
			const top = work[work.length - 1];
			const edges = g.out.get(top.node) ?? [];
			if (top.edge < edges.length) {
				const to = edges[top.edge++].to;
				if (!index.has(to)) {
					index.set(to, next);
					low.set(to, next++);
					stack.push(to);
					onStack.add(to);
					work.push({ node: to, edge: 0 });
				} else if (onStack.has(to)) {
					low.set(top.node, Math.min(low.get(top.node) as number, index.get(to) as number));
				}
				continue;
			}
			work.pop();
			if (work.length) {
				const parent = work[work.length - 1].node;
				low.set(parent, Math.min(low.get(parent) as number, low.get(top.node) as number));
			}
			if (low.get(top.node) === index.get(top.node)) {
				const comp: string[] = [];
				let n: string;
				do {
					n = stack.pop() as string;
					onStack.delete(n);
					comp.push(n);
				} while (n !== top.node);
				result.push(comp);
			}
		}
	}
	return result;
}

/** Groups of blocks that depend on each other in a loop (a block linked to itself counts). */
export function findCycles(g: BlockGraph): GraphPath[] {
	return stronglyConnected(g)
		.filter((c) => c.length > 1 || (g.out.get(c[0]) ?? []).some((e) => e.to === c[0]))
		.map((c) => {
			const members = new Set(c);
			const edges = g.edges.filter((e) => members.has(e.from) && members.has(e.to)).map((e) => e.id);
			return { nodes: g.nodes.filter((n) => members.has(n)), edges };
		});
}

/**
 * Links that close a loop, found by a depth-first walk from the sources: reversing them makes the
 * graph acyclic. Used for layering and the critical path.
 */
export function backEdges(g: BlockGraph): Set<string> {
	const state = new Map<string, 1 | 2>();
	const back = new Set<string>();
	const roots = [...g.nodes.filter((n) => !(g.inc.get(n) ?? []).length), ...g.nodes];
	for (const root of roots) {
		if (state.has(root)) continue;
		const work: { node: string; edge: number }[] = [{ node: root, edge: 0 }];
		state.set(root, 1);
		while (work.length) {
			const top = work[work.length - 1];
			const edges = g.out.get(top.node) ?? [];
			if (top.edge < edges.length) {
				const e = edges[top.edge++];
				const s = state.get(e.to);
				if (s === 1) back.add(e.id);
				else if (s === undefined) {
					state.set(e.to, 1);
					work.push({ node: e.to, edge: 0 });
				}
				continue;
			}
			state.set(top.node, 2);
			work.pop();
		}
	}
	return back;
}

/** Nodes in an order where every (non-back) edge points forward. */
function topoOrder(g: BlockGraph, back: Set<string>): string[] {
	const indeg = new Map(g.nodes.map((n) => [n, 0]));
	for (const e of g.edges) if (!back.has(e.id)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
	const queue = g.nodes.filter((n) => indeg.get(n) === 0);
	const order: string[] = [];
	for (let i = 0; i < queue.length; i++) {
		const n = queue[i];
		order.push(n);
		for (const e of g.out.get(n) ?? []) {
			if (back.has(e.id)) continue;
			const d = (indeg.get(e.to) ?? 0) - 1;
			indeg.set(e.to, d);
			if (d === 0) queue.push(e.to);
		}
	}
	return order;
}

/** Layer of every block: 0 for sources, otherwise one more than its deepest predecessor. */
export function layers(g: BlockGraph): Map<string, number> {
	const back = backEdges(g);
	const rank = new Map<string, number>();
	for (const n of topoOrder(g, back)) {
		let r = 0;
		for (const e of g.inc.get(n) ?? []) if (!back.has(e.id)) r = Math.max(r, (rank.get(e.from) ?? 0) + 1);
		rank.set(n, r);
	}
	return rank;
}

/** The longest chain of links (the critical path); loops are cut where they close. */
export function criticalPath(g: BlockGraph): GraphPath {
	const back = backEdges(g);
	const best = new Map<string, { len: number; via: GraphEdge | null }>();
	let end: string | null = null;
	for (const n of topoOrder(g, back)) {
		let cur = { len: 0, via: null as GraphEdge | null };
		for (const e of g.inc.get(n) ?? []) {
			if (back.has(e.id)) continue;
			const len = (best.get(e.from)?.len ?? 0) + 1;
			if (len > cur.len) cur = { len, via: e };
		}
		best.set(n, cur);
		if (end === null || cur.len > (best.get(end)?.len ?? 0)) end = n;
	}
	const path: GraphPath = { nodes: [], edges: [] };
	for (let n = end; n !== null; ) {
		path.nodes.unshift(n);
		const via: GraphEdge | null = best.get(n)?.via ?? null;
		if (!via) break;
		path.edges.unshift(via.id);
		n = via.from;
	}
	return path.edges.length ? path : { nodes: [], edges: [] };
}

/**
 * Fewest links from one block to another, following link direction; when no directed route
 * exists the links are walked both ways. Null when the blocks are not connected at all.
 */
export function shortestPath(g: BlockGraph, from: string, to: string): (GraphPath & { directed: boolean }) | null {
	const search = (directed: boolean) => {
		const prev = new Map<string, GraphEdge | null>([[from, null]]);
		const queue = [from];
		for (let i = 0; i < queue.length && !prev.has(to); i++) {
			const n = queue[i];
			const steps = [...(g.out.get(n) ?? []).map((e) => [e, e.to] as const), ...(directed ? [] : (g.inc.get(n) ?? []).map((e) => [e, e.from] as const))];
			for (const [e, m] of steps) {
				if (prev.has(m)) continue;
				prev.set(m, e);
				queue.push(m);
			}
		}
		if (!prev.has(to)) return null;
		const path: GraphPath = { nodes: [to], edges: [] };
		for (let n = to, e = prev.get(n); e; e = prev.get(n)) {
			n = e.to === n ? e.from : e.to;
			path.nodes.unshift(n);
			path.edges.unshift(e.id);
		}
		return { ...path, directed };
	};
	return search(true) ?? search(false);
}

export interface Degree {
	id: string;
	in: number;
	out: number;
}

/** Blocks by number of links, most connected first; blocks without links are left out. */
export function hubs(g: BlockGraph): Degree[] {
	return g.nodes
		.map((id) => ({ id, in: g.inc.get(id)?.length ?? 0, out: g.out.get(id)?.length ?? 0 }))
		.filter((d) => d.in + d.out > 0)
		.sort((a, b) => b.in + b.out - (a.in + a.out));
}

/** Blocks with no links at all. */
export function orphans(g: BlockGraph): string[] {
	return g.nodes.filter((n) => !g.out.get(n)?.length && !g.inc.get(n)?.length);
}

/** Groups of blocks connected to each other (ignoring direction), largest first. */
export function components(g: BlockGraph): string[][] {
	const seen = new Set<string>();
	const result: string[][] = [];
	for (const root of g.nodes) {
		if (seen.has(root)) continue;
		const comp = [root];
		seen.add(root);
		for (let i = 0; i < comp.length; i++) {
			for (const e of [...(g.out.get(comp[i]) ?? []), ...(g.inc.get(comp[i]) ?? [])]) {
				for (const m of [e.from, e.to]) {
					if (seen.has(m)) continue;
					seen.add(m);
					comp.push(m);
				}
			}
		}
		result.push(comp);
	}
	return result.sort((a, b) => b.length - a.length);
}

export interface GraphSummary {
	blocks: number;
	links: number;
	components: number;
	sources: number;
	sinks: number;
	cycles: GraphPath[];
	critical: GraphPath;
	hubs: Degree[];
	orphans: string[];
	/** Links per block pair possible (0–1), for directed graphs. */
	density: number;
}

export function summarize(g: BlockGraph): GraphSummary {
	const n = g.nodes.length;
	const linked = (m: Map<string, GraphEdge[]>, id: string) => (m.get(id) ?? []).length > 0;
	return {
		blocks: n,
		links: g.edges.length,
		components: components(g).length,
		sources: g.nodes.filter((id) => !linked(g.inc, id) && linked(g.out, id)).length,
		sinks: g.nodes.filter((id) => !linked(g.out, id) && linked(g.inc, id)).length,
		cycles: findCycles(g),
		critical: criticalPath(g),
		hubs: hubs(g),
		orphans: orphans(g),
		density: n > 1 ? g.edges.length / (n * (n - 1)) : 0,
	};
}
