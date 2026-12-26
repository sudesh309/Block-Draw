import { blankQuoted, hasArrow, keyOf, TEXT_COLORS, TEXT_SHAPES, type LineKind } from "./diagramText";
import { parseFrameLink } from "./links";
import { DEFAULT_BLOCK_STYLE, isBlock, isConnector, isFrame, type BlockElement, type ConnectorElement, type DrawElement } from "./types";

export interface WrittenDiagram {
	text: string;
	/** The element each key in the text stands for ("block:orders", "frame:after payment"). */
	refs: Map<string, string>;
}

const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r\n|\r|\n/g, "\\n")}"`;
const awkward = (s: string) => s !== s.trim() || /["\n\r]/.test(s);
const isShapeWord = (s: string) => (/\((\w+)\)$/.exec(s)?.[1] ?? "").toLowerCase() in TEXT_SHAPES;

function writeName(name: string): string {
	const plain = name && !awkward(name) && !/[,[\]=]|:(\s|$)|^(#|\/\/)|^(frame|theme|layout)(\s|$)|\s{2}/.test(name) && !hasArrow(` ${name} `) && !isShapeWord(name);
	return plain ? name : quote(name);
}
const writeValue = (v: string) => (v === "" || awkward(v) || /[,=]/.test(blankQuoted(v)) || v.includes("[") && /[,=]/.test(v) ? quote(v) : v);
const SETTINGS = new Set(["type", "description", "comment", "link", "shape", "color", "colour"]);
const writeKey = (k: string) => (awkward(k) || /[,=[\]]|:(\s|$)/.test(k) || SETTINGS.has(k.toLowerCase()) ? quote(k) : k);

/** How the text draws a link: its line, its arrowheads, and which end comes first. */
export function linkShape(c: ConnectorElement): { from: string; to: string; line: LineKind; heads: 0 | 1 | 2 } {
	const start = c.style.startArrow !== "none";
	const end = c.style.endArrow !== "none";
	const [from, to] = start && !end ? [c.to.id, c.from.id] : [c.from.id, c.to.id];
	return { from, to, line: c.style.flow ? "~" : c.style.strokeStyle === "solid" ? "-" : ".", heads: start && end ? 2 : start || end ? 1 : 0 };
}

const ARROWS: Record<LineKind, [string, string, string]> = { "-": ["--", "->", "<->"], ".": ["..", "..>", "<..>"], "~": ["~~", "~>", "<~>"] };
const colorName = (fill: string) => (fill === DEFAULT_BLOCK_STYLE.fill ? null : (Object.keys(TEXT_COLORS).find((k) => TEXT_COLORS[k] === fill.toLowerCase()) ?? null));
const shapeName = (b: BlockElement) => Object.keys(TEXT_SHAPES).find((k) => TEXT_SHAPES[k] === b.shape) as string;

/**
 * A drawing as text that parseDiagramText reads back. Positions, sizes and custom styles are not in it;
 * with `colors`, fills that have no name are written as #rrggbb.
 */
export function writeDiagram(elements: readonly DrawElement[], opts: { colors?: boolean } = {}): WrittenDiagram {
	const refs = new Map<string, string>();
	const called = new Map<string, string>();
	/** Gives an element its name in the text; a second one with the same name gets a short name. */
	const declare = (kind: "block" | "frame", id: string, title: string, short: string): string => {
		const taken = (k: string) => refs.has(`${kind}:${k}`);
		let key = keyOf(title);
		let shown = writeName(title);
		if (!key || taken(key)) {
			let n = 1;
			while (taken(`${short}${n}`)) n++;
			key = `${short}${n}`;
			called.set(id, key);
			shown = `${key} = ${shown}`;
		} else called.set(id, shown);
		refs.set(`${kind}:${key}`, id);
		return shown;
	};
	const frames = elements.filter(isFrame);
	const blocks = elements.filter(isBlock);
	const links = elements.filter(isConnector);
	const frameNames = new Map(frames.map((f) => [f.id, declare("frame", f.id, f.title, "frame")]));
	const names = new Map(blocks.map((b) => [b.id, declare("block", b.id, b.title, "block")]));

	const blockLine = (b: BlockElement): string => {
		const head = `${names.get(b.id)}${/[[\]]/.test(b.tag) || awkward(b.tag) || !b.tag ? "" : ` [${b.tag}]`}${b.shape === "rounded" ? "" : ` (${shapeName(b)})`}`;
		const parts: string[] = [];
		if (/[[\]]/.test(b.tag) || awkward(b.tag)) parts.push(`type = ${quote(b.tag)}`);
		const custom = opts.colors && /^#[0-9a-f]{3,6}$/i.test(b.style.fill) && b.style.fill !== DEFAULT_BLOCK_STYLE.fill ? b.style.fill : null;
		const color = colorName(b.style.fill) ?? custom;
		if (color) parts.push(`color = ${color}`);
		const target = b.link ? parseFrameLink(b.link) : null;
		if (target) {
			const name = called.get(target);
			if (name) parts.push(`link = frame ${name}`);
		} else if (b.link) parts.push(`link = ${writeValue(b.link)}`);
		for (const [k, v] of b.properties ?? []) parts.push(`${writeKey(k)} = ${writeValue(v)}`);
		if (b.comment) parts.push(`comment = ${writeValue(b.comment)}`);
		if (!b.description) return parts.length ? `${head}: ${parts.join(", ")}` : head;
		if (parts.length) return `${head}: ${[...parts, `description = ${writeValue(b.description)}`].join(", ")}`;
		return `${head}: ${awkward(b.description) || b.description.includes("=") ? quote(b.description) : b.description}`;
	};
	const linkLine = (c: ConnectorElement): string => {
		const s = linkShape(c);
		const label = c.label ? `: ${awkward(c.label) ? quote(c.label) : c.label}` : "";
		return `${called.get(s.from)} ${ARROWS[s.line][s.heads]} ${called.get(s.to)}${label}`;
	};

	const frameOf = new Map(blocks.map((b) => [b.id, b.frameId && frameNames.has(b.frameId) ? b.frameId : null]));
	const home = (c: ConnectorElement) => (frameOf.get(c.from.id) === frameOf.get(c.to.id) ? (frameOf.get(c.from.id) ?? null) : null);
	const sections: string[][] = frames.map((f) => [
		`frame ${frameNames.get(f.id)}${f.description ? `: ${awkward(f.description) ? quote(f.description) : f.description}` : ""}`,
		...blocks.filter((b) => frameOf.get(b.id) === f.id).map((b) => `  ${blockLine(b)}`),
		...links.filter((c) => home(c) === f.id).map((c) => `  ${linkLine(c)}`),
	]);
	sections.push(blocks.filter((b) => !frameOf.get(b.id)).map(blockLine));
	sections.push(links.filter((c) => !home(c)).map(linkLine));
	return { text: sections.filter((s) => s.length).map((s) => `${s.join("\n")}\n`).join("\n"), refs };
}
