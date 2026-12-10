import { describe, expect, it } from "vitest";
import { autoLayout } from "../src/model/autoLayout";
import { buildGraph, components, criticalPath, findCycles, hubs, layers, orphans, shortestPath, summarize } from "../src/model/graphAnalysis";
import { toDot, toGraphMl, toMermaid, toPlantUml } from "../src/export/graph";
import { createEmptyDrawing } from "../src/model/file";
import type { ConnectorElement, DrawElement } from "../src/model/types";
import { block, connector, frame } from "./helpers";

const chain = (): DrawElement[] => [
	block("a", 0, 0),
	block("b", 300, 0),
	block("c", 600, 0),
	block("d", 300, 200),
	block("lone", 900, 400),
	connector("ab", "a", "b"),
	connector("bc", "b", "c"),
	connector("ad", "a", "d"),
	connector("dc", "d", "c"),
	connector("cb", "c", "b"),
];

describe("graph analysis", () => {
	it("finds loops, the critical path, hubs and unlinked blocks", () => {
		const g = buildGraph(chain());
		expect(findCycles(g)).toEqual([{ nodes: ["b", "c"], edges: ["bc", "cb"] }]);
		expect(orphans(g)).toEqual(["lone"]);
		expect(hubs(g).slice(0, 2)).toEqual([{ id: "b", in: 2, out: 1 }, { id: "c", in: 2, out: 1 }]);
		const path = criticalPath(g);
		expect(path.nodes[0]).toBe("a");
		expect(path.edges).toHaveLength(path.nodes.length - 1);
		expect(path.nodes.length).toBe(3);
		expect(components(g).map((c) => c.length)).toEqual([4, 1]);
	});

	it("counts a block linked to itself as a loop", () => {
		const g = buildGraph([block("a", 0, 0), connector("aa", "a", "a")]);
		expect(findCycles(g)).toEqual([{ nodes: ["a"], edges: ["aa"] }]);
	});

	it("finds the shortest path, falling back to undirected when needed", () => {
		const g = buildGraph(chain());
		expect(shortestPath(g, "a", "c")).toEqual({ nodes: ["a", "b", "c"], edges: ["ab", "bc"], directed: true });
		expect(shortestPath(g, "c", "a")).toMatchObject({ directed: false, nodes: ["c", "b", "a"], edges: ["cb", "ab"] });
		expect(shortestPath(g, "a", "lone")).toBeNull();
	});

	it("ranks layers past loops and handles long chains without recursion", () => {
		const els: DrawElement[] = [];
		for (let i = 0; i < 5000; i++) els.push(block(`n${i}`, i, 0));
		for (let i = 1; i < 5000; i++) els.push(connector(`e${i}`, `n${i - 1}`, `n${i}`));
		const g = buildGraph(els);
		expect(layers(g).get("n4999")).toBe(4999);
		expect(findCycles(g)).toEqual([]);
		expect(summarize(g).critical.edges).toHaveLength(4999);
	});
});

describe("auto-layout", () => {
	it("puts each layer further along the flow and keeps blocks apart", () => {
		const els = chain();
		const patches = autoLayout(els, { direction: "right" });
		const at = (id: string) => {
			const b = els.find((e) => e.id === id) as { x: number; y: number };
			return { ...b, ...patches.get(id) };
		};
		expect(at("a").x).toBeLessThan(at("b").x);
		expect(at("b").x).toBe(at("d").x);
		expect(at("b").x).toBeLessThan(at("c").x);
		expect(Math.abs(at("b").y - at("d").y)).toBeGreaterThanOrEqual(80);
		for (const p of patches.values()) {
			expect((p.x ?? 0) % 10).toBe(0);
			expect((p.y ?? 0) % 10).toBe(0);
		}
	});

	it("flows downwards, only moves the given blocks and grows a frame to fit", () => {
		const els: DrawElement[] = [frame("f", 0, 0, 200, 150), block("a", 20, 40, { frameId: "f" }), block("b", 20, 40, { frameId: "f" }), block("x", 900, 900), connector("ab", "a", "b")];
		const patches = autoLayout(els, { direction: "down", only: new Set(["a", "b"]) });
		expect(patches.has("x")).toBe(false);
		const b = patches.get("b");
		expect(b?.y).toBeGreaterThanOrEqual(40 + 80 + 80);
		const f = patches.get("f");
		expect(f?.height).toBeGreaterThanOrEqual((b?.y ?? 0) + 80);
	});
});

const dashed = (c: ConnectorElement): ConnectorElement => ({ ...c, style: { ...c.style, strokeStyle: "dashed" } });

describe("graph exports", () => {
	const drawing = () => {
		const d = createEmptyDrawing();
		d.elements = [
			frame("f", 0, 0, 800, 400, { title: "Checkout" }),
			block("api", 20, 40, { frameId: "f", title: 'API "v2"', tag: "Service", shape: "rounded" }),
			block("db", 300, 40, { frameId: "f", title: "Orders", shape: "cylinder" }),
			block("ui", 0, 600, { title: "Web <app>", shape: "diamond" }),
			connector("c1", "ui", "api", { label: "calls" }),
			dashed(connector("c2", "api", "db")),
		];
		return d;
	};

	it("writes Mermaid with frames as subgraphs and escaped text", () => {
		const text = toMermaid(drawing());
		expect(text).toContain("flowchart LR");
		expect(text).toContain('subgraph f1["Checkout"]');
		expect(text).toContain('b1("«Service»<br/>API #quot;v2#quot;")');
		expect(text).toContain('b2[("Orders")]');
		expect(text).toContain('b3{"Web #lt;app#gt;"}');
		expect(text).toContain('b3 -->|"calls"| b1');
		expect(text).toContain("b1 -.-> b2");
	});

	it("writes Graphviz DOT with clusters", () => {
		const text = toDot(drawing());
		expect(text).toMatch(/^digraph BlockDraw \{/);
		expect(text).toContain("subgraph cluster_f1 {");
		expect(text).toContain('label="«Service»\\nAPI \\"v2\\""');
		expect(text).toContain('b3 -> b1 [label="calls"];');
		expect(text).toContain("b1 -> b2 [style=dashed];");
	});

	it("writes PlantUML with packages", () => {
		const text = toPlantUml(drawing());
		expect(text.startsWith("@startuml\n")).toBe(true);
		expect(text).toContain('package "Checkout" {');
		expect(text).toContain('database "Orders" as b2');
		expect(text).toContain("b3 --> b1 : calls");
		expect(text).toContain("b1 ..> b2");
		expect(text.trim().endsWith("@enduml")).toBe(true);
	});

	it("writes well-formed GraphML with frames as nested graphs", () => {
		const text = toGraphMl(drawing());
		expect(text).toContain('<graph id="f1:" edgedefault="directed">');
		expect(text).toContain('<data key="d0">API &quot;v2&quot;</data>');
		expect(text).toContain('<data key="d0">Web &lt;app&gt;</data>');
		expect(text).toContain('<edge id="e1" source="b3" target="b1">');
		const opened = (text.match(/<(node|graph|edge)\b[^/]*?>/g) ?? []).length;
		const closed = (text.match(/<\/(node|graph|edge)>/g) ?? []).length;
		expect(opened).toBe(closed);
	});
});
