import { autoLayout, type LayoutDirection } from "../../model/autoLayout";
import type { DependencyTrace } from "../../model/graph";
import { buildGraph, shortestPath, summarize, type GraphPath } from "../../model/graphAnalysis";
import { updateElements, type ElementPatch } from "../../model/ops";
import { isBlock, isConnector, type DrawElement } from "../../model/types";
import { shortcut } from "../commands";
import { clearEl, el } from "../dom";
import type { Editor } from "../Editor";
import { iconButton } from "./controls";

interface Highlight {
	key: string;
	label: string;
	nodes: Set<string>;
	edges: Set<string>;
}

/**
 * Lays out the selected blocks (two or more) or the whole drawing along its links, as one undo
 * step. Bends on links between moved blocks are dropped: they belonged to the old places.
 */
export function arrangeBlocks(ed: Editor, direction: LayoutDirection): boolean {
	if (ed.options.readOnly) return false;
	const picked = ed.selectedBlocks();
	const only = picked.length > 1 ? new Set(picked.map((b) => b.id)) : undefined;
	const patches: Map<string, ElementPatch> = autoLayout(ed.elements, { direction, only, grid: ed.options.gridSize || 10 });
	if (!patches.size) return false;
	const next = updateElements(ed.elements, patches).map((e) => (isConnector(e) && e.waypoints && (patches.has(e.from.id) || patches.has(e.to.id)) ? dropWaypoints(e) : e));
	ed.commit(next);
	ed.zoomToFit({ animate: true });
	return true;
}

function dropWaypoints(e: DrawElement): DrawElement {
	if (!isConnector(e)) return e;
	const { waypoints: _, ...rest } = e;
	return rest;
}

/** Graph panel: auto-layout, and the shape of the diagram (critical path, loops, hubs, orphans). */
export class GraphPanel {
	readonly el: HTMLDivElement;
	private body: HTMLDivElement;
	private shown: Highlight | null = null;
	private seen: readonly DrawElement[] | null = null;
	private selKey = "";

	constructor(private readonly ed: Editor) {
		this.el = el("div", "bd-graph-panel bd-panel", ed.root);
		const head = el("div", "bd-panel-head", this.el);
		el("div", "bd-panel-title", head, "Graph");
		iconButton(head, "close", "Close", () => this.toggle(false));
		this.body = el("div", "bd-graph-body", this.el);
		ed.listen(this.el, "pointerdown", (e) => e.stopPropagation());
	}

	isOpen(): boolean {
		return this.el.classList.contains("is-open");
	}

	toggle(open = !this.isOpen()): void {
		this.el.classList.toggle("is-open", open);
		this.seen = null;
		if (!open) this.clearHighlight();
		this.ed.requestRender();
	}

	/** The highlighted analysis, drawn like a dependency trace (null when none). */
	trace(): DependencyTrace | null {
		const h = this.shown;
		if (!h) return null;
		const nodes = new Set([...h.nodes].filter((id) => isBlock(this.ed.byId.get(id))));
		return { rootId: "", upstream: new Set(), downstream: nodes, connectors: h.edges, label: `${h.label} — ${shortcut("cancel")} to clear` };
	}

	clearHighlight(): boolean {
		if (!this.shown) return false;
		this.shown = null;
		this.seen = null;
		this.ed.requestRender();
		return true;
	}

	private highlight(key: string, label: string, path: GraphPath): void {
		this.shown = this.shown?.key === key ? null : { key, label, nodes: new Set(path.nodes), edges: new Set(path.edges) };
		this.seen = null;
		this.ed.root.focus({ preventScroll: true });
		this.ed.requestRender();
	}

	update(): void {
		const ed = this.ed;
		if (!this.isOpen() || ed.pointer.isBusy()) return; // while dragging, once at the end is enough
		const selKey = ed.selectedBlocks().map((b) => b.id).join(",");
		if (this.seen === ed.elements && this.selKey === selKey) return;
		this.seen = ed.elements;
		this.selKey = selKey;
		clearEl(this.body);
		const g = buildGraph(ed.elements);
		const s = summarize(g);
		const name = (id: string) => {
			const b = ed.byId.get(id);
			return (isBlock(b) && b.title.trim().split("\n")[0]) || "Untitled";
		};

		if (!ed.options.readOnly) {
			const picked = ed.selectedBlocks().length;
			el("div", "bd-graph-section", this.body, picked > 1 ? `Arrange the ${picked} selected blocks` : "Arrange all blocks by their links");
			const row = el("div", "bd-graph-actions", this.body);
			const button = (text: string, title: string, run: () => void) => {
				const b = el("button", "bd-graph-button", row, text);
				b.type = "button";
				b.title = title;
				b.addEventListener("click", () => {
					run();
					ed.root.focus({ preventScroll: true });
				});
			};
			button("→ Left to right", `Auto-layout, flowing right — ${shortcut("layout-right")}`, () => arrangeBlocks(ed, "right"));
			button("↓ Top to bottom", `Auto-layout, flowing down — ${shortcut("layout-down")}`, () => arrangeBlocks(ed, "down"));
		}

		el("div", "bd-graph-section", this.body, "Analysis");
		el("div", "bd-graph-stats", this.body, `${s.blocks} blocks · ${s.links} links · ${s.components} ${s.components === 1 ? "group" : "groups"} · ${s.sources} entry · ${s.sinks} exit · density ${(s.density * 100).toFixed(1)}%`);
		const item = (key: string, label: string, meta: string, path: GraphPath | null, warn = false) => {
			const r = el("div", "bd-graph-item", this.body);
			r.classList.toggle("is-active", this.shown?.key === key);
			r.classList.toggle("is-warning", warn);
			r.classList.toggle("is-disabled", !path);
			el("span", "bd-graph-label", r, label);
			el("span", "bd-graph-meta", r, meta);
			if (path) r.addEventListener("click", () => this.highlight(key, label, path));
		};

		const c = s.critical;
		item("critical", "Critical path", c.edges.length ? `${c.nodes.length} blocks: ${name(c.nodes[0])} → ${name(c.nodes[c.nodes.length - 1])}` : "no links yet", c.edges.length ? c : null);
		if (!s.cycles.length) item("cycles", "Loops", "none — the flow is acyclic", null);
		s.cycles.forEach((cy, i) => item(`cycle:${i}`, `Loop ${i + 1}`, cy.nodes.map(name).join(" ↔ "), cy, true));
		item("orphans", "Unlinked blocks", s.orphans.length ? s.orphans.map(name).join(", ") : "none", s.orphans.length ? { nodes: s.orphans, edges: [] } : null, s.orphans.length > 0);
		for (const h of s.hubs.slice(0, 5)) {
			const edges = g.edges.filter((e) => e.from === h.id || e.to === h.id);
			const near = { nodes: [h.id, ...edges.map((e) => (e.from === h.id ? e.to : e.from))], edges: edges.map((e) => e.id) };
			item(`hub:${h.id}`, `Hub: ${name(h.id)}`, `${h.in} in · ${h.out} out`, near);
		}

		const picked = ed.selectedBlocks();
		if (picked.length === 2) {
			const p = shortestPath(g, picked[0].id, picked[1].id);
			const label = `Path ${name(picked[0].id)} → ${name(picked[1].id)}`;
			item(`path:${picked[0].id}:${picked[1].id}`, label, p ? `${p.edges.length} ${p.edges.length === 1 ? "link" : "links"}${p.directed ? "" : " (ignoring direction)"}` : "not connected", p);
		} else {
			el("div", "bd-graph-note", this.body, "Select two blocks to find the shortest path between them.");
		}
	}
}
