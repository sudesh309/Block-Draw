import type { DiagramText, LineKind, TextNode } from "./diagramText";
import type { BlockShape } from "./types";

/*
 * Reads Mermaid flowcharts into the same data as Block Draw's own text: blocks with their shape and
 * fill, subgraphs as frames, links with label, line and arrowheads. Other Mermaid diagrams are refused.
 */

export const isMermaid = (source: string) => /^\s*(?:(?:%%.*|---[\s\S]*?\n---|```mermaid)\s*\n\s*)*(?:flowchart|graph)(?:\s+(?:TB|TD|BT|RL|LR))?\s*(?:;|\n|$)/.test(source);

/** Openings with their closing and shape; the longest opening that fits is tried first. */
const SHAPES: [string, string, BlockShape][] = [
	["(((", ")))", "ellipse"],
	["([", "])", "ellipse"],
	["[[", "]]", "rectangle"],
	["[(", ")]", "cylinder"],
	["((", "))", "ellipse"],
	["{{", "}}", "hexagon"],
	["[/", "/]", "parallelogram"],
	["[/", "\\]", "parallelogram"],
	["[\\", "\\]", "parallelogram"],
	["[\\", "/]", "parallelogram"],
	["[", "]", "rectangle"],
	["(", ")", "rounded"],
	["{", "}", "diamond"],
	[">", "]", "rectangle"],
];

const ENTITIES: Record<string, string> = { quot: '"', lt: "<", gt: ">", amp: "&", nbsp: " " };
const plain = (s: string) =>
	s
		.trim()
		.replace(/^"([\s\S]*)"$/, "$1")
		.replace(/^`([\s\S]*)`$/, "$1")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/?[a-z][^>]*>/gi, "")
		.replace(/[#&](\w+);/g, (m, e: string) => (/^\d+$/.test(e) ? String.fromCodePoint(Math.min(Number(e), 0x10ffff)) : (ENTITIES[e.toLowerCase()] ?? m)))
		.replace(/\u00a0/g, " ")
		.trim();

/** `A -- text --> B`, `A -->|text| B`, `A -.-> B`, `A ==> B`, `A <--> B`, `A --o B`, `A ~~~ B`. */
const LINK = /^\s*([<xo]?)(?:(--|==|-\.)(?![-=.>xo])\s*("[^"]*"|[^\n|]*?)\s*(-{2,}|={2,}|\.+-)|(-{2,}|={2,}|-\.+-|~{3,}))([>xo]?)(?:\s*\|([^|]*)\|)?\s*/;

export function parseMermaid(source: string): DiagramText {
	const d: DiagramText = { nodes: [], frames: [], links: [], layout: null, theme: null, problems: [] };
	const nodes = new Map<string, TextNode>();
	const stack: (string | null)[] = [];
	const classes = new Map<string, string>();
	const wears: [string, string][] = [];
	let line = 0;
	const problem = (text: string) => void d.problems.push({ line, text });
	const fillOf = (css: string) => /(?:^|[,;\s])fill\s*:\s*(#[0-9a-f]{6}|#[0-9a-f]{3})\b/i.exec(css)?.[1].toLowerCase();

	/** Reads `id`, `id[text]`, `id:::class` at the start of `s`; returns what is left. */
	const node = (s: string): { key: string; rest: string } | null => {
		const id = /^\s*([\p{L}\p{N}_](?:[\p{L}\p{N}_]|[-.](?=[\p{L}\p{N}_]))*)/u.exec(s);
		if (!id) return null;
		const key = id[1];
		let rest = s.slice(id[0].length);
		let n = nodes.get(key);
		if (!n) {
			n = { key, title: key, frame: null, shape: "rectangle" };
			nodes.set(key, n);
			d.nodes.push(n);
		}
		const inside = stack[stack.length - 1];
		if (inside && !n.frame) n.frame = inside;
		for (const [open, close, shape] of SHAPES) {
			if (!rest.startsWith(open)) continue;
			const body = rest.slice(open.length);
			const quoted = /^\s*"[^"]*"\s*/.exec(body);
			const end = quoted ? (body.startsWith(close, quoted[0].length) ? quoted[0].length : -1) : body.indexOf(close);
			if (end < 0) continue;
			const text = plain(body.slice(0, end));
			// what our own export writes above a title: «type»
			const tag = /^«([^»\n]*)»\n?/.exec(text);
			n.title = tag ? text.slice(tag[0].length) : text;
			if (tag) n.tag = tag[1];
			n.shape = shape;
			rest = body.slice(end + close.length);
			break;
		}
		const wearing = /^:::([\w-]+)/.exec(rest);
		if (wearing) {
			wears.push([key, wearing[1]]);
			rest = rest.slice(wearing[0].length);
		}
		return { key, rest };
	};

	const group = (s: string): { keys: string[]; rest: string } | null => {
		const keys: string[] = [];
		for (;;) {
			const n = node(s);
			if (!n) return null;
			keys.push(n.key);
			s = n.rest;
			const and = /^\s*&\s*/.exec(s);
			if (!and) return { keys, rest: s };
			s = s.slice(and[0].length);
		}
	};

	const statement = (s: string) => {
		const sub = /^subgraph\b\s*(.*)$/.exec(s);
		if (sub) {
			const named = /^([^\s["]+)\s*\[([\s\S]*)\]$/.exec(sub[1]);
			const key = named ? named[1] : plain(sub[1]) || `group ${d.frames.length + 1}`;
			if (!d.frames.some((f) => f.key === key)) d.frames.push({ key, title: named ? plain(named[2]) : key });
			stack.push(key);
			return;
		}
		if (s === "end") return void stack.pop();
		const dir = /^(?:flowchart|graph|direction)(?:\s+(TB|TD|BT|RL|LR))?$/.exec(s);
		if (dir) {
			if (!s.startsWith("direction")) d.layout = dir[1] === "LR" || dir[1] === "RL" ? "right" : "down";
			return;
		}
		const style = /^(style|classDef)\s+(\S+)\s+(.*)$/.exec(s);
		if (style) {
			const fill = fillOf(style[3]);
			for (const name of style[2].split(",")) {
				const n = nodes.get(name);
				if (style[1] === "classDef" && fill) classes.set(name, fill);
				else if (n && fill) n.color = fill;
			}
			return;
		}
		const cls = /^class\s+(\S+)\s+(\S+)$/.exec(s);
		if (cls) return void wears.push(...cls[1].split(",").map((k): [string, string] => [k, cls[2]]));
		const click = /^click\s+(\S+)\s+(?:href\s+)?"([^"]+)"/.exec(s);
		if (click) {
			const n = nodes.get(click[1]);
			if (n && /^https?:\/\//i.test(click[2])) n.link = click[2];
			return;
		}
		if (/^(linkStyle|click|accTitle|accDescr)\b/.test(s)) return;

		let left = group(s);
		if (!left) return problem(`cannot read “${s}”`);
		while (left.rest.trim()) {
			const m = LINK.exec(left.rest);
			if (!m) return problem(`cannot read “${left.rest.trim()}”`);
			const right = group(left.rest.slice(m[0].length));
			if (!right) return problem("a link has no end");
			const body = m[2] ?? m[5];
			const line: LineKind = body.includes(".") ? "." : "-";
			const heads = m[1] && m[6] ? 2 : m[6] || m[1] ? 1 : 0;
			const label = plain(m[3] ?? m[7] ?? "");
			if (!body.startsWith("~")) {
				for (const a of left.keys) {
					for (const b of right.keys) {
						const [from, to] = m[1] && !m[6] ? [b, a] : [a, b];
						if (a !== b) d.links.push({ from, to, line, heads, label });
						else problem(`“${a}” cannot be linked to itself`);
					}
				}
			}
			left = right;
		}
	};

	const lines = source.replace(/^\s*```mermaid\s*\n/, "").replace(/\n```\s*$/, "").split(/\r\n|\r|\n/);
	let front = false;
	for (const raw of lines) {
		line++;
		const text = raw.trim();
		if (text === "---" && (front || !d.layout)) front = !front;
		else if (!front && text && !text.startsWith("%%")) for (const s of splitStatements(text)) statement(s);
	}
	for (const [key, name] of wears) {
		const n = nodes.get(key);
		if (n && !n.color && classes.has(name)) n.color = classes.get(name);
	}
	// A subgraph can be the end of a link in Mermaid; here only blocks can.
	for (const f of d.frames) {
		const n = nodes.get(f.key);
		if (!n || n.title !== f.key) continue;
		line = 0;
		problem(`“${f.title}” is a group; link a block inside it instead`);
		d.nodes = d.nodes.filter((x) => x !== n);
		d.links = d.links.filter((l) => l.from !== f.key && l.to !== f.key);
	}
	return d;
}

/** Splits at the semicolons that are outside quotes and brackets, and are not the end of `#35;`. */
function splitStatements(text: string): string[] {
	const blank = text.replace(/"[^"]*"|\[[^\]]*\]|\|[^|]*\||#\w+;/g, (m) => "\u0001".repeat(m.length));
	const out: string[] = [];
	let from = 0;
	for (let i = 0; i <= blank.length; i++) {
		if (i < blank.length && blank[i] !== ";") continue;
		const s = text.slice(from, i).trim();
		if (s) out.push(s);
		from = i + 1;
	}
	return out;
}
