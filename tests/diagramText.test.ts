import { describe, expect, it } from "vitest";
import { DRAWN } from "../src/editor/blocks";
import { segmentCrossesBox } from "../src/geometry/geom";
import { toMermaid } from "../src/export/graph";
import { buildDiagram } from "../src/model/diagramBuild";
import { parseDiagramText } from "../src/model/diagramText";
import { writeDiagram } from "../src/model/diagramWrite";
import { createEmptyDrawing } from "../src/model/file";
import { isMermaid, parseMermaid } from "../src/model/mermaidRead";
import { isBlock, isConnector, isFrame, type BlockElement, type Bounds, type DrawElement } from "../src/model/types";
import { routeFor } from "../src/render/elements";
import { block, connector, frame } from "./helpers";

const SHOP = `
# what happens to an order
frame Placing an order: Start here
  Shop website [Next.js] -> Order service [Go]: checkout
  Order service -> Card payment [Stripe], Orders [PostgreSQL] (database)

frame After payment
  Order service ..> Paid orders [Queue] (hexagon): paid
  Paid orders -> Warehouse, Confirmation email

Order service: owner = Orders team, link = frame After payment
Warehouse: color = green
`;
const build = (text: string, existing?: DrawElement[], refs?: ReadonlyMap<string, string>) => {
	const d = parseDiagramText(text);
	expect(d.problems).toEqual([]);
	return buildDiagram(d, { existing, refs, ...DRAWN }).elements;
};
const named = (els: readonly DrawElement[], title: string) => els.find((e): e is BlockElement => isBlock(e) && e.title === title) as BlockElement;
const meets = (a: Bounds, b: Bounds) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Nothing covers anything: blocks among each other, frames among each other, and each block is inside its own frame only. */
function expectTidy(els: readonly DrawElement[]) {
	const blocks = els.filter(isBlock);
	const frames = els.filter(isFrame);
	blocks.forEach((a, i) => blocks.slice(i + 1).forEach((b) => expect(meets(a, b), `${a.title} / ${b.title}`).toBe(false)));
	frames.forEach((a, i) => frames.slice(i + 1).forEach((b) => expect(meets(a, b), `${a.title} / ${b.title}`).toBe(false)));
	for (const b of blocks) {
		for (const f of frames) {
			const inside = b.x >= f.x && b.y >= f.y && b.x + b.width <= f.x + f.width && b.y + b.height <= f.y + f.height;
			expect(b.frameId === f.id ? inside : !meets(b, f), `${b.title} in ${f.title}`).toBe(true);
		}
	}
}

describe("reading a diagram written as text", () => {
	it("makes blocks, frames, links, types, shapes and properties", () => {
		const els = build(SHOP);
		expect(els.filter(isFrame).map((f) => [f.title, f.description])).toEqual([["Placing an order", "Start here"], ["After payment", ""]]);
		expect(els.filter(isBlock).map((b) => b.title)).toEqual(["Shop website", "Order service", "Card payment", "Orders", "Paid orders", "Warehouse", "Confirmation email"]);
		const order = named(els, "Order service");
		expect(order.tag).toBe("Go");
		expect(order.properties).toEqual([["owner", "Orders team"]]);
		expect(order.link).toBe(`frame:${els.filter(isFrame)[1].id}`);
		expect(order.frameId).toBe(els.filter(isFrame)[0].id);
		expect(named(els, "Orders").shape).toBe("cylinder");
		expect(named(els, "Warehouse").style.fill).toBe("#b2f2bb");
		const links = els.filter(isConnector);
		expect(links.length).toBe(6);
		expect(links[0].label).toBe("checkout");
		expect(links[3].style.strokeStyle).toBe("dashed");
		expectTidy(els);
	});

	it("understands every arrow, chains, lists and short names", () => {
		const d = parseDiagramText("a -> b -> c\na, b -- d: x\ndb = Order database (database)\na <-> db\na <- db\na..>c\na ~> c\na<..>b\na --> d");
		expect(d.problems).toEqual([]);
		expect(d.links.map((l) => `${l.from}${l.line}${l.heads}${l.to}`)).toEqual(["a-1b", "b-1c", "a-0d", "b-0d", "a-2db", "db-1a", "a.1c", "a~1c", "a.2b", "a-1d"]);
		expect(d.nodes.find((n) => n.key === "db")?.title).toBe("Order database");
	});

	it("leaves hyphens, dots, colons, brackets and quotes in names alone", () => {
		const d = parseDiagramText('Sign-in page -> API v1.2..3 (EU)\n"a -> b, c" -> "two\\nlines"\nBackup 10:30 -> https://x.io/a: see https://y.io, or = not');
		expect(d.problems).toEqual([]);
		expect(d.nodes.map((n) => n.title)).toEqual(["Sign-in page", "API v1.2..3 (EU)", "a -> b, c", "two\nlines", "Backup 10:30", "https://x.io/a"]);
		expect(d.links[2].label).toBe("see https://y.io, or = not");
	});

	it("reads a description, and properties with commas in their values", () => {
		const d = parseDiagramText('A: Takes orders, day and night\nB: owner = Smith, John, link = [[Notes, 2024]], "color" = teal');
		expect(d.nodes[0].description).toBe("Takes orders, day and night");
		expect(d.nodes[1].properties).toEqual([["owner", "Smith, John"], ["color", "teal"]]);
		expect(d.nodes[1].link).toBe("[[Notes, 2024]]");
	});

	it("says which line is wrong and still reads the rest", () => {
		const d = parseDiagramText('A -> A\nB: color = mauve\nC ->\n"open\nframe\ntheme dark\nD -> E\nD: link = frame Nowhere');
		expect(d.problems.map((p) => p.line)).toEqual([1, 2, 3, 4, 5, 6, 8]);
		expect(d.links).toHaveLength(1);
	});

	it("ends a frame where the indentation ends, and accepts an indented whole", () => {
		const d = parseDiagramText("\tframe F\n\t\tA -> B\n\tC");
		expect(d.nodes.map((n) => n.frame)).toEqual(["f", "f", null]);
	});

	it("survives anything typed into it", () => {
		const bits = ["frame", "a", "->", "<-", ":", "=", ",", '"', "[", "]", "(", ")", "..", "~>", "\n", "  ", "database", "layout", "down", "#", "\\", "link", "é"];
		let seed = 7;
		const rnd = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
		for (let i = 0; i < 3000; i++) {
			const text = Array.from({ length: rnd(25) }, () => bits[rnd(bits.length)]).join(rnd(2) ? " " : "");
			const els = buildDiagram(parseDiagramText(text)).elements;
			expect(new Set(els.map((e) => e.id)).size).toBe(els.length);
			buildDiagram(parseMermaid(`graph LR\n${text}`));
		}
	});
});

describe("arranging", () => {
	it("never overlaps, for generated diagrams with loops and many frames", () => {
		for (let n = 2; n < 40; n += 3) {
			const lines: string[] = [];
			for (let i = 0; i < n; i++) lines.push(`${i % 5 ? "  " : `frame F${i}\n  `}B${i} -> B${(i * 7 + 3) % n === i ? "x" : (i * 7 + 3) % n}`);
			lines.push("Loose -> B0", "Alone");
			expectTidy(build(lines.join("\n")));
		}
	});

	/** Pairs of a link and a block it runs through. */
	const runThrough = (els: readonly DrawElement[]) => {
		const byId = new Map(els.filter(isBlock).map((b) => [b.id, b]));
		return els.filter(isConnector).flatMap((c) => {
			const p = routeFor(c, byId.get(c.from.id) as BlockElement, byId.get(c.to.id) as BlockElement).points;
			return [...byId.values()].filter((b) => b.id !== c.from.id && b.id !== c.to.id && p.some((q, i) => i > 0 && segmentCrossesBox(p[i - 1], q, b))).map((b) => `${c.label} ${b.title}`);
		});
	};

	it("leads links around the blocks in between, also after a block was added", () => {
		const els = build("frame F\n  A -> B: one\n  B -> C: two\n  C -> D: three\n  A -> D: over\nframe G\n  D ..> E\n  B -> E: far");
		expect(runThrough(els)).toEqual([]);
		const w = writeDiagram(els);
		const next = build(w.text.replace("  C\n", "  C -> New\n  New -> A\n"), els, w.refs);
		expect(runThrough(next)).toEqual([]);
		for (let n = 5; n < 30; n += 4) {
			const many = build(Array.from({ length: n * 2 }, (_, i) => `B${i % n} -> B${(i * 5 + 1) % n === i % n ? "x" : (i * 5 + 1) % n}: l${i}`).join("\n"));
			expect(runThrough(many)).toEqual([]);
		}
	});

	it("draws a link and the link back apart", () => {
		const els = build("A -> B: go\nB -> A: back");
		const [a, b] = els.filter(isBlock);
		const [go, back] = els.filter(isConnector);
		expect(routeFor(go, a, b).labelPos.y).not.toBe(routeFor(back, b, a).labelPos.y);
	});

	it("goes down with `layout down`", () => {
		const els = build("layout down\nA -> B");
		expect(named(els, "B").y).toBeGreaterThan(named(els, "A").y);
		expect(named(els, "B").x).toBe(named(els, "A").x);
	});
});

describe("changing a drawing through its text", () => {
	const start = () => build(SHOP);
	const edit = (els: DrawElement[], change: (text: string) => string) => {
		const w = writeDiagram(els);
		return build(change(w.text), els, w.refs);
	};

	it("applying the text unchanged changes nothing at all", () => {
		const els = start();
		const again = edit(els, (t) => t);
		expect(again).toHaveLength(els.length);
		again.forEach((e, i) => expect(e).toBe(els[i]));
	});

	it("puts a new block next to what it is linked to, without covering anything or moving the rest", () => {
		const els = start();
		const next = edit(els, (t) => t.replace("frame After payment\n", "frame After payment\n  Paid orders -> Invoice\n  Paid orders -> Refund desk\n  Audit log\n"));
		expectTidy(next);
		for (const e of els.filter(isBlock)) expect(named(next, e.title)).toBe(e);
		expect(named(next, "Invoice").frameId).toBe(named(next, "Warehouse").frameId);
	});

	it("makes a full frame larger, and what is in its way moves", () => {
		const els = [frame("f", 0, 0, 240, 140), block("a", 40, 50, { frameId: "f" }), frame("g", 0, 160, 240, 140), block("b", 40, 210, { frameId: "g" }), block("c", 300, 50)];
		const next = edit(els, (t) => t.replace("  A\n", `  A\n${Array.from({ length: 6 }, (_, i) => `  New ${i}\n`).join("")}`));
		expectTidy(next);
		expect(named(next, "C")).toBe(els[4]);
	});

	it("a renamed block stays the same block, with its picture, place and links", () => {
		const image = "data:image/png;base64,AAAA";
		const els = [block("a", 0, 0), block("b", 300, 0, { image }), connector("l", "a", "b")];
		const next = edit(els, (t) => t.replace(/\bB\b/g, "Better"));
		expect(next.find((e) => e.id === "b")).toMatchObject({ title: "Better", x: 300, y: 0, image });
		expect(next.find((e) => e.id === "l")).toBe(els[2]);
	});

	it("keeps colors, bends and comments the text does not carry, and changes only what it says", () => {
		const base = block("a", 0, 0);
		const els = [{ ...base, style: { ...base.style, fill: "#123456" } }, block("b", 300, 0), connector("l", "a", "b", { label: "old", comment: "why", waypoints: [{ x: 5, y: 5 }] })];
		const next = edit(els, (t) => t.replace("old", "new"));
		expect(next[0]).toBe(els[0]);
		expect(next[2]).toEqual({ ...els[2], label: "new" });
		const dashed = edit(els, (t) => t.replace("->", "..>"));
		expect(dashed[2]).toMatchObject({ id: "l", waypoints: [{ x: 5, y: 5 }], style: { strokeStyle: "dashed", endArrow: "arrow" } });
	});

	it("deletes what is no longer in the text, and keeps blocks whose frame went", () => {
		const els = start();
		const next = edit(els, (t) => t.replace(/^frame After payment.*\n/m, "").replace(/^ {2}(Paid|Ware|Conf)/gm, "$1").replace("link = frame After payment, ", "").replace(/^.*Card payment.*\n/gm, ""));
		expect(next.filter(isFrame)).toHaveLength(1);
		expect(named(next, "Warehouse").frameId).toBeNull();
		expect(named(next, "Card payment")).toBeUndefined();
		expectTidy(next);
	});

	it("moves a block to another frame", () => {
		const els = start();
		const next = edit(els, (t) => t.replace("  Card payment [Stripe]\n", "").replace("frame After payment\n", "frame After payment\n  Card payment [Stripe]\n"));
		expect(named(next, "Card payment").id).toBe(named(els, "Card payment").id);
		expect(named(next, "Card payment").frameId).toBe(named(next, "Warehouse").frameId);
		expectTidy(next);
	});

	it("tells blocks with the same name, or none, apart", () => {
		const els = [block("a", 0, 0, { title: "Same" }), block("b", 300, 0, { title: "Same" }), block("c", 600, 0, { title: "" }), connector("l", "b", "c")];
		const next = edit(els, (t) => t);
		next.forEach((e, i) => expect(e).toBe(els[i]));
	});

	it("writes awkward names and values so that they read back the same", () => {
		const odd = ["a, b", "x -> y", "frame it", "theme", "# one", 'say "hi"', "back\\slash", "two\nlines", " edge ", "k = v", "Note: this", "Orders [EU]", "The (database)", "a  b", "ends:", "-- a", "// b", "[x]", "a\\nb"];
		const els: DrawElement[] = odd.flatMap((t, i) => [
			block(`b${i}`, i * 300, 0, { title: t, tag: t, description: t, comment: t, properties: [[t.trim(), t], ["link", t]] }),
			frame(`f${i}`, i * 300, 500, 100, 100, { title: t, description: t }),
			...(i ? [connector(`l${i}`, `b${i - 1}`, `b${i}`, { label: t })] : []),
		]);
		const next = edit(els, (t) => t);
		expect(next).toEqual(els);
	});
});

describe("Mermaid flowcharts", () => {
	it("are told apart from Block Draw's text", () => {
		expect(isMermaid("graph TD\n A-->B")).toBe(true);
		expect(isMermaid("%% note\nflowchart LR\nA-->B")).toBe(true);
		expect(isMermaid("graph database -> API")).toBe(false);
		expect(isMermaid("sequenceDiagram\nA->>B: hi")).toBe(false);
	});

	it("reads shapes, labels, subgraphs, chains, styles and links", () => {
		const d = parseMermaid(`flowchart TD
  %% comment
  A[Start] --> B{"Paid?"}
  B -->|yes| C[(Orders)] & D([Mail]):::soft
  B -- no --> A; C -.-> E((End))
  subgraph one [The first]
    direction LR
    E ==> F
  end
  F <--> A
  A --- F
  style A fill:#f9f,stroke:#333
  classDef soft fill:#eeeeee
  click A href "https://example.com" _blank
`);
		expect(d.problems).toEqual([]);
		expect(d.layout).toBe("down");
		expect(d.nodes.map((n) => [n.key, n.title, n.shape, n.frame])).toEqual([
			["A", "Start", "rectangle", null],
			["B", "Paid?", "diamond", null],
			["C", "Orders", "cylinder", null],
			["D", "Mail", "ellipse", null],
			["E", "End", "ellipse", "one"],
			["F", "F", "rectangle", "one"],
		]);
		expect(d.links.map((l) => `${l.from}${l.line}${l.heads}${l.to}${l.label}`)).toEqual(["A-1B", "B-1Cyes", "B-1Dyes", "B-1Ano", "C.1E", "E-1F", "F-2A", "A-0F"]);
		expect(d.nodes[0]).toMatchObject({ color: "#f9f", link: "https://example.com" });
		expect(d.nodes[3].color).toBe("#eeeeee");
	});

	it("reads back what Block Draw exports", () => {
		const els = build(SHOP);
		const d = parseMermaid(toMermaid({ ...createEmptyDrawing(), elements: els }));
		expect(d.problems).toEqual([]);
		const back = buildDiagram(d).elements;
		expectTidy(back);
		const facts = (list: readonly DrawElement[]) => {
			const title = (id: string | null) => list.find((e): e is BlockElement => e.id === id)?.title;
			return [list.filter(isBlock).map((b) => [b.title, b.tag, b.shape, title(b.frameId), b.style.fill].join()).sort(), list.filter(isConnector).map((c) => [title(c.from.id), title(c.to.id), c.label, c.style.strokeStyle].join()).sort()];
		};
		expect(facts(back)).toEqual(facts(els));
	});
});
