import { Notice, normalizePath, TFile, type App } from "obsidian";
import { exportWorkbookToGoogleSheets } from "../export/gsheets/exporter";
import { AppsScriptTransport, RestSheetsTransport, type SheetsTransport } from "../export/gsheets/transport";
import { GRAPH_EXPORTS, type GraphFormat } from "../export/graph";
import { exportToGoogleSlides } from "../export/gslides/exporter";
import { slidePlan } from "../export/gslides/slides";
import { AppsScriptSlidesTransport, RestSlidesTransport, type SlidesTransport } from "../export/gslides/transport";
import { exportJsonText } from "../export/json";
import { buildWorkbook } from "../export/workbook/layout";
import { writeXlsx } from "../export/workbook/xlsx";
import { writeDiagram } from "../model/diagramWrite";
import { buildKnowledge, knowledgeNote, knowledgePrompt, type Passage } from "../model/knowledge";
import { parseLink } from "../model/links";
import { ontologyJson, ontologyTurtle } from "../model/ontology";
import { isFrame, type DrawingFile } from "../model/types";
import { LIGHT_THEME } from "../render/colors";
import { sceneToSvg } from "../render/scene";
import { confirmAction } from "./confirm";
import type { GoogleAuth } from "./googleAuth";
import { openExternal } from "./links";
import { allowConfirmedHost, isAllowedHost, obsidianHttp } from "./net";
import type { BlockDrawSettings } from "./settings";

export interface ExportContext {
	app: App;
	settings: BlockDrawSettings;
	auth: GoogleAuth;
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim() || "Drawing";

/** " - Frame title" for the file of one frame. A title can be long, a file name cannot (255 bytes on most systems). */
export function frameSuffix(drawing: DrawingFile, frameId?: string | null): string {
	const frame = frameId ? drawing.elements.find((e) => e.id === frameId) : null;
	return isFrame(frame) ? ` - ${Array.from(safeName(frame.title)).slice(0, 60).join("").trim()}` : "";
}

/** Path for an exported file: the export folder from settings, or next to the drawing. */
export async function exportPath(ctx: ExportContext, source: TFile, name: string): Promise<string> {
	const folder = ctx.settings.exportFolder.trim() ? normalizePath(ctx.settings.exportFolder.trim()) : (source.parent?.path ?? "");
	if (folder && folder !== "/" && !ctx.app.vault.getAbstractFileByPath(folder)) {
		await ctx.app.vault.createFolder(folder).catch(() => undefined);
	}
	return normalizePath(folder && folder !== "/" ? `${folder}/${name}` : name);
}

async function writeText(app: App, path: string, text: string): Promise<TFile> {
	const existing = app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) {
		await app.vault.modify(existing, text);
		return existing;
	}
	return app.vault.create(path, text);
}

async function writeBinary(app: App, path: string, data: ArrayBuffer): Promise<TFile> {
	const existing = app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) {
		await app.vault.modifyBinary(existing, data);
		return existing;
	}
	return app.vault.createBinary(path, data);
}

const toArrayBuffer = (u8: Uint8Array): ArrayBuffer => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;

/* ------------------------------------------------------------------ JSON */

export async function exportJsonFile(ctx: ExportContext, source: TFile, drawing: DrawingFile): Promise<TFile> {
	const text = exportJsonText(drawing, ctx.settings.jsonFormat);
	const path = await exportPath(ctx, source, `${safeName(source.basename)}.json`);
	const file = await writeText(ctx.app, path, text);
	new Notice(`Exported JSON to ${file.path}`);
	return file;
}

export async function copyJson(ctx: ExportContext, source: TFile, drawing: DrawingFile): Promise<void> {
	await navigator.clipboard.writeText(exportJsonText(drawing, ctx.settings.jsonFormat));
	new Notice("Drawing JSON copied to the clipboard.");
}

/** Writes the drawing as Mermaid, Graphviz DOT, PlantUML or GraphML next to it (or to the export folder). */
export async function exportGraphFile(ctx: ExportContext, source: TFile, drawing: DrawingFile, format: GraphFormat): Promise<TFile> {
	const def = GRAPH_EXPORTS[format];
	const path = await exportPath(ctx, source, `${safeName(source.basename)}.${def.extension}`);
	const file = await writeText(ctx.app, path, def.render(drawing));
	new Notice(`Exported ${def.name} to ${file.path}`);
	return file;
}

/** Writes the ontology (object and link types, objects and links) as JSON or RDF Turtle. */
export async function exportOntologyFile(ctx: ExportContext, source: TFile, drawing: DrawingFile, format: "json" | "ttl"): Promise<TFile> {
	const text = format === "json" ? JSON.stringify(ontologyJson(drawing.elements), null, 2) + "\n" : ontologyTurtle(drawing.elements);
	const path = await exportPath(ctx, source, `${safeName(source.basename)}.ontology.${format}`);
	const file = await writeText(ctx.app, path, text);
	new Notice(`Exported the ontology to ${file.path}`);
	return file;
}

function knowledgeOf(source: TFile, drawing: DrawingFile): Passage[] {
	const passages = buildKnowledge([{ path: source.path, name: source.basename, elements: drawing.elements }]);
	if (!passages.length) throw new Error("The drawing holds no text yet.");
	return passages;
}

/** Copies what the drawing says, with the instruction to answer from it only. */
export async function copyKnowledge(source: TFile, drawing: DrawingFile): Promise<void> {
	await navigator.clipboard.writeText(knowledgePrompt(knowledgeOf(source, drawing)));
	new Notice("Facts copied: paste them into an AI chat and add your question.");
}

/** Writes what this drawing says as a note, for AI tools that take files. */
export async function exportKnowledgeNote(ctx: ExportContext, source: TFile, drawing: DrawingFile): Promise<TFile> {
	const path = await exportPath(ctx, source, `${safeName(source.basename)} knowledge.md`);
	const file = await writeText(ctx.app, path, knowledgeNote(knowledgeOf(source, drawing)));
	new Notice(`Exported the knowledge to ${file.path}`);
	return file;
}

/** Copies the drawing as a `blockdraw` code block: text that a note, or another drawing, shows as the diagram. */
export async function copyDiagramText(drawing: DrawingFile): Promise<void> {
	await navigator.clipboard.writeText("```blockdraw\n" + writeDiagram(drawing.elements, { colors: true }).text + "```\n");
	new Notice("Diagram text copied: paste it into a note.");
}

/** Copies a Mermaid block ready to paste into a note, where Obsidian draws it. */
export async function copyMermaid(drawing: DrawingFile): Promise<void> {
	await navigator.clipboard.writeText("```mermaid\n" + GRAPH_EXPORTS.mermaid.render(drawing) + "```\n");
	new Notice("Mermaid diagram copied: paste it into a note.");
}

/* ----------------------------------------------------------- spreadsheets */

function workbookFor(ctx: ExportContext, source: TFile, drawing: DrawingFile) {
	const s = ctx.settings.sheets;
	const vault = ctx.app.vault.getName();
	return buildWorkbook(drawing, {
		title: source.basename,
		cellSize: s.cellSize,
		cellPixels: s.cellPixels,
		includeIndex: s.includeIndex,
		includeDataSheets: s.includeDataSheets,
		includeUnframed: s.includeUnframed,
		resolveNoteUrl: (linktext) => {
			const parsed = parseLink(`[[${linktext}]]`);
			if (!parsed || parsed.kind !== "note") return null;
			const target = ctx.app.metadataCache.getFirstLinkpathDest(parsed.path, source.path);
			const file = target ? target.path : parsed.path;
			return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(file)}`;
		},
	});
}

export async function exportXlsxFile(ctx: ExportContext, source: TFile, drawing: DrawingFile): Promise<TFile> {
	const bytes = writeXlsx(workbookFor(ctx, source, drawing));
	const path = await exportPath(ctx, source, `${safeName(source.basename)}.xlsx`);
	const file = await writeBinary(ctx.app, path, toArrayBuffer(bytes));
	new Notice(`Exported workbook to ${file.path}`);
	return file;
}

/**
 * Checks the Apps Script web app address before anything is sent to it: it must be https, and an
 * address outside script.google.com is only used after the person confirms it (once per session).
 */
export async function confirmAppsScriptUrl(app: App, url: string): Promise<void> {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new Error("The Apps Script web app address is not a valid URL.");
	}
	if (parsed.protocol !== "https:") throw new Error("The Apps Script web app address must start with https://.");
	if (isAllowedHost(parsed.hostname)) return;
	const yes = await confirmAction(app, {
		title: "Send drawings to this address?",
		message: `${parsed.hostname} is not a Google Apps Script address. Exporting sends your drawing and your Apps Script secret there.`,
		detail: url,
		confirm: "Send",
	});
	if (!yes) throw new Error("Cancelled: the web app address was not confirmed.");
	allowConfirmedHost(parsed.hostname);
}

export function sheetsTransport(ctx: ExportContext): SheetsTransport {
	const s = ctx.settings.sheets;
	if (s.method === "oauth") {
		return new RestSheetsTransport(() => ctx.auth.accessToken(), obsidianHttp);
	}
	if (!s.appsScriptUrl.trim()) {
		throw new Error("Set up Google Sheets export first: Settings → Block Draw → Google Sheets.");
	}
	return new AppsScriptTransport(s.appsScriptUrl.trim(), s.appsScriptSecret, obsidianHttp);
}

/**
 * Exports every frame as a tab of one Google Sheets workbook. Returns the export info that
 * the caller stores in the drawing so the next export updates the same spreadsheet.
 */
export async function exportGoogleSheets(
	ctx: ExportContext,
	source: TFile,
	drawing: DrawingFile,
	opts: { forceNew?: boolean } = {},
): Promise<{ spreadsheetId: string; url: string; exportedAt: string; sheetIds: number[] }> {
	const transport = sheetsTransport(ctx);
	if (ctx.settings.sheets.method !== "oauth") await confirmAppsScriptUrl(ctx.app, ctx.settings.sheets.appsScriptUrl.trim());
	const previous = drawing.exports?.googleSheet;
	const target =
		!opts.forceNew && ctx.settings.sheets.updateExisting && previous?.spreadsheetId
			? { spreadsheetId: previous.spreadsheetId, sheetIds: previous.sheetIds ?? [] }
			: null;
	const notice = new Notice("Exporting to Google Sheets…", 0);
	try {
		const result = await exportWorkbookToGoogleSheets(workbookFor(ctx, source, drawing), transport, {
			target,
			onProgress: (m) => notice.setMessage(`Google Sheets: ${m}`),
		});
		notice.hide();
		const frames = drawing.elements.filter(isFrame).length;
		new Notice(
			`${result.created ? "Created" : "Updated"} the Google Sheet for “${source.basename}” (${frames} frame${frames === 1 ? "" : "s"}).`,
		);
		if (ctx.settings.sheets.openAfterExport) void openExternal(ctx.app, result.url);
		return { spreadsheetId: result.spreadsheetId, url: result.url, exportedAt: new Date().toISOString(), sheetIds: result.sheetIds };
	} catch (e) {
		notice.hide();
		throw e;
	}
}

/* ------------------------------------------------------- Google Slides */

/** Slides go through the same connection as Sheets: the Apps Script bridge or the Google account. */
export function slidesTransport(ctx: ExportContext): SlidesTransport {
	const s = ctx.settings.sheets;
	if (s.method === "oauth") return new RestSlidesTransport(() => ctx.auth.accessToken(), obsidianHttp);
	if (!s.appsScriptUrl.trim()) {
		throw new Error("Set up the Google connection first: Settings → Block Draw → Google Sheets (it is used for Google Slides too).");
	}
	const bridge = new AppsScriptTransport(s.appsScriptUrl.trim(), s.appsScriptSecret, obsidianHttp);
	return new AppsScriptSlidesTransport((action, payload) => bridge.call(action, payload));
}

/**
 * Exports frames as slides of editable shapes, text and connectors. A whole-drawing export
 * returns the info to store so the next export updates the same presentation; a one-frame
 * export always makes a new presentation and returns null.
 */
export async function exportGoogleSlides(
	ctx: ExportContext,
	source: TFile,
	drawing: DrawingFile,
	opts: { frameId?: string | null; forceNew?: boolean } = {},
): Promise<{ presentationId: string; url: string; exportedAt: string; slideIds: string[] } | null> {
	const frame = opts.frameId ? drawing.elements.find((e) => e.id === opts.frameId) : null;
	const single = isFrame(frame) ? frame : null;
	const slides = slidePlan(drawing, source.basename, single?.id ?? null);
	if (!slides.length) throw new Error(single ? `The frame “${single.title}” has no blocks to export.` : "Nothing to export: the drawing has no blocks.");
	const transport = slidesTransport(ctx);
	if (ctx.settings.sheets.method !== "oauth") await confirmAppsScriptUrl(ctx.app, ctx.settings.sheets.appsScriptUrl.trim());
	const previous = drawing.exports?.googleSlides;
	const target =
		!single && !opts.forceNew && ctx.settings.sheets.updateExisting && previous?.presentationId
			? { presentationId: previous.presentationId, slideIds: previous.slideIds ?? [] }
			: null;
	const title = single ? `${source.basename} – ${single.title.trim() || "Frame"}` : source.basename;
	const notice = new Notice("Exporting to Google Slides…", 0);
	try {
		const result = await exportToGoogleSlides(slides, transport, { title, target, onProgress: (m) => notice.setMessage(`Google Slides: ${m}`) });
		notice.hide();
		new Notice(`${result.created ? "Created" : "Updated"} the Google Slides presentation for “${title}” (${slides.length} slide${slides.length === 1 ? "" : "s"}).`);
		if (ctx.settings.sheets.openAfterExport) void openExternal(ctx.app, result.url);
		return single ? null : { presentationId: result.presentationId, url: result.url, exportedAt: new Date().toISOString(), slideIds: result.slideIds };
	} catch (e) {
		notice.hide();
		throw e;
	}
}

/* ------------------------------------------------------------- images */

/** `webFonts` makes the SVG load the Google Fonts stylesheet when it is opened, so only pass it for SVG files. */
export function drawingSvg(drawing: DrawingFile, frameId?: string | null, webFonts = false): { svg: string; width: number; height: number } {
	const { svg, width, height } = sceneToSvg(drawing.elements, { theme: LIGHT_THEME, frameId, padding: 32, webFonts });
	return { svg, width, height };
}

export async function exportSvgFile(ctx: ExportContext, source: TFile, drawing: DrawingFile, frameId?: string | null): Promise<TFile> {
	const path = await exportPath(ctx, source, `${safeName(source.basename)}${frameSuffix(drawing, frameId)}.svg`);
	const file = await writeText(ctx.app, path, drawingSvg(drawing, frameId, ctx.settings.webFonts).svg);
	new Notice(`Exported SVG to ${file.path}`);
	return file;
}

/** The largest canvas Chromium can draw on: pixels per side, and in all. */
const MAX_SIDE = 16384;
const MAX_PIXELS = 16384 * 16384;

/** `scale`, or less for a drawing so large that its image could not be made. */
export function pngScale(width: number, height: number, scale = 2): number {
	return Math.min(scale, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_PIXELS / (width * height)));
}

/** Rasterizes the SVG export at 2× for crisp images, or as large as an image can be. */
export async function svgToPng(svg: string, width: number, height: number, scale = pngScale(width, height)): Promise<ArrayBuffer> {
	const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	try {
		const img = new Image();
		await new Promise<void>((resolve, reject) => {
			img.onload = () => resolve();
			img.onerror = () => reject(new Error("Could not render the drawing as an image."));
			img.src = url;
		});
		const canvas = createEl("canvas");
		canvas.width = Math.max(1, Math.floor(width * scale));
		canvas.height = Math.max(1, Math.floor(height * scale));
		const g = canvas.getContext("2d");
		if (!g) throw new Error("Canvas is not available.");
		g.scale(scale, scale);
		g.drawImage(img, 0, 0, width, height);
		const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
		if (!png) throw new Error("PNG encoding failed.");
		return await png.arrayBuffer();
	} finally {
		URL.revokeObjectURL(url);
	}
}

export async function exportPngFile(ctx: ExportContext, source: TFile, drawing: DrawingFile, frameId?: string | null): Promise<TFile> {
	const { svg, width, height } = drawingSvg(drawing, frameId);
	const png = await svgToPng(svg, width, height);
	const path = await exportPath(ctx, source, `${safeName(source.basename)}${frameSuffix(drawing, frameId)}.png`);
	const file = await writeBinary(ctx.app, path, png);
	new Notice(`Exported PNG to ${file.path}`);
	return file;
}
