import type { BlockShape } from "./types";

/*
 * Diagrams written as text (docs/TEXT.md). This file reads the text into plain data;
 * diagramBuild.ts turns that into elements and diagramWrite.ts writes a drawing as text.
 */

export interface TextNode {
	/** What other lines call the block: its short name, or its name in lower case. */
	key: string;
	title: string;
	/** Key of the frame it is in. */
	frame: string | null;
	/* A field that is undefined is not carried by the text, so an existing block keeps its own. */
	tag?: string;
	shape?: BlockShape;
	description?: string;
	comment?: string;
	/** `frame:<key of a frame>`, `[[note]]` or a URL. */
	link?: string | null;
	/** A fill color; null when the text names none. */
	color?: string | null;
	properties?: [string, string][];
}

export interface TextFrame {
	key: string;
	title: string;
	description?: string;
}

/** `-` solid, `.` dashed, `~` animated. */
export type LineKind = "-" | "." | "~";

export interface TextLink {
	from: string;
	to: string;
	line: LineKind;
	/** Arrowheads: none, at `to`, or at both ends. */
	heads: 0 | 1 | 2;
	label: string;
}

export interface Problem {
	line: number;
	text: string;
}

export interface DiagramText {
	nodes: TextNode[];
	frames: TextFrame[];
	links: TextLink[];
	/** Arrange everything along the links, in this direction. */
	layout: "right" | "down" | null;
	theme: string | null;
	problems: Problem[];
}

export const TEXT_COLORS: Record<string, string> = {
	blue: "#a5d8ff",
	green: "#b2f2bb",
	yellow: "#ffec99",
	orange: "#ffd8a8",
	red: "#ffc9c9",
	pink: "#fcc2d7",
	violet: "#d0bfff",
	grey: "#e9ecef",
	white: "#ffffff",
	none: "transparent",
};

export const TEXT_SHAPES: Record<string, BlockShape> = {
	database: "cylinder",
	decision: "diamond",
	ellipse: "ellipse",
	rectangle: "rectangle",
	hexagon: "hexagon",
	input: "parallelogram",
	text: "text",
	rounded: "rounded",
	cylinder: "cylinder",
	diamond: "diamond",
	circle: "ellipse",
	box: "rectangle",
	parallelogram: "parallelogram",
};

const THEMES = ["3d", "minimal", "futuristic", "classic"];
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Arrows with a head work without spaces around them; plain lines need the spaces ("sign-in", "1..2"). */
const ARROW = /<-->|-\.->|-->|<->|<\.\.>|<~>|\.\.>|~>|->|<\.\.|<~|<-|\s(?:---|--|\.\.|~~)(?=\s)/g;

/** The text with everything in quotes or square brackets blanked out, so separators in there do not count. */
export const blankQuoted = (s: string) => s.replace(/"(?:\\.|[^"\\])*"?|\[[^\]]*\]*/g, (m) => "\u0001".repeat(m.length));

export const unquote = (s: string): string => {
	const m = /^"((?:\\.|[^"\\])*)"$/.exec(s.trim());
	return m ? m[1].replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c)) : s.trim();
};

/** Splits at the matches of `at` that are outside quotes and brackets. */
function splitOutside(s: string, at: RegExp): string[] {
	const out: string[] = [];
	let from = 0;
	for (const m of blankQuoted(s).matchAll(at)) {
		out.push(s.slice(from, m.index));
		from = m.index + m[0].length;
	}
	out.push(s.slice(from));
	return out.map((p) => p.trim());
}

export const keyOf = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Whether a line has an arrow outside quotes. */
export const hasArrow = (line: string) => blankQuoted(line).search(ARROW) >= 0;

export function parseDiagramText(source: string): DiagramText {
	const d: DiagramText = { nodes: [], frames: [], links: [], layout: null, theme: null, problems: [] };
	const nodes = new Map<string, TextNode>();
	const frames = new Map<string, TextFrame>();
	const settled = new Set<TextNode>();
	const linkLines = new Map<TextNode, number>();
	let frame: TextFrame | null = null;
	let frameIndent = 0;
	let line = 0;
	const problem = (text: string) => void d.problems.push({ line, text });

	/** `short = Name [type] (shape)`, every part but the name optional. */
	const spec = (text: string): { alias: string | null; title: string; tag: string | null; shape: BlockShape | null } => {
		let rest = text.trim();
		const alias = /^([\p{L}_][\p{L}\p{N}_-]*)\s*=\s*/u.exec(rest);
		if (alias) rest = rest.slice(alias[0].length);
		let tag: string | null = null;
		let shape: BlockShape | null = null;
		for (;;) {
			const t = /\s*\[([^[\]]*)\]$/.exec(rest);
			const s = /\s*\((\w+)\)$/.exec(rest);
			if (t && tag === null) {
				tag = t[1].trim();
				rest = rest.slice(0, t.index);
			} else if (s && shape === null && s[1].toLowerCase() in TEXT_SHAPES) {
				shape = TEXT_SHAPES[s[1].toLowerCase()];
				rest = rest.slice(0, s.index);
			} else break;
		}
		return { alias: alias ? alias[1] : null, title: unquote(rest), tag, shape };
	};

	const node = (text: string, own: boolean): TextNode | null => {
		const s = spec(text);
		if (!s.title && !s.alias) {
			problem("a block's name is missing");
			return null;
		}
		const key = keyOf(s.alias ?? s.title);
		let n = nodes.get(key);
		if (!n) {
			n = { key, title: s.title, frame: null, tag: "", shape: "rounded", description: "", comment: "", link: null, color: null, properties: [] };
			nodes.set(key, n);
			if (s.alias && s.title && !nodes.has(keyOf(s.title))) nodes.set(keyOf(s.title), n);
			d.nodes.push(n);
		} else if (s.alias && s.title) n.title = s.title;
		if (s.tag !== null) n.tag = s.tag;
		if (s.shape) n.shape = s.shape;
		// A line of its own says where a block belongs; being named in a link only counts without one.
		if (frame && (!n.frame || (own && !settled.has(n)))) n.frame = frame.key;
		if (frame && own) settled.add(n);
		return n;
	};

	const setting = (n: TextNode, rawKey: string, value: string) => {
		const key = rawKey.trim();
		// a quoted name is always a property, also when it is one of the words below
		switch (key.startsWith('"') ? "" : key.toLowerCase()) {
			case "type":
				n.tag = value;
				return;
			case "description":
				n.description = value;
				return;
			case "comment":
				n.comment = value;
				return;
			case "link": {
				const f = /^frame\s+(.+)$/.exec(value);
				linkLines.set(n, line);
				n.link = f ? `frame:${keyOf(unquote(f[1]))}` : value || null;
				return;
			}
			case "shape":
				if (value.toLowerCase() in TEXT_SHAPES) n.shape = TEXT_SHAPES[value.toLowerCase()];
				else problem(`there is no shape “${value}”; use ${Object.keys(TEXT_SHAPES).slice(0, 8).join(", ")}`);
				return;
			case "color":
			case "colour":
				if (value.toLowerCase() in TEXT_COLORS) n.color = TEXT_COLORS[value.toLowerCase()];
				else if (COLOR.test(value)) n.color = value.toLowerCase();
				else problem(`there is no color “${value}”; use ${Object.keys(TEXT_COLORS).join(", ")} or #rrggbb`);
				return;
		}
		const name = unquote(key);
		if (!name) return problem("a property's name is missing");
		n.properties = [...(n.properties ?? []).filter(([k]) => k !== name), [name, value]];
	};

	const details = (n: TextNode, text: string) => {
		if (!/^[^=]*[^=\s][^=]*=/.test(blankQuoted(text))) {
			n.description = unquote(text);
			return;
		}
		for (const part of splitOutside(text, /,(?=[^,=]+=)/g)) {
			const at = blankQuoted(part).indexOf("=");
			if (at < 0) problem(`“${part}” needs the form name = value`);
			else setting(n, part.slice(0, at), unquote(part.slice(at + 1)));
		}
	};

	const links = (head: string, label: string) => {
		const arrows = [...blankQuoted(head).matchAll(ARROW)].map((m) => m[0].trim());
		const groups = splitOutside(head, ARROW).map((g) => splitOutside(g, /,/g).map((n) => node(n, false)));
		arrows.forEach((arrow, i) => {
			const kind: LineKind = arrow.includes("~") ? "~" : arrow.includes(".") ? "." : "-";
			const start = arrow.startsWith("<");
			const end = arrow.endsWith(">");
			for (const a of groups[i]) {
				for (const b of groups[i + 1]) {
					if (!a || !b) continue;
					if (a === b) {
						problem(`“${a.title}” cannot be linked to itself`);
						continue;
					}
					const [from, to] = start && !end ? [b, a] : [a, b];
					d.links.push({ from: from.key, to: to.key, line: kind, heads: start && end ? 2 : start || end ? 1 : 0, label });
				}
			}
		});
	};

	for (const raw of source.split(/\r\n|\r|\n/)) {
		line++;
		const text = raw.trim();
		if (!text || text.startsWith("#") || text.startsWith("//")) continue;
		const indent = raw.length - raw.trimStart().length;
		if (frame && indent <= frameIndent) frame = null;
		if ((text.replace(/\\./g, "").match(/"/g) ?? []).length % 2) {
			problem('a closing " is missing');
			continue;
		}
		const word = /^(theme|layout)\s+(\S+)$/.exec(text);
		if (word?.[1] === "theme") {
			if (THEMES.includes(word[2].toLowerCase())) d.theme = word[2].toLowerCase();
			else problem(`there is no theme “${word[2]}”; use ${THEMES.join(", ")}`);
			continue;
		}
		if (word) {
			if (word[2] === "right" || word[2] === "down") d.layout = word[2];
			else problem("layout is right or down");
			continue;
		}
		const colon = blankQuoted(text).search(/:(\s|$)/);
		const head = (colon < 0 ? text : text.slice(0, colon)).trim();
		const tail = colon < 0 ? "" : text.slice(colon + 1).trim();
		if (/^frame(\s|$)/.test(head) && !hasArrow(head)) {
			const s = spec(head.slice(5));
			frameIndent = indent;
			if (!s.title && !s.alias) {
				problem("a frame's name is missing");
				continue;
			}
			const key = keyOf(s.alias ?? s.title);
			frame = frames.get(key) ?? null;
			if (!frame) {
				frame = { key, title: s.title, description: "" };
				frames.set(key, frame);
				d.frames.push(frame);
			}
			if (tail) frame.description = unquote(tail);
			continue;
		}
		if (hasArrow(head)) {
			links(head, unquote(tail));
			continue;
		}
		for (const n of splitOutside(head, /,/g).map((t) => node(t, true))) if (n && tail) details(n, tail);
	}
	for (const n of d.nodes) {
		if (!n.link?.startsWith("frame:") || frames.has(n.link.slice(6))) continue;
		d.problems.push({ line: linkLines.get(n) ?? 0, text: `“${n.title}” links to the frame “${n.link.slice(6)}”, which is not in the text` });
		n.link = null;
	}
	return d;
}

/**
 * Whether the text of a `blockdraw` code block is a diagram. The other forms name a drawing file: a
 * `file:` line, or the file's name on a line of its own, each with `frame:` and `height:` lines.
 */
export function isDiagramText(source: string): boolean {
	const lines = source.split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
	if (lines.some((l) => /^file\s*:/i.test(l)) || /\.blockdraw(?:[#|][^\]]*)?(?:\]\])?$/i.test(lines[0] ?? "")) return false;
	const own = lines.filter((l) => !/^(?:frame|height)\s*:/i.test(l));
	return own.length > 1 || own.some((l) => hasArrow(l) || /^frame\s/.test(l));
}
