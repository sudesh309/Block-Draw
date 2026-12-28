import { describe, expect, it } from "vitest";
import { EXPORTERS, exporterRows } from "../src/obsidian/exporters";

describe("the EXPORTERS table", () => {
	it("keeps the command ids people bound hotkeys to (0.4.6, graph exports since 0.10.0)", () => {
		expect(exporterRows().map(([, ex]) => ex.command.id)).toEqual([
			"export-google-sheets",
			"export-google-sheets-new",
			"export-google-slides",
			"export-google-slides-new",
			"export-xlsx",
			"export-json",
			"copy-json",
			"export-mermaid",
			"copy-mermaid",
			"copy-text",
			"export-dot",
			"export-plantuml",
			"export-graphml",
			"export-ontology-json",
			"export-ontology-ttl",
			"copy-knowledge",
			"export-knowledge",
			"export-png",
			"export-svg",
		]);
	});

	it("puts the same entries in the same order in each menu", () => {
		const menu = (where: "view" | "file") => exporterRows().filter(([, ex]) => ex.menus.includes(where)).map(([, ex]) => ex.label);
		expect(menu("view")).toEqual(["Export to Google Sheets", "Export to Google Slides", "Export Excel workbook (.xlsx)", "Export JSON", "Copy JSON to clipboard", "Export Mermaid (.mmd)", "Copy as Mermaid for a note", "Copy as text for a note", "Export Graphviz DOT (.dot)", "Export PlantUML (.puml)", "Export GraphML (.graphml)", "Export ontology (JSON)", "Export ontology as RDF (Turtle)", "Copy facts for an AI chat", "Export knowledge for AI (.md)", "Export as PNG", "Export as SVG"]);
		expect(menu("file")).toEqual(["Export to Google Sheets", "Export to Google Slides", "Export Excel workbook (.xlsx)", "Export JSON", "Export Mermaid (.mmd)", "Export Graphviz DOT (.dot)", "Export PlantUML (.puml)", "Export GraphML (.graphml)", "Export ontology (JSON)", "Export ontology as RDF (Turtle)", "Export knowledge for AI (.md)"]);
		expect(EXPORTERS.png.frameLabel("Checkout")).toBe("Export frame “Checkout” as PNG");
		expect(EXPORTERS.gslides.frameLabel("Checkout")).toBe("Export frame “Checkout” to Google Slides");
	});

	it("declares the hosts each export connects to", () => {
		for (const [kind, ex] of exporterRows()) {
			for (const need of ex.needs ?? []) expect(need, kind).toMatch(/^net:[a-z0-9.-]+$/);
		}
		expect(EXPORTERS.gsheet.needs).toContain("net:sheets.googleapis.com");
		expect("needs" in EXPORTERS.xlsx).toBe(false);
		expect(EXPORTERS.gslides.needs).toEqual(["net:slides.googleapis.com", "net:oauth2.googleapis.com", "net:script.google.com"]);
	});
});
