import { linkShape } from "./diagramWrite";
import { blockName } from "./story";
import { isBlock, isConnector, type BlockElement, type DrawElement } from "./types";

const GREEN = "#b2f2bb";
const ORANGE = "#ffd8a8";

const asked = (b: BlockElement) => !!b.title.trim() && b.shape !== "text";

/** How many blocks a drawing needs before looking for one is a question. */
export const MIN_QUIZ_BLOCKS = 3;

/** Finding blocks by name in a drawing that hides the names. A second wrong answer shows the right one. */
export class Quiz {
	private readonly blocks: Map<string, BlockElement>;
	private readonly left: string[];
	private readonly right = new Set<string>();
	private readonly missed = new Set<string>();
	private wrong = 0;
	readonly total: number;

	/** Asks for the blocks in `only`, or for all. */
	constructor(
		private readonly elements: readonly DrawElement[],
		only?: ReadonlySet<string>,
		random: () => number = Math.random,
	) {
		this.blocks = new Map(elements.filter(isBlock).filter(asked).map((b) => [b.id, b]));
		this.left = [...this.blocks.keys()].filter((id) => !only || only.has(id));
		for (let i = this.left.length - 1; i > 0; i--) {
			const j = Math.floor(random() * (i + 1));
			[this.left[i], this.left[j]] = [this.left[j], this.left[i]];
		}
		// the others are given
		if (only) for (const id of this.blocks.keys()) if (!only.has(id)) this.right.add(id);
		this.total = this.left.length;
	}

	/** The block to find now; null when all are found. */
	current(): BlockElement | null {
		return this.blocks.get(this.left[0] ?? "") ?? null;
	}

	answered(): number {
		return this.total - this.left.length;
	}

	missedIds(): ReadonlySet<string> {
		return this.missed;
	}

	/** What the drawing says about the block to find, without its name. */
	clue(): string {
		const now = this.current();
		if (!now) return "";
		for (const c of this.elements.filter(isConnector)) {
			const s = linkShape(c);
			const other = this.blocks.get(s.from === now.id ? s.to : s.to === now.id ? s.from : "");
			if (!other) continue;
			const label = c.label.trim() ? ` (${c.label.replace(/\s+/g, " ").trim()})` : "";
			if (!s.heads || s.heads === 2) return `It is connected to ${blockName(other)}${label}.`;
			return s.from === now.id ? `It leads to ${blockName(other)}${label}.` : `It comes after ${blockName(other)}${label}.`;
		}
		return "It is not connected to anything.";
	}

	/** "known" when the clicked block's name is already shown (or it has none). */
	answer(id: string): "right" | "wrong" | "shown" | "known" {
		const now = this.current();
		const picked = this.blocks.get(id);
		if (!now || !picked || this.right.has(id) || this.missed.has(id)) return "known";
		// blocks with the same name are equally right
		const at = blockName(picked) === blockName(now) ? this.left.indexOf(id) : -1;
		if (at < 0) {
			if (++this.wrong < 2) return "wrong";
			this.missed.add(now.id);
			this.next(0);
			return "shown";
		}
		(this.wrong ? this.missed : this.right).add(id);
		this.next(at);
		return "right";
	}

	private next(at: number): void {
		this.left.splice(at, 1);
		this.wrong = 0;
	}

	/** The drawing as it may be shown now: names, and everything else that gives them away, only where known. */
	view(): DrawElement[] {
		return this.elements.map((e): DrawElement => {
			if (!isBlock(e) || !this.blocks.has(e.id)) return isConnector(e) ? { ...e, commentOpen: false } : e;
			const { image: _image, table: _table, ...rest } = e;
			const plain = { ...rest, description: "", comment: "", link: null };
			if (!this.right.has(e.id) && !this.missed.has(e.id)) return { ...plain, title: "?", tag: "" };
			return { ...plain, style: { ...e.style, fill: this.missed.has(e.id) ? ORANGE : GREEN, textColor: "#212529" } };
		});
	}
}
