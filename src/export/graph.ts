import { readingOrder } from "./json";
import { isBlock, isConnector, isFrame, type BlockElement, type BlockShape, type ConnectorElement, type DrawingFile, type FrameElement } from "../model/types";

/*
 * Graph exports: the blocks and links of a drawing as text other tools read (Mermaid, Graphviz DOT,
 * PlantUML, GraphML). Frames become groups (subgraphs, clusters, packages, nested graphs); links
 * keep their label, direction and dash style. Ids are short and stable within one export.
 */

export type GraphFormat = "mermaid" | "dot" | "plantuml" | "graphml";

interface GraphModel {
	frames: { frame: FrameElement; key: string; blocks: BlockElement[] }[];
	loose: BlockElement[];
	links: ConnectorElement[];
	key: Map<string, string>;
}

function model(file: DrawingFile): GraphModel {
	const blocks = file.elements.filter(isBlock);
	const frames = file.elements.filter(isFrame);
	const frameIds = new Set(frames.map((f) => f.id));
	const blockIds = new Set(blocks.map((b) => b.id));
	const key = new Map<string, string>();
	frames.forEach((f, i) => key.set(f.id, `f${i + 1}`));
	const ordered: GraphModel["frames"] = frames.map((frame) => ({ frame, key: key.get(frame.id) as string, blocks: readingOrder(blocks.filter((b) => b.frameId === frame.id)) }));
	const loose = readingOrder(blocks.filter((b) => !b.frameId || !frameIds.has(b.frameId)));
	let n = 0;
	for (const b of [...ordered.flatMap((f) => f.blocks), ...loose]) key.set(b.id, `b${++n}`);
	const links = file.elements.filter((e): e is ConnectorElement => isConnector(e) && blockIds.has(e.from.id) && blockIds.has(e.to.id));
	return { frames: ordered, loose, links, key };
}

/** Block text on one line per paragraph: tag first (as «tag»), then the title. */
function caption(b: BlockElement): string[] {
	const lines = b.title.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	if (b.tag.trim()) lines.unshift(`«${b.tag.trim()}»`);
	return lines.length ? lines : [" "];
}

const isColor = (c: string) => /^#[0-9a-f]{3,8}$/i.test(c);

/* ------------------------------------------------------------- Mermaid */

const MERMAID_SHAPE: Record<BlockShape, [string, string]> = {
	rounded: ["(", ")"],
	rectangle: ["[", "]"],
	ellipse: ["([", "])"],
	diamond: ["{", "}"],
	parallelogram: ["[/", "/]"],
	hexagon: ["{{", "}}"],
	cylinder: ["[(", ")]"],
	text: ["[", "]"],
};

const MERMAID_ENTITY: Record<string, string> = { '"': "#quot;", "<": "#lt;", ">": "#gt;", "#": "#35;" };
/** A "1. " or "- " start would make Mermaid show "Unsupported markdown: list" instead: a no-break space prevents that. */
const mermaidText = (s: string) => s.replace(/^(\d+[.)]|[-+*]|#+)\s/, "$1\u00a0").replace(/["<>#]/g, (c) => MERMAID_ENTITY[c]);

export function toMermaid(file: DrawingFile, direction: "LR" | "TD" = "LR"): string {
	const m = model(file);
	const out = [`flowchart ${direction}`];
	const node = (b: BlockElement, indent: string) => {
		const [open, close] = MERMAID_SHAPE[b.shape];
		out.push(`${indent}${m.key.get(b.id)}${open}"${caption(b).map(mermaidText).join("<br/>")}"${close}`);
	};
	for (const f of m.frames) {
		out.push(`  subgraph ${f.key}["${mermaidText(f.frame.title.trim() || "Frame")}"]`);
		for (const b of f.blocks) node(b, "    ");
		out.push("  end");
	}
	for (const b of m.loose) node(b, "  ");
	m.links.forEach((c) => {
		// Mermaid has no arrow at the start only: such a link is written the other way round.
		const flip = c.style.startArrow !== "none" && c.style.endArrow === "none";
		const [from, to] = flip ? [c.to.id, c.from.id] : [c.from.id, c.to.id];
		const start = !flip && c.style.startArrow !== "none";
		const end = flip || c.style.endArrow !== "none";
		const dashed = c.style.strokeStyle !== "solid";
		const body = dashed ? "-.-" : "--";
		const arrow = `${start ? "<" : ""}${body}${end ? ">" : dashed ? "" : "-"}`;
		const label = c.label.trim() ? `|"${mermaidText(c.label.trim().replace(/\s+/g, " "))}"|` : "";
		out.push(`  ${m.key.get(from)} ${arrow}${label} ${m.key.get(to)}`);
	});
	for (const b of [...m.frames.flatMap((f) => f.blocks), ...m.loose]) {
		const parts = [isColor(b.style.fill) && `fill:${b.style.fill}`, isColor(b.style.stroke) && `stroke:${b.style.stroke}`].filter(Boolean);
		if (parts.length) out.push(`  style ${m.key.get(b.id)} ${parts.join(",")}`);
	}
	return out.join("\n") + "\n";
}

/* --------------------------------------------------------- Graphviz DOT */

const DOT_SHAPE: Record<BlockShape, string> = {
	rounded: 'box, style="rounded,filled"',
	rectangle: 'box, style="filled"',
	ellipse: 'ellipse, style="filled"',
	diamond: 'diamond, style="filled"',
	parallelogram: 'parallelogram, style="filled"',
	hexagon: 'hexagon, style="filled"',
	cylinder: 'cylinder, style="filled"',
	text: 'plaintext, style=""',
};

const dotText = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n|\r/g, "\\n");

export function toDot(file: DrawingFile, direction: "LR" | "TB" = "LR"): string {
	const m = model(file);
	const out = ["digraph BlockDraw {", `  rankdir=${direction};`, '  node [fontname="Helvetica", fillcolor="white"];', '  edge [fontname="Helvetica"];'];
	const node = (b: BlockElement, indent: string) => {
		const attrs = [`label="${dotText(caption(b).join("\n"))}"`, `shape=${DOT_SHAPE[b.shape]}`];
		if (isColor(b.style.fill)) attrs.push(`fillcolor="${b.style.fill}"`);
		if (isColor(b.style.stroke)) attrs.push(`color="${b.style.stroke}"`);
		if (b.description.trim()) attrs.push(`tooltip="${dotText(b.description.trim())}"`);
		out.push(`${indent}${m.key.get(b.id)} [${attrs.join(", ")}];`);
	};
	for (const f of m.frames) {
		out.push(`  subgraph cluster_${f.key} {`, `    label="${dotText(f.frame.title.trim())}";`, '    style="rounded";');
		for (const b of f.blocks) node(b, "    ");
		out.push("  }");
	}
	for (const b of m.loose) node(b, "  ");
	for (const c of m.links) {
		const attrs: string[] = [];
		if (c.label.trim()) attrs.push(`label="${dotText(c.label.trim())}"`);
		if (c.style.strokeStyle !== "solid") attrs.push(`style=${c.style.strokeStyle}`);
		const start = c.style.startArrow !== "none";
		const end = c.style.endArrow !== "none";
		if (start || !end) attrs.push(`dir=${start && end ? "both" : start ? "back" : "none"}`);
		if (isColor(c.style.stroke)) attrs.push(`color="${c.style.stroke}"`);
		out.push(`  ${m.key.get(c.from.id)} -> ${m.key.get(c.to.id)}${attrs.length ? ` [${attrs.join(", ")}]` : ""};`);
	}
	out.push("}");
	return out.join("\n") + "\n";
}

/* ------------------------------------------------------------ PlantUML */

const PLANTUML_SHAPE: Record<BlockShape, string> = {
	rounded: "rectangle",
	rectangle: "rectangle",
	ellipse: "usecase",
	diamond: "hexagon",
	parallelogram: "card",
	hexagon: "hexagon",
	cylinder: "database",
	text: "label",
};

const pumlText = (s: string) => s.replace(/"/g, "'").replace(/\r?\n|\r/g, "\\n");

export function toPlantUml(file: DrawingFile, direction: "LR" | "TD" = "LR"): string {
	const m = model(file);
	const out = ["@startuml", direction === "LR" ? "left to right direction" : "top to bottom direction", "skinparam roundcorner 12"];
	const node = (b: BlockElement, indent: string) => {
		const color = isColor(b.style.fill) ? ` ${b.style.fill}` : "";
		out.push(`${indent}${PLANTUML_SHAPE[b.shape]} "${pumlText(caption(b).join("\n"))}" as ${m.key.get(b.id)}${color}`);
	};
	for (const f of m.frames) {
		out.push(`package "${pumlText(f.frame.title.trim() || "Frame")}" {`);
		for (const b of f.blocks) node(b, "  ");
		out.push("}");
	}
	for (const b of m.loose) node(b, "");
	for (const c of m.links) {
		const start = c.style.startArrow !== "none";
		const end = c.style.endArrow !== "none";
		const body = c.style.strokeStyle === "solid" ? "--" : "..";
		const arrow = `${start ? "<" : ""}${body}${end ? ">" : ""}`;
		out.push(`${m.key.get(c.from.id)} ${arrow} ${m.key.get(c.to.id)}${c.label.trim() ? ` : ${pumlText(c.label.trim())}` : ""}`);
	}
	out.push("@enduml");
	return out.join("\n") + "\n";
}

/* ------------------------------------------------------------- GraphML */

/** Escaped for XML, without the control characters XML does not allow. */
// eslint-disable-next-line no-control-regex -- removes characters that are invalid in XML
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c] as string);

/** GraphML with nested graphs for frames; opens in yEd, Gephi, Cytoscape and NetworkX. */
export function toGraphMl(file: DrawingFile): string {
	const m = model(file);
	const keys: [string, "node" | "edge" | "graph", string, string][] = [
		["d0", "node", "label", "string"],
		["d1", "node", "tag", "string"],
		["d2", "node", "description", "string"],
		["d3", "node", "shape", "string"],
		["d4", "node", "fill", "string"],
		["d5", "node", "x", "double"],
		["d6", "node", "y", "double"],
		["d7", "node", "width", "double"],
		["d8", "node", "height", "double"],
		["d9", "node", "kind", "string"],
		["e0", "edge", "label", "string"],
		["e1", "edge", "style", "string"],
	];
	const out = [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">',
		...keys.map(([id, kind, name, type]) => `  <key id="${id}" for="${kind}" attr.name="${name}" attr.type="${type}"/>`),
		'  <graph id="G" edgedefault="directed">',
	];
	const data = (indent: string, k: string, v: string | number) => out.push(`${indent}<data key="${k}">${xml(String(v))}</data>`);
	const node = (b: BlockElement, indent: string) => {
		out.push(`${indent}<node id="${m.key.get(b.id)}">`);
		const i = indent + "  ";
		data(i, "d9", "block");
		data(i, "d0", b.title);
		if (b.tag) data(i, "d1", b.tag);
		if (b.description) data(i, "d2", b.description);
		data(i, "d3", b.shape);
		if (isColor(b.style.fill)) data(i, "d4", b.style.fill);
		data(i, "d5", b.x);
		data(i, "d6", b.y);
		data(i, "d7", b.width);
		data(i, "d8", b.height);
		out.push(`${indent}</node>`);
	};
	for (const f of m.frames) {
		out.push(`    <node id="${f.key}">`);
		data("      ", "d9", "frame");
		data("      ", "d0", f.frame.title);
		out.push(`      <graph id="${f.key}:" edgedefault="directed">`);
		for (const b of f.blocks) node(b, "        ");
		out.push("      </graph>", "    </node>");
	}
	for (const b of m.loose) node(b, "    ");
	m.links.forEach((c, i) => {
		out.push(`    <edge id="e${i + 1}" source="${m.key.get(c.from.id)}" target="${m.key.get(c.to.id)}">`);
		if (c.label) data("      ", "e0", c.label);
		data("      ", "e1", c.style.strokeStyle);
		out.push("    </edge>");
	});
	out.push("  </graph>", "</graphml>");
	return out.join("\n") + "\n";
}

export const GRAPH_EXPORTS: Record<GraphFormat, { extension: string; name: string; render: (file: DrawingFile) => string }> = {
	mermaid: { extension: "mmd", name: "Mermaid", render: (f) => toMermaid(f) },
	dot: { extension: "dot", name: "Graphviz DOT", render: (f) => toDot(f) },
	plantuml: { extension: "puml", name: "PlantUML", render: (f) => toPlantUml(f) },
	graphml: { extension: "graphml", name: "GraphML", render: toGraphMl },
};
