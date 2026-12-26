import { linkShape } from "./diagramWrite";
import { arrange, type BuildOptions } from "./diagramBuild";
import { normalizeElements } from "./file";
import { blockName } from "./story";
import { isBlock, isConnector, isFrame, type ConnectorElement, type DrawElement } from "./types";

const NAMES = 4;
const LABELS = 2;

function some(all: readonly string[], most: number): string {
	const list = [...new Set(all)];
	return list.length > most ? `${list.slice(0, most).join(", ")} and ${list.length - most} more` : list.join(", ");
}

/**
 * The drawing with each frame folded into one block, and the links between two parts folded into
 * one per direction. The blocks have the ids of the frames. Null when there is no frame to fold.
 */
export function bigPicture(elements: readonly DrawElement[], drawn: Pick<BuildOptions, "fit" | "route"> = {}): DrawElement[] | null {
	const frames = elements.filter(isFrame);
	if (!frames.length) return null;
	const frameIds = new Set(frames.map((f) => f.id));
	const blocks = elements.filter(isBlock);
	const part = new Map(blocks.map((b) => [b.id, b.frameId && frameIds.has(b.frameId) ? b.frameId : b.id]));
	const fit = drawn.fit ?? ((b) => b);
	const raw: DrawElement[] = frames.map((f) => {
		const inside = blocks.filter((b) => b.frameId === f.id && b.shape !== "text");
		const description = inside.length ? some(inside.map(blockName), NAMES) : "Empty";
		return normalizeElements([{ id: f.id, type: "block", title: f.title, description, x: f.x, y: f.y, width: 240, height: 100, style: { fontSize: 18 } }])[0];
	});
	// Text and pictures beside the frames say something about the details; the parts are the blocks with links.
	const linked = new Set(elements.filter(isConnector).flatMap((c) => [c.from.id, c.to.id]));
	for (const b of blocks) if (part.get(b.id) === b.id && linked.has(b.id)) raw.push({ ...b, frameId: null, commentOpen: false });

	const between = new Map<string, { link: ConnectorElement; from: string; to: string; heads: number; labels: string[] }>();
	for (const link of elements.filter(isConnector)) {
		const s = linkShape(link);
		const [from, to] = [part.get(s.from), part.get(s.to)];
		if (!from || !to || from === to) continue;
		const key = `${from} ${to} ${s.heads}`;
		const known = between.get(key) ?? { link, from, to, heads: s.heads, labels: [] };
		if (link.label.trim()) known.labels.push(link.label.replace(/\s+/g, " ").trim());
		between.set(key, known);
	}
	const links = [...between.values()].map((p) => ({
		id: `between ${p.link.id}`,
		type: "connector",
		from: { id: p.from },
		to: { id: p.to },
		label: some(p.labels, LABELS),
		style: { startArrow: p.heads === 2 ? "arrow" : "none", endArrow: p.heads ? "arrow" : "none" },
	}));
	const boxes = raw.map((e) => (isBlock(e) ? fit(e) : e));
	const placed = arrange(normalizeElements([...boxes, ...links]), "right");
	const ids = new Set(placed.map((e) => e.id));
	return drawn.route?.(placed, ids, ids) ?? placed;
}
