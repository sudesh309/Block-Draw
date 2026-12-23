import { beforeEach, describe, expect, it, vi } from "vitest";
import { toDot, toGraphMl, toMermaid, toPlantUml } from "../src/export/graph";
import { sanitizeSheetTitle } from "../src/export/workbook/model";
import { compileKeymap, type CommandDef, type KeyPress } from "../src/kernel/commands";
import { createEmptyDrawing, parseDrawing, serializeDrawing } from "../src/model/file";
import { readTable } from "../src/model/media";
import { ontologyTurtle } from "../src/model/ontology";
import { reorderElements } from "../src/model/ops";
import type { DrawElement, DrawingFile } from "../src/model/types";
import { block, connector, frame } from "./helpers";

vi.mock("../src/obsidian/exports", async (load) => ({
	...(await load<typeof import("../src/obsidian/exports")>()),
	exportGoogleSheets: vi.fn(async () => ({ spreadsheetId: "new", url: "https://docs.google.com/x", exportedAt: "now", sheetIds: [1] })),
}));
import { EXPORTERS, type ExportJob } from "../src/obsidian/exporters";
import { frameSuffix, pngScale } from "../src/obsidian/exports";

/* Bugs found by the whole-plugin review for 0.13.0; each test failed before its fix. */

const drawing = (elements: DrawElement[]): DrawingFile => ({ ...createEmptyDrawing(), elements });
const order = (els: readonly DrawElement[]) => els.map((e) => e.id).join(" ");

describe("bring forward / send backward", () => {
	it("keeps the order of selected blocks that have a link between them in the file", () => {
		const els = [block("a", 0, 0), connector("l", "a", "b"), block("b", 0, 0), block("c", 0, 0)];
		const blocks = (list: readonly DrawElement[]) => order(list.filter((e) => e.type === "block"));
		expect(blocks(reorderElements(els, new Set(["a", "b"]), "forward"))).toBe("c a b");
		expect(blocks(reorderElements(els.slice(0, 3), new Set(["a", "b"]), "forward"))).toBe("a b");
		expect(blocks(reorderElements(els.slice(0, 3), new Set(["a", "b"]), "backward"))).toBe("a b");
	});
});

describe("text exports of awkward names", () => {
	it("Mermaid: # is not read as an entity, and a numbered title is not read as a list", () => {
		const text = toMermaid(drawing([block("a", 0, 0, { title: "#1; C#" }), block("b", 300, 0, { title: "1. Order" }), block("c", 600, 0, { title: "- Dash" })]));
		expect(text).toContain('"#35;1; C#35;"');
		expect(text).toContain('"1.\u00a0Order"');
		expect(text).toContain('"-\u00a0Dash"');
	});

	it("Windows line ends and control characters do not break the files", () => {
		const d = drawing([block("a", 0, 0, { title: "One\r\nTwo", description: "x\r\ny\u0001z" }), block("b", 300, 0), connector("l", "a", "b", { label: "p\r\nq" })]);
		for (const text of [toMermaid(d), toDot(d), toPlantUml(d)]) expect(text).not.toContain("\r");
		// eslint-disable-next-line no-control-regex -- what must not be there
		expect(toGraphMl(d)).not.toMatch(/[\u0000-\u0008]/);
	});

	it("Turtle: different names never become one, and every name is valid", () => {
		const text = ontologyTurtle([
			block("a", 0, 0, { tag: "C++", title: "x\r\ny", properties: [["m²", "1"], ["m", "2"]] }),
			block("b", 300, 0, { tag: "C#" }),
			connector("l1", "a", "b", { label: "is >" }),
			connector("l2", "b", "a", { label: "is <" }),
		]);
		expect(text).toContain('bd:C a owl:Class ; rdfs:label "C#" .');
		expect(text).toContain('bd:C_2 a owl:Class ; rdfs:label "C++" .');
		expect(text).toContain("bd:o_a a bd:C_2");
		expect(text).toContain('bd:p_m_2 "2"');
		expect(text).toContain("bd:o_a bd:r_is_2 bd:o_b .");
		expect(text).not.toContain("\r");
		expect(text).not.toMatch(/bd:\S*²/);
	});

	it("sheet titles cut to 31 characters do not end in an apostrophe or half an emoji", () => {
		expect(sanitizeSheetTitle(`${"a".repeat(30)}'bc`, "x")).toBe("a".repeat(30));
		expect(sanitizeSheetTitle(`${"a".repeat(30)}😀bc`, "x")).toBe("a".repeat(30));
	});
});

describe("hand-written tables", () => {
	it("keep numbers and true/false", () => {
		expect(readTable([["n", 3], [true, null]])).toEqual([["n", "3"], ["true", ""]]);
	});
});

describe("shortcuts on other keyboards", () => {
	const row = (id: string, key: string): CommandDef<null> => ({ id, label: id, group: "", keys: [key], run: () => undefined });
	const map = compileKeymap([row("undo", "Mod+Z"), row("block", "B"), row("help", "?")]);
	const press = (key: string, code: string, ctrlKey = false): KeyPress => ({ key, code, ctrlKey, metaKey: false, shiftKey: false, altKey: false });
	it("letters of another script count as the key's Latin letter", () => {
		expect(map.find(press("я", "KeyZ", true))?.id).toBe("undo");
		expect(map.find(press("и", "KeyB"))?.id).toBe("block");
	});
	it("a Latin layout keeps going by the letter, not by the place", () => {
		expect(map.find(press("y", "KeyZ", true))).toBeNull();
		expect(map.find(press("z", "KeyY", true))?.id).toBe("undo");
	});
});

describe("image and file limits", () => {
	it("a very large drawing is exported at the largest scale that works", () => {
		expect(pngScale(1000, 800)).toBe(2);
		expect(20000 * pngScale(20000, 500)).toBeLessThanOrEqual(16384);
		const k = pngScale(16000, 60000);
		expect(16000 * k * 60000 * k).toBeLessThanOrEqual(16384 * 16384);
	});
	it("a long frame title is cut in the file name", () => {
		const d = drawing([frame("f", 0, 0, 100, 100, { title: "é".repeat(400) }), frame("g", 0, 0, 100, 100, { title: "a/b" })]);
		expect(frameSuffix(d, "f").length).toBeLessThan(70);
		expect(frameSuffix(d, "g")).toBe(" - a b");
		expect(frameSuffix(d, null)).toBe("");
	});
});

describe("where an export is remembered", () => {
	let disk = "";
	const file = { path: "A.blockdraw" };
	const ctx = { app: { vault: { process: async (_: unknown, fn: (t: string) => string) => (disk = fn(disk)) } } };
	beforeEach(() => {
		disk = serializeDrawing(drawing([block("a", 0, 0)]));
	});
	const run = async (shows: boolean) => {
		const view = { shows: () => shows, updateMeta: vi.fn() };
		await EXPORTERS.gsheet.run(ctx as never, { file, drawing: parseDrawing(disk), frameId: null, view } as unknown as ExportJob);
		return view;
	};
	it("in the open view while it still shows the drawing", async () => {
		expect((await run(true)).updateMeta).toHaveBeenCalledOnce();
	});
	it("in the drawing's file once the view was closed or shows another drawing", async () => {
		expect((await run(false)).updateMeta).not.toHaveBeenCalled();
		expect(parseDrawing(disk).exports?.googleSheet?.spreadsheetId).toBe("new");
	});
});
