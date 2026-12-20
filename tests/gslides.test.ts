import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { chunk, exportToGoogleSlides } from "../src/export/gslides/exporter";
import { slidePlan } from "../src/export/gslides/slides";
import { AppsScriptSlidesTransport, PRESENTATION_FIELDS, RestSlidesTransport, toPresentationInfo, type SlidesRequest } from "../src/export/gslides/transport";
import { FakeSlides, validateRequests, type Obj } from "./fakes/fakeSlides";
import { SheetsError, type HttpRequest } from "../src/export/gsheets/transport";
import { createEmptyDrawing } from "../src/model/file";
import { BLOCK_SHAPES, type ConnectorElement, type DrawElement, type DrawingFile } from "../src/model/types";
import { block, connector, frame } from "./helpers";


/* ---------------------------------------------------------------------------------- fixtures */

const styled = (c: ConnectorElement, style: Partial<ConnectorElement["style"]>, extra: Partial<ConnectorElement> = {}): ConnectorElement => ({ ...c, ...extra, style: { ...c.style, ...style } });

function drawing(): DrawingFile {
	const d = createEmptyDrawing();
	const shapes = BLOCK_SHAPES.map((shape, i) =>
		block(`s${i}`, 40 + (i % 4) * 220, 60 + Math.floor(i / 4) * 160, {
			frameId: "f1",
			shape,
			title: `${shape} “block”\nsecond line`,
			tag: i % 2 ? "Service" : "",
			description: i === 1 ? "Shown 😀 description" : "",
			descriptionOpen: true,
			link: i === 2 ? "https://example.com/doc" : i === 3 ? "[[Some note]]" : null,
			comment: i === 4 ? "A comment" : "",
			...(i === 5 ? { properties: [["owner", "Payments"]] as [string, string][] } : {}),
			style: { ...block("x", 0, 0).style, fill: i === 6 ? "transparent" : "#a5d8ff", strokeStyle: i === 2 ? "dashed" : "solid", strokeWidth: i === 3 ? 0 : 2, textAlign: i === 0 ? "left" : "center", textVAlign: i === 0 ? "top" : "middle" },
		}),
	);
	const empty = block("blank", 40, 400, { frameId: "f1", title: "" });
	const table = block("tbl", 300, 400, { frameId: "f1", title: "", table: [["Name", "Owner"], ["Orders", ""], ["Auth", "Identity"]] });
	const pic = block("pic", 560, 400, { frameId: "f2", title: "", image: "data:image/png;base64,iVBORw0KGgo=" });
	const big = block("big", 40, 600, { frameId: "f2", table: Array.from({ length: 25 }, (_, r) => [`r${r}`, "x"]) });
	const loose = block("loose", 2000, 2000, { title: "Outside" });
	d.elements = [
		frame("f1", 0, 0, 1000, 560, { title: "Architecture", description: "Say this first." }),
		frame("f2", 1100, 0, 900, 900, { title: "Data" }),
		...shapes,
		empty,
		table,
		pic,
		big,
		loose,
		styled(connector("c1", "s0", "s1", { label: "calls" }), { startArrow: "dot", endArrow: "triangle" }),
		styled(connector("c2", "s1", "s2"), { strokeStyle: "dotted" }, { routing: "straight" }),
		styled(connector("c3", "s2", "s3"), {}, { routing: "curved", waypoints: [{ x: 500, y: 300 }] }),
		connector("c4", "s4", "tbl", { label: "reads" }),
		connector("c5", "tbl", "blank"),
		connector("c6", "s0", "pic"), // crosses frames: not on either slide
		connector("c7", "s5", "s6", { label: "   " }),
	];
	return d;
}

/* ------------------------------------------------------------------------------------- tests */

describe("Google Slides export", () => {
	it("plans one slide per frame, then blocks outside frames; or one slide without frames", () => {
		const plan = slidePlan(drawing(), "My drawing");
		expect(plan.map((s) => [s.title, s.blocks.length, s.connectors.length])).toEqual([
			["Architecture", 10, 6],
			["Data", 2, 0],
			["Other blocks", 1, 0],
		]);
		expect(plan[0].notes).toBe("Say this first.");
		expect(slidePlan(drawing(), "x", "f2").map((s) => s.title)).toEqual(["Data"]);
		const flat = createEmptyDrawing();
		flat.elements = [block("a", 0, 0), block("b", 300, 0), connector("ab", "a", "b")];
		expect(slidePlan(flat, "Flat").map((s) => [s.title, s.blocks.length, s.connectors.length])).toEqual([["Flat", 2, 1]]);
		expect(slidePlan(createEmptyDrawing(), "Empty")).toEqual([]);
	});

	it("creates a presentation whose every request matches the Slides API schema and object rules", async () => {
		const api = new FakeSlides();
		const res = await exportToGoogleSlides(slidePlan(drawing(), "My drawing"), api, { title: "My drawing", token: "bdtest1" });
		expect(res.created).toBe(true);
		expect(res.slideIds).toHaveLength(3);
		expect(api.order).toEqual(res.slideIds); // Google's starter slide is gone
		expect(res.url).toBe(`https://docs.google.com/presentation/d/deck1/edit#slide=id.${res.slideIds[0]}`);

		const first = api.on(res.slideIds[0]);
		const shapes = first.filter((o) => o.kind === "shape") as Extract<Obj, { kind: "shape" }>[];
		// 8 shapes + 1 empty block + title + 2 link labels ("calls", "reads"; a blank label adds none)
		expect(shapes.map((s) => s.shapeType).sort()).toEqual(
			["CAN", "DIAMOND", "ELLIPSE", "HEXAGON", "PARALLELOGRAM", "RECTANGLE", "RECTANGLE", "ROUND_RECTANGLE", "ROUND_RECTANGLE", "TEXT_BOX", "TEXT_BOX", "TEXT_BOX"].sort(),
		);
		expect(first.filter((o) => o.kind === "table")).toHaveLength(1);
		const lines = first.filter((o) => o.kind === "line") as Extract<Obj, { kind: "line" }>[];
		expect(lines).toHaveLength(6);
		// Lines between shapes are glued; lines touching the table are free (tables cannot hold connectors).
		expect(lines.filter((l) => l.start && l.end)).toHaveLength(4);
		expect(api.all.filter((r) => "rerouteLine" in r)).toHaveLength(4);

		// The big table (25 rows) is written as text; the picture block becomes a shape.
		const data = api.on(res.slideIds[1]);
		expect(data.filter((o) => o.kind === "table")).toHaveLength(0);
		expect(data.filter((o) => o.kind === "shape")).toHaveLength(3); // title + 2 blocks

		// Speaker notes from the frame description.
		const notes = api.all.filter((r) => "insertText" in r && (r.insertText as { text: string }).text === "Say this first.");
		expect(notes).toHaveLength(1);
		const notesId = (api.objects.get(res.slideIds[0]) as { notesId: string }).notesId;
		expect((notes[0].insertText as { objectId: string }).objectId).toBe(notesId);
	});

	it("writes block text with styled runs whose ranges count UTF-16 units", async () => {
		const api = new FakeSlides();
		await exportToGoogleSlides(slidePlan(drawing(), "x"), api, { title: "x", token: "bdtest2" });
		const inserts = api.all.filter((r) => "insertText" in r).map((r) => r.insertText as { objectId: string; text: string });
		const withDesc = inserts.find((t) => t.text.includes("Shown 😀 description"));
		expect(withDesc?.text).toBe("SERVICE\nrectangle “block”\nsecond line\nShown 😀 description");
		const runs = api.all
			.filter((r) => "updateTextStyle" in r && (r.updateTextStyle as { objectId: string }).objectId === withDesc?.objectId)
			.map((r) => (r.updateTextStyle as { textRange: { type: string; startIndex?: number; endIndex?: number } }).textRange);
		const text = withDesc?.text ?? "";
		expect(runs).toContainEqual({ type: "FIXED_RANGE", startIndex: text.indexOf("Shown"), endIndex: text.length });
		expect(runs).toContainEqual({ type: "FIXED_RANGE", startIndex: 0, endIndex: "SERVICE".length });
		// Empty table cells get no text request at all.
		const cells = api.all.filter((r) => "insertText" in r && (r.insertText as { cellLocation?: unknown }).cellLocation);
		expect(cells).toHaveLength(5);
		// Web links become shape links; note links do not.
		const links = api.all.filter((r) => "updateShapeProperties" in r && (r.updateShapeProperties as { shapeProperties: { link?: unknown } }).shapeProperties.link);
		expect(links.map((r) => (r.updateShapeProperties as { shapeProperties: { link: unknown } }).shapeProperties.link)).toEqual([{ url: "https://example.com/doc" }]);
	});

	it("fits every slide's content on the page", async () => {
		const api = new FakeSlides();
		await exportToGoogleSlides(slidePlan(drawing(), "x"), api, { title: "x", token: "bdtest3" });
		for (const r of api.all) {
			const body = Object.values(r)[0] as { elementProperties?: { size: { width: { magnitude: number }; height: { magnitude: number } }; transform: { translateX: number; translateY: number; scaleX: number; scaleY: number } } };
			const ep = body.elementProperties;
			if (!ep) continue;
			const w = ep.size.width.magnitude * ep.transform.scaleX;
			const h = ep.size.height.magnitude * ep.transform.scaleY;
			const xs = [ep.transform.translateX, ep.transform.translateX + w];
			const ys = [ep.transform.translateY, ep.transform.translateY + h];
			expect(Math.min(...xs)).toBeGreaterThanOrEqual(-1);
			expect(Math.max(...xs)).toBeLessThanOrEqual(9144000 + 1);
			expect(Math.min(...ys)).toBeGreaterThanOrEqual(-1);
			expect(Math.max(...ys)).toBeLessThanOrEqual(5143500 + 1);
		}
	});

	it("re-exports in place: replaces its own slides, keeps slides people added", async () => {
		const api = new FakeSlides();
		const one = await exportToGoogleSlides(slidePlan(drawing(), "x"), api, { title: "x", token: "bdrun1" });
		const mine = api.addSlide("users_slide");
		const two = await exportToGoogleSlides(slidePlan(drawing(), "x"), api, { title: "x", token: "bdrun2", target: { presentationId: "deck1", slideIds: one.slideIds } });
		expect(two.created).toBe(false);
		expect(api.order).toEqual([...two.slideIds, mine]);
		for (const id of one.slideIds) expect(api.objects.has(id)).toBe(false);
	});

	it("makes a new presentation when the remembered one is gone", async () => {
		const api = new FakeSlides();
		const res = await exportToGoogleSlides(slidePlan(drawing(), "x"), api, { title: "x", token: "bdrun3", target: { presentationId: "deleted", slideIds: ["a"] } });
		expect(res.created).toBe(true);
	});

	it("splits large drawings into several batches that each stand on their own", async () => {
		const d = createEmptyDrawing();
		for (let i = 0; i < 150; i++) d.elements.push(block(`b${i}`, (i % 15) * 200, Math.floor(i / 15) * 120, { title: `B${i}` }));
		for (let i = 1; i < 150; i++) d.elements.push(connector(`c${i}`, `b${i - 1}`, `b${i}`));
		const api = new FakeSlides();
		await exportToGoogleSlides(slidePlan(d, "big"), api, { title: "big", token: "bdbig" });
		const batches = api.calls.filter((c) => c.kind === "batchUpdate").map((c) => c.count);
		expect(batches.length).toBeGreaterThan(3);
		expect(Math.max(...batches)).toBeLessThanOrEqual(400);
		expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
	});

	it("refuses an empty drawing", async () => {
		await expect(exportToGoogleSlides([], new FakeSlides(), { title: "x" })).rejects.toThrow(/no blocks/);
	});
});

describe("Google Slides transports", () => {
	it("reads page sizes in EMU or points, and builds the address from the id", () => {
		const info = toPresentationInfo({ presentationId: "a/b", pageSize: { width: { magnitude: 720, unit: "PT" }, height: { magnitude: 405, unit: "PT" } }, slides: [{ objectId: "s1" }] });
		expect(info).toEqual({ presentationId: "a/b", url: "https://docs.google.com/presentation/d/a%2Fb/edit", pageWidth: 9144000, pageHeight: 5143500, slides: [{ objectId: "s1", notesId: null }] });
		expect(() => toPresentationInfo({} as never)).toThrow(/Unexpected response/);
	});

	it("calls the Slides REST API", async () => {
		const sent: HttpRequest[] = [];
		const http = async (req: HttpRequest) => {
			sent.push(req);
			return { status: 200, text: JSON.stringify({ presentationId: "p1", slides: [] }) };
		};
		const t = new RestSlidesTransport(async () => "tok", http);
		await t.create("Deck");
		await t.get("p1");
		await t.batchUpdate("p1", [{ deleteObject: { objectId: "abcde" } }]);
		expect(sent.map((r) => [r.method, r.url])).toEqual([
			["POST", "https://slides.googleapis.com/v1/presentations"],
			["GET", `https://slides.googleapis.com/v1/presentations/p1?fields=${encodeURIComponent(PRESENTATION_FIELDS)}`],
			["POST", "https://slides.googleapis.com/v1/presentations/p1:batchUpdate"],
		]);
		expect(sent[0].headers).toEqual({ Authorization: "Bearer tok" });
		expect(JSON.parse(sent[2].body ?? "")).toEqual({ requests: [{ deleteObject: { objectId: "abcde" } }] });
		const failing = new RestSlidesTransport(async () => "tok", async () => ({ status: 404, text: JSON.stringify({ error: { message: "Requested entity was not found." } }) }));
		await expect(failing.get("x")).rejects.toMatchObject({ notFound: true, message: "Requested entity was not found." });
	});

	it("sends the bridge's slides actions, and explains an older bridge", async () => {
		const calls: [string, Record<string, unknown>][] = [];
		const t = new AppsScriptSlidesTransport(async <T,>(action: string, payload: Record<string, unknown>) => {
			calls.push([action, payload]);
			return { presentationId: "p1", slides: [] } as T;
		});
		await t.create("Deck");
		await t.get("p1");
		await t.batchUpdate("p1", []);
		expect(calls.map(([a]) => a)).toEqual(["slides.create", "slides.get", "slides.batchUpdate"]);
		expect(calls[1][1]).toEqual({ presentationId: "p1", fields: PRESENTATION_FIELDS });
		const old = new AppsScriptSlidesTransport(async () => {
			throw new SheetsError("Unknown action: slides.create");
		});
		await expect(old.create("x")).rejects.toThrow(/older than Google Slides export/);
	});

	it("the Apps Script bridge forwards the slides actions to the Slides service", () => {
		const code = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
		const replies: unknown[] = [];
		const created: unknown[] = [];
		const env = {
			ContentService: { createTextOutput: (s: string) => ({ setMimeType: () => (replies.push(JSON.parse(s)), s) }), MimeType: { JSON: "json" } },
			Session: { getEffectiveUser: () => ({ getEmail: () => "me@example.com" }) },
			Sheets: {},
			Slides: {
				Presentations: {
					create: (p: unknown) => (created.push(p), { presentationId: "p9" }),
					get: (id: string, args: unknown) => ({ presentationId: id, args }),
					batchUpdate: (body: unknown, id: string) => created.push([id, body]),
				},
			},
		};
		const run = new Function(...Object.keys(env), `${code.replace("'change-me-to-a-long-random-string';", "'s3cret';")}\nreturn doPost;`)(...Object.values(env)) as (e: unknown) => void;
		const post = (body: object) => run({ postData: { contents: JSON.stringify({ secret: "s3cret", ...body }) } });
		post({ action: "slides.create", title: "Deck" });
		post({ action: "slides.get", presentationId: "p9", fields: "presentationId" });
		post({ action: "slides.batchUpdate", presentationId: "p9", requests: [{ deleteObject: { objectId: "abcde" } }] });
		post({ action: "slides.nope" });
		post({ action: "ping" });
		expect(replies).toEqual([
			{ ok: true, result: { presentationId: "p9" } },
			{ ok: true, result: { presentationId: "p9", args: { fields: "presentationId" } } },
			{ ok: true, result: {} },
			{ ok: false, error: "Unknown action: slides.nope" },
			{ ok: true, result: { version: 2, user: "me@example.com" } },
		]);
		expect(created).toEqual([{ title: "Deck" }, ["p9", { requests: [{ deleteObject: { objectId: "abcde" } }] }]]);
	});
});

export type { DrawElement };
