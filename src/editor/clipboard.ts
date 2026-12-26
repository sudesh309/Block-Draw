import { unionBounds, type Point } from "../geometry/geom";
import { normalizeElements } from "../model/file";
import { cloneElements, collectForCopy, insertClones, makeClipboardPayload, readClipboardPayload } from "../model/ops";
import { DEFAULT_BLOCK_SIZE, isBox } from "../model/types";
import { fitBlockHeight } from "./blocks";
import type { Editor } from "./Editor";
import { pasteDiagram, readPastedDiagram } from "./pasteDiagram";
import { installImageDrop, pasteRich } from "./pasteMedia";

/** Copy, cut and paste: through the system clipboard, with an in-editor copy as a fallback. */
export class ClipboardController {
	/** Last copy, for pasting when the system clipboard cannot be read. */
	private internal: string | null = null;
	private pasteCount = 0;

	constructor(private readonly ed: Editor) {
		ed.listen(ed.doc, "copy", (e) => this.onClipboardEvent(e as ClipboardEvent, "copy"));
		ed.listen(ed.doc, "cut", (e) => this.onClipboardEvent(e as ClipboardEvent, "cut"));
		ed.listen(ed.doc, "paste", (e) => this.onClipboardEvent(e as ClipboardEvent, "paste"));
		installImageDrop(ed);
	}

	copySelectionText(): string | null {
		if (!this.ed.selection.size) return null;
		const picked = collectForCopy(this.ed.elements, this.ed.selection);
		if (!picked.length) return null; // only links: without their blocks there is nothing to paste
		const text = JSON.stringify(makeClipboardPayload(picked));
		this.internal = text;
		this.pasteCount = 0;
		return text;
	}

	/** Pastes Block Draw elements or plain text (as a new block) at `at` (world). */
	pasteText(text: string, at?: Point): void {
		const els = readClipboardPayload(text);
		if (els) {
			const valid = normalizeElements(els);
			const b = unionBounds(valid.filter(isBox));
			if (!b) return;
			const centered = (p: Point) => this.ed.snapPoint({ x: p.x - b.width / 2, y: p.y - b.height / 2 });
			let to: Point = at ? centered(at) : b;
			if (!at) {
				const step = (this.ed.options.gridSize || 20) * ++this.pasteCount;
				// Next to the original while that is in view; otherwise (another drawing, another place) in the middle.
				if (!this.ed.view.overlaps({ ...b, x: b.x + step, y: b.y + step })) to = centered(this.ed.view.center());
				to = { x: to.x + step, y: to.y + step };
			}
			const [dx, dy] = [to.x - b.x, to.y - b.y];
			const { elements, idMap } = cloneElements(valid, dx, dy);
			const next = insertClones(this.ed.elements, elements, new Set(elements.map((e) => e.id)));
			this.ed.commit(next, { selection: [...idMap.values()].filter((id) => next.some((e) => e.id === id)) });
			return;
		}
		if (pasteDiagram(this.ed, text, at)) return;
		const clean = text.trim().slice(0, 2000);
		if (!clean) return;
		const p = at ?? this.ed.view.center();
		const block = this.ed.makeBlock({ x: 0, y: 0, ...DEFAULT_BLOCK_SIZE }, { title: clean, shape: this.ed.current.shape });
		const pos = this.ed.snapPoint({ x: p.x - block.width / 2, y: p.y - block.height / 2 });
		const grown = fitBlockHeight({ ...block, x: pos.x, y: pos.y });
		this.ed.insertBlocks([grown]);
	}

	pasteInternal(at?: Point): boolean {
		if (!this.internal) return false;
		this.pasteText(this.internal, at);
		return true;
	}

	private onClipboardEvent(e: ClipboardEvent, kind: "copy" | "cut" | "paste"): void {
		if (this.ed.destroyed || this.ed.options.readOnly) return;
		if (this.ed.doc.activeElement !== this.ed.root || this.ed.pointer.isBusy()) return;
		if (kind === "paste") {
			const data = e.clipboardData;
			const text = data?.getData("text/plain") ?? "";
			e.preventDefault();
			// Our own copies and diagrams first; then a table or a picture; then plain text becomes a block.
			if (!readClipboardPayload(text) && !readPastedDiagram(text)) {
				const images = Array.from(data?.files ?? []);
				if (pasteRich(this.ed, { text, html: data?.getData("text/html") ?? "", images })) return;
			}
			if (text) this.pasteText(text);
			else this.pasteInternal();
			return;
		}
		const text = this.copySelectionText();
		if (!text) return;
		e.preventDefault();
		e.clipboardData?.setData("text/plain", text);
		if (kind === "cut") this.ed.deleteSelection();
	}

	async pasteFromSystem(at?: Point): Promise<void> {
		try {
			const items = await navigator.clipboard.read();
			const content = { text: "", html: "", images: [] as Blob[] };
			for (const item of items) {
				for (const type of item.types) {
					if (type === "text/plain") content.text = await (await item.getType(type)).text();
					else if (type === "text/html") content.html = await (await item.getType(type)).text();
					else if (type.startsWith("image/")) content.images.push(await item.getType(type));
				}
			}
			if (!readClipboardPayload(content.text) && !readPastedDiagram(content.text) && pasteRich(this.ed, content, at)) return;
		} catch {
			// no permission to read everything: text only, below
		}
		try {
			const text = await navigator.clipboard.readText();
			if (text) {
				this.pasteText(text, at);
				return;
			}
		} catch {
			// clipboard API unavailable: fall back to the in-editor clipboard
		}
		if (!this.pasteInternal(at)) this.ed.host.notice("Nothing to paste.");
	}
}
