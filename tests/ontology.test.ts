import { describe, expect, it } from "vitest";
import { normalizeElements } from "../src/model/file";
import { buildOntology, ontologyJson, ontologyTurtle, suggestedProperties } from "../src/model/ontology";
import { withProperties } from "../src/model/ops";
import { readProperties } from "../src/model/media";
import type { BlockElement, DrawElement } from "../src/model/types";
import { block, connector } from "./helpers";

const sample = (): DrawElement[] => [
	block("api", 0, 0, { title: "Orders API", tag: "Service", properties: [["owner", "Payments"], ["sla", "99.9"]] }),
	block("auth", 300, 0, { title: "Auth", tag: "Service", properties: [["owner", ""]] }),
	block("db", 600, 0, { title: "Orders DB", tag: "Database", properties: [["engine", "PostgreSQL"]] }),
	block("x", 0, 300, { title: "Note" }),
	connector("c1", "api", "db", { label: "reads" }),
	connector("c2", "auth", "db", { label: "reads" }),
	connector("c3", "api", "auth"),
];

describe("ontology", () => {
	it("reads object types, their properties and link types from the drawing", () => {
		const o = buildOntology(sample());
		expect(o.types.map((t) => [t.name, t.objects.length])).toEqual([["Service", 2], ["Database", 1], ["Untyped", 1]]);
		const service = o.types[0];
		expect(service.properties).toEqual([
			{ name: "owner", filled: 1, kind: "text" },
			{ name: "sla", filled: 1, kind: "number" },
		]);
		expect(o.linkTypes.map((l) => [l.key, l.links.length])).toEqual([
			["Service —reads→ Database", 2],
			["Service —links to→ Service", 1],
		]);
	});

	it("reports data-quality issues with the elements to fix", () => {
		const issues = buildOntology(sample()).issues;
		expect(issues.map((i) => [i.text, i.ids])).toEqual([
			["1 block has no type (tag)", ["x"]],
			["1 Service object lacks “owner”", ["auth"]],
			["1 Service object lacks “sla”", ["auth"]],
			["1 link has no label (link type)", ["c3"]],
		]);
	});

	it("suggests the properties other objects of the same type have", () => {
		const els = sample();
		expect(suggestedProperties(els, els[1] as BlockElement)).toEqual(["sla"]);
		expect(suggestedProperties(els, els[3] as BlockElement)).toEqual([]);
	});

	it("exports JSON and RDF Turtle", () => {
		const json = ontologyJson(sample()) as { objectTypes: unknown[]; links: unknown[]; objects: { properties: object }[] };
		expect(json.objectTypes).toHaveLength(3);
		expect(json.links).toHaveLength(3);
		expect(json.objects[0].properties).toEqual({ owner: "Payments", sla: "99.9" });
		const ttl = ontologyTurtle(sample());
		expect(ttl).toContain("bd:Service a owl:Class ; rdfs:label \"Service\" .");
		expect(ttl).toContain("bd:r_reads a owl:ObjectProperty");
		expect(ttl).toContain("bd:o_api a bd:Service ;\n  rdfs:label \"Orders API\" ;\n  bd:p_owner \"Payments\" ;\n  bd:p_sla \"99.9\" .");
		expect(ttl).toContain("bd:o_api bd:r_reads bd:o_db .");
	});
});

describe("block properties in the file", () => {
	it("are cleaned on load: names trimmed, first of a repeated name wins, bad pairs dropped", () => {
		expect(readProperties([[" owner ", "A"], ["owner", "B"], ["", "x"], [3, "y"], ["n"]])).toEqual([["owner", "A"], ["n", ""]]);
		expect(readProperties([])).toBeNull();
		expect(readProperties("x")).toBeNull();
	});

	it("keep their place before inFront, and an empty list removes the field", () => {
		const b = { ...block("a", 0, 0), inFront: true } as BlockElement;
		const withProps = withProperties(b, [["k", "v"]]);
		expect(Object.keys(withProps).slice(-2)).toEqual(["properties", "inFront"]);
		expect("properties" in withProperties(withProps, [])).toBe(false);
		const [loaded] = normalizeElements([withProps]) as BlockElement[];
		expect(Object.keys(loaded).slice(-2)).toEqual(["properties", "inFront"]);
	});
});
