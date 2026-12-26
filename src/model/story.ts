import { linkShape } from "./diagramWrite";
import { isBlock, isConnector, isFrame, type BlockElement, type ConnectorElement, type DrawElement } from "./types";

/** One block of the drawing, told in the order things happen. */
export interface StoryStep {
	/** The block told about, or "" for the blocks that are linked to nothing. */
	id: string;
	title: string;
	/** What it is and what happens next, one plain sentence each. */
	sentences: string[];
	/** The blocks and links the step mentions. */
	nodes: Set<string>;
	edges: Set<string>;
}

export const blockName = (b: BlockElement): string => b.title.replace(/\s+/g, " ").trim() || "Untitled";
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);

interface Out {
	to: string;
	link: ConnectorElement;
	heads: 0 | 1 | 2;
}

/**
 * The drawing as a story: along the links from where nothing leads in, each block once, and after
 * everything that leads to it, unless they form a loop. It stays with what the last block leads to,
 * and within its frame, for as long as it can.
 */
export function tellStory(elements: readonly DrawElement[]): StoryStep[] {
	const blocks = new Map(elements.filter(isBlock).map((b) => [b.id, b]));
	const frames = new Map(elements.filter(isFrame).map((f) => [f.id, f]));
	const out = new Map<string, Out[]>([...blocks.keys()].map((id) => [id, []]));
	const waits = new Map<string, Set<string>>([...blocks.keys()].map((id) => [id, new Set()]));
	const linked = new Set<string>();
	for (const link of elements.filter(isConnector)) {
		const { from, to, heads } = linkShape(link);
		if (!blocks.has(from) || !blocks.has(to)) continue;
		out.get(from)?.push({ to, link, heads });
		waits.get(to)?.add(from);
		linked.add(from).add(to);
	}
	const place = new Map([...frames.keys()].map((id, i) => [id, i]));
	const inOrder = [...linked].map((id) => blocks.get(id) as BlockElement).sort((a, b) => (place.get(a.frameId ?? "") ?? 1e9) - (place.get(b.frameId ?? "") ?? 1e9) || a.x + a.y - b.x - b.y);

	const told = new Set<string>();
	const order: BlockElement[] = [];
	const reached = new Set<string>();
	const missing = (b: BlockElement) => [...(waits.get(b.id) ?? [])].filter((id) => !told.has(id)).length;
	const starts = new Set(inOrder.filter((b) => !waits.get(b.id)?.size).map((b) => b.id));
	while (order.length < inOrder.length) {
		const last = order[order.length - 1];
		const next = new Set(last ? out.get(last.id)?.map((o) => o.to) : []);
		// lowest first: ready to be told, follows the last block, already mentioned, a start, same frame, in place
		const rank = (b: BlockElement) => [missing(b) ? 1 : 0, next.has(b.id) ? 0 : 1, reached.has(b.id) ? 0 : 1, starts.has(b.id) ? 0 : 1, last && b.frameId === last.frameId ? 0 : 1, missing(b)];
		let best: { b: BlockElement; r: number[] } | null = null;
		for (const b of inOrder) {
			if (told.has(b.id)) continue;
			const r = rank(b);
			const d = best ? (r.map((v, i) => v - (best as { r: number[] }).r[i]).find((v) => v !== 0) ?? 0) : -1;
			if (d < 0) best = { b, r };
		}
		if (!best) break;
		told.add(best.b.id);
		order.push(best.b);
		for (const o of out.get(best.b.id) ?? []) reached.add(o.to);
	}

	const done = new Set<string>();
	const steps = order.map((b): StoryStep => {
		done.add(b.id);
		const from = b.frameId;
		const name = (id: string) => {
			const t = blocks.get(id) as BlockElement;
			const frame = t.frameId && t.frameId !== from ? frames.get(t.frameId) : undefined;
			return `${blockName(t)}${frame ? ` in “${oneLine(frame.title)}”` : ""}`;
		};
		const sentences: string[] = [];
		if (starts.has(b.id)) sentences.push("It starts here: nothing leads to this.");
		if (b.description.trim()) sentences.push(sentence(oneLine(b.description)));
		if (b.properties?.length) {
			const facts = b.properties.map(([k, v]) => `${k}: ${oneLine(v)}`).join("; ");
			sentences.push(sentence(facts.charAt(0).toUpperCase() + facts.slice(1)));
		}
		const next = out.get(b.id) ?? [];
		for (const o of next) {
			const label = oneLine(o.link.label);
			if (o.heads === 2) sentences.push(sentence(`Goes back and forth with ${name(o.to)}${label ? `: ${label}` : ""}`));
			else if (!o.heads) sentences.push(sentence(`Is connected to ${name(o.to)}${label ? `: ${label}` : ""}`));
			else {
				const goes = `oes ${done.has(o.to) ? "back " : ""}to ${name(o.to)}`;
				sentences.push(sentence(b.shape === "diamond" && label ? `If “${label}”, it g${goes}` : `G${goes}${label ? `: ${label}` : ""}`));
			}
		}
		if (!next.length) sentences.push("Nothing comes after this.");
		return {
			id: b.id,
			title: `${blockName(b)}${b.tag.trim() ? ` (${oneLine(b.tag)})` : ""}`,
			sentences,
			nodes: new Set([b.id, ...next.map((o) => o.to)]),
			edges: new Set(next.map((o) => o.link.id)),
		};
	});
	const alone = [...blocks.values()].filter((b) => !linked.has(b.id) && b.shape !== "text" && !b.image);
	if (alone.length) {
		steps.push({ id: "", title: "Not connected to anything", sentences: [sentence(alone.map(blockName).join(", "))], nodes: new Set(alone.map((b) => b.id)), edges: new Set() });
	}
	return steps;
}

const escape = (s: string) => s.replace(/([\\*_`[\]<>#])/g, "\\$1");

/** The story as a numbered list for a note. */
export function storyMarkdown(steps: readonly StoryStep[]): string {
	return steps.map((s, i) => `${i + 1}. **${escape(s.title)}** ${s.sentences.map(escape).join(" ")}\n`).join("");
}
