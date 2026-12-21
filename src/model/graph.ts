import { isConnector, type DrawElement } from "./types";

export interface DependencyTrace {
	rootId: string;
	/** Blocks the root depends on (reached by walking connectors backwards). */
	upstream: Set<string>;
	/** Blocks that depend on the root (reached by walking connectors forwards). */
	downstream: Set<string>;
	/** Connectors on any upstream or downstream path. */
	connectors: Set<string>;
	/** Status line text instead of the upstream/downstream counts (graph analysis highlights). */
	label?: string;
	/** How many links away from the root each block and link is, and on which side. */
	hops?: Map<string, { side: "up" | "down"; n: number }>;
}

/**
 * Impact analysis for a block: everything reachable along connector direction (downstream) and
 * against it (upstream). Cycles are handled; a block in a cycle with the root is in both sets.
 */
export function traceDependencies(elements: readonly DrawElement[], rootId: string): DependencyTrace {
	const out = new Map<string, { to: string; conn: string }[]>();
	const inc = new Map<string, { to: string; conn: string }[]>();
	for (const el of elements) {
		if (!isConnector(el)) continue;
		if (!out.has(el.from.id)) out.set(el.from.id, []);
		if (!inc.has(el.to.id)) inc.set(el.to.id, []);
		out.get(el.from.id)?.push({ to: el.to.id, conn: el.id });
		inc.get(el.to.id)?.push({ to: el.from.id, conn: el.id });
	}
	const connectors = new Set<string>();
	const hops: NonNullable<DependencyTrace["hops"]> = new Map();
	// Breadth first, so the first visit is the shortest way. Whatever is on both sides (a cycle) counts as downstream.
	const walk = (adj: Map<string, { to: string; conn: string }[]>, side: "up" | "down"): Set<string> => {
		const seen = new Set<string>();
		const queue = [{ id: rootId, n: 0 }];
		const mark = (id: string, n: number) => {
			if (!hops.has(id)) hops.set(id, { side, n });
		};
		for (let i = 0; i < queue.length; i++) {
			const { id, n } = queue[i];
			for (const edge of adj.get(id) ?? []) {
				connectors.add(edge.conn);
				mark(edge.conn, n + 1);
				if (edge.to === rootId || seen.has(edge.to)) continue;
				seen.add(edge.to);
				mark(edge.to, n + 1);
				queue.push({ id: edge.to, n: n + 1 });
			}
		}
		return seen;
	};
	const downstream = walk(out, "down");
	const upstream = walk(inc, "up");
	return { rootId, upstream, downstream, connectors, hops };
}

/** Every element id that stays highlighted while a trace is shown. */
export function traceMembers(trace: DependencyTrace): Set<string> {
	return new Set([trace.rootId, ...trace.upstream, ...trace.downstream, ...trace.connectors]);
}
