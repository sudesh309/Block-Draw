import type { TFile } from "obsidian";
import type { Capability } from "../kernel/settings";
import { parseDrawing, serializeDrawing } from "../model/file";
import type { DrawingFile } from "../model/types";
import type { BlockDrawView } from "./BlockDrawView";
import { copyDiagramText, copyJson, copyKnowledge, exportKnowledgeNote, copyMermaid, exportGoogleSheets, exportGoogleSlides, exportGraphFile, exportOntologyFile, exportJsonFile, exportPngFile, exportSvgFile, exportXlsxFile, type ExportContext } from "./exports";

export interface ExportJob {
	file: TFile;
	drawing: DrawingFile;
	/** The frame to export on its own (exports that can do that), or null for the whole drawing. */
	frameId: string | null;
	/** The drawing's open view, if any: unsaved edits are exported and export info is kept there. */
	view: BlockDrawView | null;
}

/** One row of the EXPORTERS table. */
export interface ExporterDef {
	/** Title in menus. */
	label: string;
	/** Title while one frame is selected, for exports that can export a single frame. */
	frameLabel?: (frameTitle: string) => string;
	/** Lucide icon name. */
	icon: string;
	/** Command palette entry. Never change an id: people bind hotkeys to it. */
	command: { id: string; name: string };
	/** The drawing's export menu ("view") and the file explorer's menu for drawings ("file"). */
	menus: readonly ("view" | "file")[];
	/** Starts a new section in the export menu. */
	separator?: boolean;
	/** Hosts it connects to. Together with the settings' needs they are the network allow-list. */
	needs?: readonly Capability[];
	run(ctx: ExportContext, job: ExportJob): Promise<void>;
}

const GOOGLE_SHEETS_HOSTS: readonly Capability[] = ["net:sheets.googleapis.com", "net:oauth2.googleapis.com", "net:script.google.com"];

/** Keeps where a drawing was exported to in the drawing itself: in its view, or in the file once the view shows something else. */
async function rememberExport(ctx: ExportContext, file: TFile, view: BlockDrawView | null, info: NonNullable<DrawingFile["exports"]>): Promise<void> {
	if (view?.shows(file)) {
		view.updateMeta((m) => ({ ...m, exports: { ...m.exports, ...info } }));
		return;
	}
	await ctx.app.vault.process(file, (text) => {
		const d = parseDrawing(text);
		return serializeDrawing({ ...d, exports: { ...d.exports, ...info } });
	});
}

async function toGoogleSheets(ctx: ExportContext, { file, drawing, view }: ExportJob, forceNew: boolean): Promise<void> {
	const info = await exportGoogleSheets(ctx, file, drawing, { forceNew });
	// Remember the spreadsheet so the next export updates it in place.
	await rememberExport(ctx, file, view, { googleSheet: info });
}

const GOOGLE_SLIDES_HOSTS: readonly Capability[] = ["net:slides.googleapis.com", "net:oauth2.googleapis.com", "net:script.google.com"];

async function toGoogleSlides(ctx: ExportContext, { file, drawing, view, frameId }: ExportJob, forceNew: boolean): Promise<void> {
	const info = await exportGoogleSlides(ctx, file, drawing, { frameId, forceNew });
	if (!info) return; // one frame: a new presentation, not remembered
	await rememberExport(ctx, file, view, { googleSlides: info });
}

/**
 * The EXPORTERS table: every way a drawing leaves Block Draw. The export menu, the file explorer's
 * menu, the command palette and the network allow-list all come from these rows; their order is
 * the menu order.
 */
export const EXPORTERS = {
	gsheet: {
		label: "Export to Google Sheets",
		icon: "sheet",
		command: { id: "export-google-sheets", name: "Export to Google Sheets" },
		menus: ["view", "file"],
		needs: GOOGLE_SHEETS_HOSTS,
		run: (ctx, job) => toGoogleSheets(ctx, job, false),
	},
	"gsheet-new": {
		label: "Export to a new Google Sheet",
		icon: "sheet",
		command: { id: "export-google-sheets-new", name: "Export to a new Google Sheet" },
		menus: [],
		needs: GOOGLE_SHEETS_HOSTS,
		run: (ctx, job) => toGoogleSheets(ctx, job, true),
	},
	gslides: {
		label: "Export to Google Slides",
		frameLabel: (title) => `Export frame “${title}” to Google Slides`,
		icon: "presentation",
		command: { id: "export-google-slides", name: "Export to Google Slides (selected frame or every frame)" },
		menus: ["view", "file"],
		needs: GOOGLE_SLIDES_HOSTS,
		run: (ctx, job) => toGoogleSlides(ctx, job, false),
	},
	"gslides-new": {
		label: "Export to a new Google Slides presentation",
		icon: "presentation",
		command: { id: "export-google-slides-new", name: "Export to a new Google Slides presentation" },
		menus: [],
		needs: GOOGLE_SLIDES_HOSTS,
		run: (ctx, job) => toGoogleSlides(ctx, job, true),
	},
	xlsx: {
		label: "Export Excel workbook (.xlsx)",
		icon: "sheet",
		command: { id: "export-xlsx", name: "Export Excel workbook (.xlsx)" },
		menus: ["view", "file"],
		run: async (ctx, { file, drawing }) => {
			await exportXlsxFile(ctx, file, drawing);
		},
	},
	json: {
		label: "Export JSON",
		icon: "braces",
		command: { id: "export-json", name: "Export JSON" },
		menus: ["view", "file"],
		separator: true,
		run: async (ctx, { file, drawing }) => {
			await exportJsonFile(ctx, file, drawing);
		},
	},
	"copy-json": {
		label: "Copy JSON to clipboard",
		icon: "braces",
		command: { id: "copy-json", name: "Copy JSON to clipboard" },
		menus: ["view"],
		run: (ctx, { file, drawing }) => copyJson(ctx, file, drawing),
	},
	mermaid: {
		label: "Export Mermaid (.mmd)",
		icon: "git-fork",
		command: { id: "export-mermaid", name: "Export Mermaid diagram (.mmd)" },
		menus: ["view", "file"],
		separator: true,
		run: async (ctx, { file, drawing }) => {
			await exportGraphFile(ctx, file, drawing, "mermaid");
		},
	},
	"copy-mermaid": {
		label: "Copy as Mermaid for a note",
		icon: "git-fork",
		command: { id: "copy-mermaid", name: "Copy as Mermaid for a note" },
		menus: ["view"],
		run: (_ctx, { drawing }) => copyMermaid(drawing),
	},
	"copy-text": {
		label: "Copy as text for a note",
		icon: "code",
		command: { id: "copy-text", name: "Copy as diagram text for a note" },
		menus: ["view"],
		run: (_ctx, { drawing }) => copyDiagramText(drawing),
	},
	dot: {
		label: "Export Graphviz DOT (.dot)",
		icon: "git-fork",
		command: { id: "export-dot", name: "Export Graphviz DOT (.dot)" },
		menus: ["view", "file"],
		run: async (ctx, { file, drawing }) => {
			await exportGraphFile(ctx, file, drawing, "dot");
		},
	},
	plantuml: {
		label: "Export PlantUML (.puml)",
		icon: "git-fork",
		command: { id: "export-plantuml", name: "Export PlantUML (.puml)" },
		menus: ["view", "file"],
		run: async (ctx, { file, drawing }) => {
			await exportGraphFile(ctx, file, drawing, "plantuml");
		},
	},
	graphml: {
		label: "Export GraphML (.graphml)",
		icon: "git-fork",
		command: { id: "export-graphml", name: "Export GraphML (.graphml) for yEd, Gephi, NetworkX" },
		menus: ["view", "file"],
		run: async (ctx, { file, drawing }) => {
			await exportGraphFile(ctx, file, drawing, "graphml");
		},
	},
	"ontology-json": {
		label: "Export ontology (JSON)",
		icon: "boxes",
		command: { id: "export-ontology-json", name: "Export ontology: object types, link types, objects (JSON)" },
		menus: ["view", "file"],
		separator: true,
		run: async (ctx, { file, drawing }) => {
			await exportOntologyFile(ctx, file, drawing, "json");
		},
	},
	"ontology-ttl": {
		label: "Export ontology as RDF (Turtle)",
		icon: "boxes",
		command: { id: "export-ontology-ttl", name: "Export ontology as RDF/OWL (Turtle .ttl)" },
		menus: ["view", "file"],
		run: async (ctx, { file, drawing }) => {
			await exportOntologyFile(ctx, file, drawing, "ttl");
		},
	},
	"copy-knowledge": {
		label: "Copy facts for an AI chat",
		icon: "bot",
		command: { id: "copy-knowledge", name: "Copy facts for an AI chat" },
		menus: ["view"],
		separator: true,
		run: (_ctx, { file, drawing }) => copyKnowledge(file, drawing),
	},
	knowledge: {
		label: "Export knowledge for AI (.md)",
		icon: "bot",
		command: { id: "export-knowledge", name: "Export knowledge for AI (.md)" },
		menus: ["view", "file"],
		run: async (ctx, { file, drawing }) => {
			await exportKnowledgeNote(ctx, file, drawing);
		},
	},
	png: {
		label: "Export as PNG",
		frameLabel: (title) => `Export frame “${title}” as PNG`,
		icon: "image",
		command: { id: "export-png", name: "Export as PNG (selected frame or whole drawing)" },
		menus: ["view"],
		separator: true,
		run: async (ctx, { file, drawing, frameId }) => {
			await exportPngFile(ctx, file, drawing, frameId);
		},
	},
	svg: {
		label: "Export as SVG",
		frameLabel: (title) => `Export frame “${title}” as SVG`,
		icon: "image",
		command: { id: "export-svg", name: "Export as SVG (selected frame or whole drawing)" },
		menus: ["view"],
		run: async (ctx, { file, drawing, frameId }) => {
			await exportSvgFile(ctx, file, drawing, frameId);
		},
	},
} satisfies Record<string, ExporterDef>;

export type ExportKind = keyof typeof EXPORTERS;

/** The rows in menu order. */
export const exporterRows = (): [ExportKind, ExporterDef][] => Object.entries(EXPORTERS) as [ExportKind, ExporterDef][];
