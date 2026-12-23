import { isBlock, isConnector, type BlockElement, type DrawElement } from "./types";

/*
 * The ontology of a drawing, read from what is drawn: every block is an object, its tag is its
 * object type and its properties are the type's properties; every link is a link between two
 * objects, and its label (with the types of its ends) is the link type. Nothing here is stored:
 * the drawing is the single source of truth, so the schema can never disagree with it.
 */

/** Object type of blocks without a tag. */
export const UNTYPED = "Untyped";

export interface PropertyDef {
	name: string;
	/** How many objects of the type set it (non-empty value). */
	filled: number;
	/** Inferred value kind: number, boolean, url, date or text. */
	kind: "number" | "boolean" | "url" | "date" | "text";
}

export interface ObjectType {
	name: string;
	/** Block ids, in drawing order. */
	objects: string[];
	properties: PropertyDef[];
	/** Most used fill of its blocks: the type's color in lists and chips. */
	color: string;
}

export interface LinkType {
	/** "Service —calls→ Database" style key: source type, label, target type. */
	key: string;
	source: string;
	label: string;
	target: string;
	links: string[];
}

export interface OntologyIssue {
	key: string;
	text: string;
	/** Elements to select to fix it. */
	ids: string[];
}

export interface Ontology {
	types: ObjectType[];
	linkTypes: LinkType[];
	issues: OntologyIssue[];
}

export const typeOf = (b: BlockElement): string => b.tag.trim() || UNTYPED;

function kindOf(values: string[]): PropertyDef["kind"] {
	const v = values.map((x) => x.trim()).filter(Boolean);
	if (!v.length) return "text";
	if (v.every((x) => /^-?\d+(\.\d+)?%?$/.test(x))) return "number";
	if (v.every((x) => /^(true|false|yes|no)$/i.test(x))) return "boolean";
	if (v.every((x) => /^https?:\/\//i.test(x))) return "url";
	if (v.every((x) => /^\d{4}-\d{2}-\d{2}/.test(x))) return "date";
	return "text";
}

export function buildOntology(elements: readonly DrawElement[]): Ontology {
	const blocks = elements.filter(isBlock);
	const byId = new Map(blocks.map((b) => [b.id, b]));
	const grouped = new Map<string, BlockElement[]>();
	for (const b of blocks) {
		const t = typeOf(b);
		const list = grouped.get(t);
		if (list) list.push(b);
		else grouped.set(t, [b]);
	}

	const types: ObjectType[] = [...grouped].map(([name, members]) => {
		const names: string[] = [];
		const values = new Map<string, string[]>();
		for (const b of members) {
			for (const [k, v] of b.properties ?? []) {
				if (!values.has(k)) {
					values.set(k, []);
					names.push(k);
				}
				values.get(k)?.push(v);
			}
		}
		const fills = new Map<string, number>();
		for (const b of members) fills.set(b.style.fill, (fills.get(b.style.fill) ?? 0) + 1);
		const color = [...fills].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
		return {
			name,
			objects: members.map((b) => b.id),
			properties: names.map((n) => ({ name: n, filled: (values.get(n) ?? []).filter((v) => v.trim()).length, kind: kindOf(values.get(n) ?? []) })),
			color,
		};
	});
	types.sort((a, b) => (a.name === UNTYPED ? 1 : b.name === UNTYPED ? -1 : b.objects.length - a.objects.length || a.name.localeCompare(b.name)));

	const linkMap = new Map<string, LinkType>();
	const unlabeled: string[] = [];
	for (const c of elements) {
		if (!isConnector(c)) continue;
		const from = byId.get(c.from.id);
		const to = byId.get(c.to.id);
		if (!from || !to) continue;
		const label = c.label.trim().split("\n")[0] ?? "";
		if (!label) unlabeled.push(c.id);
		const source = typeOf(from);
		const target = typeOf(to);
		const key = `${source} —${label || "links to"}→ ${target}`;
		const lt = linkMap.get(key);
		if (lt) lt.links.push(c.id);
		else linkMap.set(key, { key, source, label: label || "links to", target, links: [c.id] });
	}
	const linkTypes = [...linkMap.values()].sort((a, b) => b.links.length - a.links.length || a.key.localeCompare(b.key));

	const issues: OntologyIssue[] = [];
	const untyped = grouped.get(UNTYPED) ?? [];
	if (untyped.length) issues.push({ key: "untyped", text: `${untyped.length} ${untyped.length === 1 ? "block has" : "blocks have"} no type (tag)`, ids: untyped.map((b) => b.id) });
	for (const t of types) {
		for (const p of t.properties) {
			const missing = t.objects.filter((id) => !(byId.get(id)?.properties ?? []).some(([k, v]) => k === p.name && v.trim()));
			if (missing.length) issues.push({ key: `missing:${t.name}:${p.name}`, text: `${missing.length} ${t.name} ${missing.length === 1 ? "object lacks" : "objects lack"} “${p.name}”`, ids: missing });
		}
	}
	if (unlabeled.length) issues.push({ key: "unlabeled", text: `${unlabeled.length} ${unlabeled.length === 1 ? "link has" : "links have"} no label (link type)`, ids: unlabeled });
	return { types, linkTypes, issues };
}

/** Property names other objects of the block's type use that this block does not have yet. */
export function suggestedProperties(elements: readonly DrawElement[], block: BlockElement): string[] {
	const type = typeOf(block);
	const have = new Set((block.properties ?? []).map(([k]) => k));
	const out: string[] = [];
	for (const e of elements) {
		if (!isBlock(e) || e.id === block.id || typeOf(e) !== type) continue;
		for (const [k] of e.properties ?? []) if (!have.has(k) && !out.includes(k)) out.push(k);
	}
	return out;
}

/* --------------------------------------------------------------- exports */

/** Text as part of a Turtle name: letters and digits, without the few (², ½, ①…) that names may not hold. */
const slug = (s: string) => s.trim().replace(/[^\p{L}\p{N}]+|[ª²³µ¹º¼½¾\u2460-\u2BFF]+/gu, "_").replace(/^_+|_+$/g, "") || "x";

/** Turtle names by what they stand for. Two things whose names look alike once slugged ("C++", "C#") stay apart. */
function turtleNames(): (prefix: string, text: string) => string {
	const names = new Map<string, string>();
	const used = new Set<string>();
	return (prefix, text) => {
		const key = `${prefix} ${text}`;
		let name = names.get(key);
		if (!name) {
			const base = prefix + slug(text);
			name = base;
			for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
			used.add(name);
			names.set(key, name);
		}
		return `bd:${name}`;
	};
}

/** The ontology as data: schema (object and link types) and instances (objects and links). */
export function ontologyJson(elements: readonly DrawElement[]): unknown {
	const o = buildOntology(elements);
	const byId = new Map(elements.map((e) => [e.id, e]));
	return {
		format: "block-draw/ontology",
		version: 1,
		objectTypes: o.types.map((t) => ({ name: t.name, count: t.objects.length, properties: t.properties.map(({ name, kind, filled }) => ({ name, kind, filled })) })),
		linkTypes: o.linkTypes.map((l) => ({ source: l.source, label: l.label, target: l.target, count: l.links.length })),
		objects: elements.filter(isBlock).map((b) => ({ id: b.id, type: typeOf(b), title: b.title, description: b.description, properties: Object.fromEntries(b.properties ?? []) })),
		links: o.linkTypes.flatMap((l) =>
			l.links.map((id) => {
				const c = byId.get(id);
				return isConnector(c) ? { id, type: l.label, from: c.from.id, to: c.to.id } : null;
			}),
		).filter(Boolean),
	};
}

const ttl = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n|\r/g, "\\n")}"`;

/** The ontology as RDF Turtle: OWL classes and object properties, then the individuals. */
export function ontologyTurtle(elements: readonly DrawElement[]): string {
	const o = buildOntology(elements);
	const out = [
		"@prefix bd: <urn:block-draw:> .",
		"@prefix owl: <http://www.w3.org/2002/07/owl#> .",
		"@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .",
		"@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
		"",
	];
	const name = turtleNames();
	const props = new Set<string>();
	for (const t of o.types) {
		out.push(`${name("", t.name)} a owl:Class ; rdfs:label ${ttl(t.name)} .`);
		for (const p of t.properties) {
			if (props.has(p.name)) continue;
			props.add(p.name);
			out.push(`${name("p_", p.name)} a owl:DatatypeProperty ; rdfs:label ${ttl(p.name)} .`);
		}
	}
	const rels = new Set<string>();
	for (const l of o.linkTypes) {
		const id = name("r_", l.label);
		if (rels.has(id)) continue;
		rels.add(id);
		out.push(`${id} a owl:ObjectProperty ; rdfs:label ${ttl(l.label)} .`);
	}
	out.push("");
	const blocks = elements.filter(isBlock);
	for (const b of blocks) {
		const lines = [`${name("o_", b.id)} a ${name("", typeOf(b))}`, `rdfs:label ${ttl(b.title.trim())}`];
		if (b.description.trim()) lines.push(`rdfs:comment ${ttl(b.description.trim())}`);
		for (const [k, v] of b.properties ?? []) lines.push(`${name("p_", k)} ${ttl(v)}`);
		out.push(lines.join(" ;\n  ") + " .");
	}
	const known = new Set(blocks.map((b) => b.id));
	for (const c of elements) {
		if (!isConnector(c) || !known.has(c.from.id) || !known.has(c.to.id)) continue;
		out.push(`${name("o_", c.from.id)} ${name("r_", c.label.trim().split("\n")[0] || "links to")} ${name("o_", c.to.id)} .`);
	}
	return out.join("\n") + "\n";
}
