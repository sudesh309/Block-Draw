import { Keymap, MarkdownRenderChild, TFile, type MarkdownPostProcessorContext, type TAbstractFile } from "obsidian";
import { DRAWN } from "../editor/blocks";
import { buildDiagram } from "../model/diagramBuild";
import { isDiagramText, parseDiagramText } from "../model/diagramText";
import { parseDrawing } from "../model/file";
import { parseLink } from "../model/links";
import { containsPoint } from "../model/space";
import { FILE_EXTENSION, isBlock, isFrame, type BlockElement, type DrawElement } from "../model/types";
import { SCREEN_THEME } from "../render/colors";
import { sceneToSvg } from "../render/scene";
import { toDom } from "../render/vnode";
import { openExternal } from "./links";
import type { BlockDrawHost } from "./plugin";

/**
 * ```blockdraw
 * file: Diagrams/Checkout.blockdraw
 * frame: Payment details
 * height: 400
 * ```
 * renders a live preview of a drawing (or one frame) inside a note. A block that holds a diagram
 * written as text (docs/TEXT.md) instead of a file's name draws that; see drawText.
 */
export function parseEmbedOptions(source: string): { file: string; frame: string | null; height: number | null } {
	const opts: Record<string, string> = {};
	const lines = source.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	for (const line of lines) {
		const m = /^(\w+)\s*:\s*(.*)$/.exec(line);
		if (m) opts[m[1].toLowerCase()] = m[2].trim();
		else if (!opts.file) opts.file = line;
	}
	let file = opts.file ?? "";
	let frame = opts.frame ?? null;
	const parsed = parseLink(file);
	if (parsed?.kind === "note") {
		file = parsed.path;
		if (!frame && parsed.subpath) frame = parsed.subpath.replace(/^#\^?/, "");
	}
	const height = opts.height ? Number.parseInt(opts.height, 10) : NaN;
	return { file, frame: frame || null, height: Number.isFinite(height) && height > 40 ? height : null };
}

function preview(elements: readonly DrawElement[], frameId: string | null, height: number | null): SVGSVGElement {
	const { node } = sceneToSvg(elements, { theme: SCREEN_THEME, frameId, background: false, padding: 16 });
	const svg = toDom(node) as SVGSVGElement;
	svg.removeAttribute("width");
	svg.removeAttribute("height");
	if (height) svg.style.maxHeight = `${height}px`;
	return svg;
}

/** Draws a diagram that is written in the note itself. Clicking a block with a link follows it. */
function drawText(plugin: BlockDrawHost, el: HTMLElement, source: string, sourcePath: string): void {
	const { height } = parseEmbedOptions(source);
	const diagram = parseDiagramText(source.replace(/^[ \t]*height\s*:\s*\d+[ \t]*$/gim, ""));
	const { elements } = buildDiagram(diagram, DRAWN);
	el.empty();
	if (elements.length) {
		const wrap = el.createDiv({ cls: "bd-embed bd-embed-text" });
		// at most its natural size: a diagram of two blocks should not fill the note
		const svg = preview(elements, null, height);
		svg.style.maxWidth = `min(100%, ${Math.ceil(svg.viewBox.baseVal.width)}px)`;
		wrap.appendChild(svg);
		const linked = (evt: MouseEvent): BlockElement | undefined => {
			const m = svg.getScreenCTM();
			if (!m) return undefined;
			const p = new DOMPoint(evt.clientX, evt.clientY).matrixTransform(m.inverse());
			return elements.filter(isBlock).find((b) => b.link && containsPoint(b, p));
		};
		wrap.addEventListener("mousemove", (evt) => wrap.classList.toggle("is-link", !!linked(evt)));
		wrap.addEventListener("click", (evt) => {
			const link = parseLink(linked(evt)?.link ?? "");
			if (link?.kind === "url") void openExternal(plugin.app, link.url);
			else if (link?.kind === "note") void plugin.app.workspace.openLinkText(link.linktext, sourcePath, Keymap.isModEvent(evt));
		});
	}
	for (const p of diagram.problems) el.createDiv({ cls: "bd-embed-error", text: `Line ${p.line}: ${p.text}` });
}

class DrawingEmbed extends MarkdownRenderChild {
	private file: TFile | null = null;
	/** Counts renders: one that is overtaken by a newer one while it reads the file shows nothing. */
	private latest = 0;

	constructor(
		private readonly plugin: BlockDrawHost,
		containerEl: HTMLElement,
		private readonly source: string,
		private readonly sourcePath: string,
	) {
		super(containerEl);
	}

	onload(): void {
		void this.render();
		this.registerEvent(
			this.plugin.app.vault.on("modify", (f) => {
				if (this.file && f.path === this.file.path) void this.render();
			}),
		);
		// The drawing may appear, move or go away while the note is open.
		const moved = (f: TAbstractFile) => {
			if (f === this.file || (f instanceof TFile && f.extension === FILE_EXTENSION && !this.file)) void this.render();
		};
		const { vault } = this.plugin.app;
		this.registerEvent(vault.on("create", moved));
		this.registerEvent(vault.on("rename", moved));
		this.registerEvent(vault.on("delete", moved));
	}

	private async render(): Promise<void> {
		const turn = ++this.latest;
		const el = this.containerEl;
		const app = this.plugin.app;
		const opts = parseEmbedOptions(this.source);
		const fail = (text: string) => {
			if (turn !== this.latest) return;
			el.empty();
			el.createDiv({ cls: "bd-embed-error", text: `Block Draw: ${text}` });
		};
		this.file = null;
		if (!opts.file) {
			return fail("add a line like “file: My drawing.blockdraw”.");
		}
		const target = app.metadataCache.getFirstLinkpathDest(opts.file, this.sourcePath) ?? app.vault.getAbstractFileByPath(opts.file);
		if (!(target instanceof TFile)) {
			return fail(`“${opts.file}” was not found.`);
		}
		this.file = target;
		let drawing;
		try {
			drawing = parseDrawing(await app.vault.cachedRead(target));
		} catch (e) {
			return fail((e as Error).message);
		}
		let frameId: string | null = null;
		if (opts.frame) {
			const needle = opts.frame.toLowerCase();
			const frame = drawing.elements.find((e) => isFrame(e) && (e.id === opts.frame || e.title.toLowerCase() === needle));
			if (!frame) {
				return fail(`no frame named “${opts.frame}” in ${target.basename}.`);
			}
			frameId = frame.id;
		}
		if (turn !== this.latest) return;
		el.empty();
		const wrap = el.createDiv({ cls: "bd-embed" });
		wrap.appendChild(preview(drawing.elements, frameId, opts.height));
		wrap.createSpan({ cls: "bd-embed-caption", text: frameId ? `${target.basename} › ${opts.frame}` : target.basename });
		wrap.setAttr("aria-label", `Open ${target.basename}`);
		wrap.addEventListener("click", (evt) => {
			const sub = opts.frame ? `#${opts.frame}` : "";
			void app.workspace.openLinkText(target.path + sub, this.sourcePath, Keymap.isModEvent(evt));
		});
	}
}

export function registerEmbeds(plugin: BlockDrawHost): void {
	plugin.registerMarkdownCodeBlockProcessor("blockdraw", (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
		if (isDiagramText(source)) drawText(plugin, el, source, ctx.sourcePath);
		else ctx.addChild(new DrawingEmbed(plugin, el, source, ctx.sourcePath));
	});
}
