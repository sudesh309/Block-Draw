/**
 * A fake Google Slides API for tests: checks every request against the published schema
 * (tests/fixtures/slides-api-schema.json, pruned from
 * https://slides.googleapis.com/$discovery/rest?version=v1 to the request kinds the export uses):
 * request kinds, field names, types, enum values and field masks. It then replays the requests
 * against a model of the API's object rules. Used by the unit tests and the Obsidian e2e bridge.
 */
import API_JSON from "../fixtures/slides-api-schema.json";
import { toPresentationInfo, type PresentationInfo, type SlidesRequest, type SlidesTransport } from "../../src/export/gslides/transport";
import { SheetsError } from "../../src/export/gsheets/transport";
interface Prop {
	type?: string;
	$ref?: string;
	enum?: string[];
	format?: string;
	items?: Prop;
}
interface Schema {
	properties?: Record<string, Prop>;
}
const API = API_JSON as unknown as {
	request: Record<string, string>;
	schemas: Record<string, Schema>;
};

function checkValue(v: unknown, p: Prop, path: string, errors: string[]): void {
	if (p.$ref) return checkObject(v, p.$ref, path, errors);
	switch (p.type) {
		case "string":
			if (typeof v !== "string") errors.push(`${path}: expected a string`);
			else if (p.enum && !p.enum.includes(v)) errors.push(`${path}: "${v}" is not one of ${p.enum.join(", ")}`);
			return;
		case "integer":
			if (!Number.isInteger(v)) errors.push(`${path}: expected an integer, got ${JSON.stringify(v)}`);
			return;
		case "number":
			if (typeof v !== "number" || !Number.isFinite(v)) errors.push(`${path}: expected a number, got ${JSON.stringify(v)}`);
			return;
		case "boolean":
			if (typeof v !== "boolean") errors.push(`${path}: expected a boolean`);
			return;
		case "array":
			if (!Array.isArray(v)) errors.push(`${path}: expected an array`);
			else v.forEach((x, i) => checkValue(x, p.items as Prop, `${path}[${i}]`, errors));
			return;
		default:
			errors.push(`${path}: unknown schema type ${p.type}`);
	}
}

function checkObject(v: unknown, ref: string, path: string, errors: string[]): void {
	const schema = API.schemas[ref];
	if (!schema) return void errors.push(`${path}: schema ${ref} missing from the fixture`);
	if (!v || typeof v !== "object" || Array.isArray(v)) return void errors.push(`${path}: expected a ${ref} object`);
	for (const [k, x] of Object.entries(v)) {
		const p = schema.properties?.[k];
		if (!p) errors.push(`${path}.${k}: ${ref} has no field "${k}"`);
		else checkValue(x, p, `${path}.${k}`, errors);
	}
}

/** Resolves a dotted field-mask path from a schema; returns the schema reached, or an error. */
function maskTarget(ref: string, path: string): string | null {
	let cur: string | undefined = ref;
	for (const part of path.split(".")) {
		const p: Prop | undefined = cur ? API.schemas[cur]?.properties?.[part] : undefined;
		if (!p) return `"${path}" does not exist in ${ref}`;
		cur = p.$ref;
	}
	return null;
}

/** Leaf paths set in an object ("a.b.c"), stopping at fields whose schema is not an object. */
function leafPaths(v: Record<string, unknown>, prefix = ""): string[] {
	return Object.entries(v).flatMap(([k, x]) =>
		x && typeof x === "object" && !Array.isArray(x) && Object.keys(x).length ? leafPaths(x as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
	);
}

const MASKED: Record<string, [string, string]> = {
	updateShapeProperties: ["shapeProperties", "ShapeProperties"],
	updateLineProperties: ["lineProperties", "LineProperties"],
	updateTextStyle: ["style", "TextStyle"],
	updateParagraphStyle: ["style", "ParagraphStyle"],
};

export function validateRequests(requests: SlidesRequest[]): string[] {
	const errors: string[] = [];
	requests.forEach((req, i) => {
		const kinds = Object.keys(req);
		if (kinds.length !== 1) return void errors.push(`#${i}: a request must have exactly one kind, has ${kinds.join(", ")}`);
		const kind = kinds[0];
		const ref = API.request[kind];
		if (!ref) return void errors.push(`#${i}: unknown request kind ${kind}`);
		const body = req[kind] as Record<string, unknown>;
		checkObject(body, ref, `#${i}.${kind}`, errors);
		const masked = MASKED[kind];
		if (masked) {
			const [field, schema] = masked;
			const mask = String(body.fields ?? "");
			const paths = mask.split(",").filter(Boolean);
			if (!paths.length) errors.push(`#${i}.${kind}: empty field mask`);
			for (const p of paths) {
				const bad = maskTarget(schema, p);
				if (bad) errors.push(`#${i}.${kind}.fields: ${bad}`);
			}
			// Everything that is set must be named by the mask, or the API ignores it.
			for (const leaf of leafPaths((body[field] ?? {}) as Record<string, unknown>)) {
				if (!paths.some((p) => leaf === p || leaf.startsWith(`${p}.`))) errors.push(`#${i}.${kind}: "${leaf}" is set but not in the field mask "${mask}"`);
			}
		}
	});
	return errors;
}

/* ------------------------------------------------- a model of the Slides API's object rules */

export type Obj =
	| { kind: "slide"; notesId: string }
	| { kind: "notes"; text: number }
	| { kind: "shape"; page: string; shapeType: string; text: number }
	| { kind: "table"; page: string; rows: number; columns: number; cells: Map<string, number> }
	| { kind: "line"; page: string; start?: string; end?: string };

const ID = /^[a-zA-Z0-9_][a-zA-Z0-9_\-:]*$/;

export class FakeSlides implements SlidesTransport {
	readonly name = "fake";
	objects = new Map<string, Obj>();
	order: string[] = [];
	calls: { kind: string; count: number }[] = [];
	all: SlidesRequest[] = [];
	private n = 0;
	presentationId = "deck1";

	private newId(kind: string): string {
		return `g_${kind}_${++this.n}`;
	}

	addSlide(id = this.newId("p")): string {
		const notesId = this.newId("n");
		this.objects.set(id, { kind: "slide", notesId });
		this.objects.set(notesId, { kind: "notes", text: 0 });
		this.order.push(id);
		return id;
	}

	private info(): PresentationInfo {
		return toPresentationInfo({
			presentationId: this.presentationId,
			pageSize: { width: { magnitude: 9144000, unit: "EMU" }, height: { magnitude: 5143500, unit: "EMU" } },
			slides: this.order.map((objectId) => ({
				objectId,
				slideProperties: { notesPage: { notesProperties: { speakerNotesObjectId: (this.objects.get(objectId) as { notesId: string }).notesId } } },
			})),
		});
	}

	async create(): Promise<PresentationInfo> {
		return this.createNow();
	}

	async get(id: string): Promise<PresentationInfo> {
		return this.getNow(id);
	}

	async batchUpdate(id: string, requests: SlidesRequest[]): Promise<void> {
		this.batchUpdateNow(id, requests);
	}

	/** Synchronous forms, for the Apps Script sandbox where Slides calls are synchronous. */
	createNow(): PresentationInfo {
		this.addSlide("p");
		this.calls.push({ kind: "create", count: 0 });
		return this.info();
	}

	getNow(id: string): PresentationInfo {
		if (id !== this.presentationId) throw new SheetsError("Requested entity was not found.", 404, true);
		this.calls.push({ kind: "get", count: 0 });
		return this.info();
	}

	batchUpdateNow(id: string, requests: SlidesRequest[]): void {
		if (id !== this.presentationId) throw new SheetsError("Requested entity was not found.", 404, true);
		const errors = validateRequests(requests);
		if (errors.length) throw new Error(`Schema errors:\n${errors.slice(0, 20).join("\n")}`);
		// A batch is atomic: work on copies, keep them only if every request succeeds.
		const objects = new Map(this.objects);
		const order = [...this.order];
		requests.forEach((r, i) => this.apply(r, objects, order, `#${i}`));
		this.objects = objects;
		this.order = order;
		this.calls.push({ kind: "batchUpdate", count: requests.length });
		this.all.push(...requests);
	}

	private apply(req: SlidesRequest, objects: Map<string, Obj>, order: string[], at: string): void {
		const [kind, body] = Object.entries(req)[0] as [string, Record<string, any>];
		const fail = (m: string) => {
			throw new Error(`${at} ${kind}: ${m}`);
		};
		const fresh = (oid: string) => {
			if (typeof oid !== "string" || oid.length < 5 || oid.length > 50 || !ID.test(oid)) fail(`invalid object id ${oid}`);
			if (objects.has(oid)) fail(`object id ${oid} already exists`);
		};
		const onSlide = (ep: any) => {
			if (objects.get(ep?.pageObjectId)?.kind !== "slide") fail(`page ${ep?.pageObjectId} is not a slide`);
			for (const d of [ep.size?.width, ep.size?.height]) if (!d || !(d.magnitude > 0)) fail("element size must be positive");
			return ep.pageObjectId as string;
		};
		const textOf = (): { len: number; set: (n: number) => void } => {
			const o = objects.get(body.objectId);
			if (!o) fail(`no object ${body.objectId}`);
			if (o?.kind === "table") {
				const loc = body.cellLocation;
				if (!loc || loc.rowIndex < 0 || loc.rowIndex >= o.rows || loc.columnIndex < 0 || loc.columnIndex >= o.columns) fail("cell location outside the table");
				const key = `${loc.rowIndex}:${loc.columnIndex}`;
				return { len: o.cells.get(key) ?? 0, set: (n) => o.cells.set(key, n) };
			}
			if (body.cellLocation) fail("cellLocation on something that is not a table");
			if (o?.kind !== "shape" && o?.kind !== "notes") fail(`${body.objectId} cannot hold text`);
			const t = o as { text: number };
			return { len: t.text, set: (n) => (t.text = n) };
		};
		const range = (len: number) => {
			const r = body.textRange;
			if (len === 0) fail("styling an empty text");
			if (r.type === "ALL") return;
			if (r.type !== "FIXED_RANGE" || !(r.startIndex >= 0 && r.startIndex < r.endIndex && r.endIndex <= len)) fail(`bad range ${JSON.stringify(r)} for text of ${len}`);
		};
		switch (kind) {
			case "createSlide": {
				fresh(body.objectId);
				const idx = body.insertionIndex ?? order.length;
				if (idx < 0 || idx > order.length) fail(`insertion index ${idx} outside 0..${order.length}`);
				const notesId = this.newId("n");
				objects.set(body.objectId, { kind: "slide", notesId });
				objects.set(notesId, { kind: "notes", text: 0 });
				order.splice(idx, 0, body.objectId);
				return;
			}
			case "createShape":
				fresh(body.objectId);
				objects.set(body.objectId, { kind: "shape", page: onSlide(body.elementProperties), shapeType: body.shapeType, text: 0 });
				return;
			case "createTable": {
				fresh(body.objectId);
				const t = body.elementProperties.transform;
				if (t && (t.scaleX !== 1 || t.scaleY !== 1 || t.shearX || t.shearY)) fail("table transforms must have scale 1 and no shear");
				if (!(body.rows >= 1 && body.columns >= 1)) fail("a table needs a row and a column");
				objects.set(body.objectId, { kind: "table", page: onSlide(body.elementProperties), rows: body.rows, columns: body.columns, cells: new Map() });
				return;
			}
			case "createLine":
				fresh(body.objectId);
				objects.set(body.objectId, { kind: "line", page: onSlide(body.elementProperties) });
				return;
			case "insertText": {
				if (!body.text) fail("inserting empty text");
				const t = textOf();
				if (!(body.insertionIndex >= 0 && body.insertionIndex <= t.len)) fail("insertion index outside the text");
				t.set(t.len + body.text.length);
				return;
			}
			case "updateTextStyle":
			case "updateParagraphStyle":
				range(textOf().len);
				return;
			case "updateShapeProperties":
			case "updatePageElementAltText": {
				const o = objects.get(body.objectId);
				if (kind === "updateShapeProperties" ? o?.kind !== "shape" : !o || o.kind === "slide" || o.kind === "notes") fail(`${body.objectId} is not a fitting page element`);
				return;
			}
			case "updateLineProperties": {
				const o = objects.get(body.objectId);
				if (o?.kind !== "line") fail(`${body.objectId} is not a line`);
				const line = o as Extract<Obj, { kind: "line" }>;
				for (const end of ["startConnection", "endConnection"] as const) {
					const c = body.lineProperties[end];
					if (!c) continue;
					const target = objects.get(c.connectedObjectId);
					// Tables, lines and groups have no connection sites.
					if (target?.kind !== "shape") fail(`cannot connect to ${c.connectedObjectId} (${target?.kind ?? "missing"})`);
					if ((target as { page: string }).page !== line.page) fail("connected shape is on another slide");
					if (c.connectionSiteIndex !== 0) fail("only site 0 is known to exist on every preset shape");
					if (end === "startConnection") line.start = c.connectedObjectId;
					else line.end = c.connectedObjectId;
				}
				return;
			}
			case "rerouteLine": {
				const o = objects.get(body.objectId);
				if (o?.kind !== "line" || !o.start || !o.end || o.start === o.end) fail("reroute needs a line connected at both ends to different elements");
				return;
			}
			case "deleteObject": {
				const o = objects.get(body.objectId);
				if (!o) fail(`no object ${body.objectId}`);
				if (o?.kind === "slide") {
					if (order.length === 1) fail("a presentation must keep a slide");
					order.splice(order.indexOf(body.objectId), 1);
				}
				objects.delete(body.objectId);
				return;
			}
			default:
				fail("not modelled");
		}
	}

	/** Objects on a slide, by kind. */
	on(slideId: string): Obj[] {
		return [...this.objects.values()].filter((o) => "page" in o && o.page === slideId);
	}
}
