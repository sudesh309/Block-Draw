import { buildOntology, UNTYPED, type ObjectType } from "../../model/ontology";
import type { DrawElement } from "../../model/types";
import { shortcut } from "../commands";
import { clearEl, el } from "../dom";
import type { Editor } from "../Editor";
import { iconButton } from "./controls";

const KIND_ICON: Record<string, string> = { number: "#", boolean: "◐", url: "↗", date: "◷", text: "T" };

/**
 * Ontology panel: the object types, link types and data-quality issues of the drawing, read from
 * the blocks' types (tags) and properties and the links' labels. Clicking a row selects what it
 * stands for and brings it into view; a filter narrows every list.
 */
export class OntologyPanel {
	readonly el: HTMLDivElement;
	private readonly filter: HTMLInputElement;
	private readonly body: HTMLDivElement;
	private seen: readonly DrawElement[] | null = null;
	private open = new Set<string>();

	constructor(private readonly ed: Editor) {
		this.el = el("div", "bd-ontology-panel bd-panel", ed.root);
		const head = el("div", "bd-panel-head", this.el);
		el("div", "bd-panel-title", head, "Ontology");
		iconButton(head, "close", "Close", () => this.toggle(false));
		this.filter = el("input", "bd-input bd-ontology-filter", this.el);
		this.filter.type = "search";
		this.filter.placeholder = "Filter types, properties, links";
		this.filter.setAttribute("aria-label", "Filter the ontology");
		this.body = el("div", "bd-ontology-body", this.el);
		ed.listen(this.el, "pointerdown", (e) => e.stopPropagation());
		ed.listen(this.filter, "keydown", (e) => {
			e.stopPropagation();
			if ((e as KeyboardEvent).key === "Escape") this.toggle(false);
		});
		ed.listen(this.filter, "input", () => {
			this.seen = null;
			this.update();
		});
	}

	isOpen(): boolean {
		return this.el.classList.contains("is-open");
	}

	toggle(open = !this.isOpen()): void {
		this.el.classList.toggle("is-open", open);
		this.seen = null;
		if (!open) this.ed.root.focus({ preventScroll: true });
		this.ed.requestRender();
	}

	private reveal(ids: string[]): void {
		const ed = this.ed;
		const live = ids.filter((id) => ed.byId.has(id));
		if (!live.length) return;
		ed.setSelection(live);
		ed.zoomToSelection();
		ed.root.focus({ preventScroll: true });
	}

	update(): void {
		if (!this.isOpen() || this.seen === this.ed.elements || this.ed.pointer.isBusy()) return;
		this.seen = this.ed.elements;
		const o = buildOntology(this.ed.elements);
		const q = this.filter.value.trim().toLowerCase();
		const hit = (...texts: string[]) => !q || texts.some((t) => t.toLowerCase().includes(q));
		clearEl(this.body);

		const props = o.types.reduce((n, t) => n + t.properties.length * t.objects.length, 0);
		const filled = o.types.reduce((n, t) => n + t.properties.reduce((m, p) => m + p.filled, 0), 0);
		const typed = o.types.filter((t) => t.name !== UNTYPED);
		const stats = el("div", "bd-ontology-stats", this.body);
		stat(stats, String(typed.length), "object types");
		stat(stats, String(o.linkTypes.length), "link types");
		stat(stats, props ? `${Math.round((filled / props) * 100)}%` : "—", "properties filled");

		el("div", "bd-graph-section", this.body, "Object types");
		const types = o.types.filter((t) => hit(t.name, ...t.properties.map((p) => p.name)));
		if (!types.length) el("div", "bd-graph-note", this.body, o.types.length ? "Nothing matches the filter." : "No blocks yet. Give blocks a type in their Type field.");
		for (const t of types) this.typeRow(t, q);

		const links = o.linkTypes.filter((l) => hit(l.key));
		if (links.length) el("div", "bd-graph-section", this.body, "Link types");
		for (const l of links) {
			const row = el("div", "bd-graph-item bd-ontology-link", this.body);
			const line = el("div", "bd-ontology-link-line", row);
			el("span", "bd-ontology-chip", line, l.source);
			el("span", "bd-ontology-verb", line, `${l.label} →`);
			el("span", "bd-ontology-chip", line, l.target);
			el("span", "bd-graph-meta", row, `${l.links.length} ${l.links.length === 1 ? "link" : "links"}`);
			row.addEventListener("click", () => this.reveal(l.links));
		}

		const issues = o.issues.filter((i) => hit(i.text));
		el("div", "bd-graph-section", this.body, `Data quality${issues.length ? ` · ${issues.length}` : ""}`);
		if (!issues.length) el("div", "bd-graph-note", this.body, "Every object has a type and every property is filled.");
		for (const i of issues) {
			const row = el("div", "bd-graph-item is-warning", this.body);
			el("span", "bd-graph-label", row, i.text);
			el("span", "bd-graph-meta", row, "Select them");
			row.addEventListener("click", () => this.reveal(i.ids));
		}
		el("div", "bd-graph-note", this.body, `A block's Type is its object type; add properties in the side panel. ${shortcut("ontology")} opens this panel.`);
	}

	private typeRow(t: ObjectType, q: string): void {
		const row = el("div", "bd-ontology-type", this.body);
		const head = el("div", "bd-graph-item bd-ontology-type-head", row);
		const dot = el("span", "bd-ontology-dot", head);
		if (/^#[0-9a-f]{3,8}$/i.test(t.color)) dot.style.background = t.color;
		el("span", "bd-graph-label", head, t.name);
		el("span", "bd-ontology-count", head, String(t.objects.length));
		const expanded = this.open.has(t.name) || (!!q && t.properties.some((p) => p.name.toLowerCase().includes(q)));
		const caret = iconButton(head, expanded ? "up" : "down", expanded ? "Hide properties" : "Show properties", (e) => {
			e.stopPropagation();
			if (this.open.has(t.name)) this.open.delete(t.name);
			else this.open.add(t.name);
			this.seen = null;
			this.update();
		});
		caret.classList.add("bd-ontology-caret");
		head.addEventListener("click", () => this.reveal(t.objects));
		head.title = `Select the ${t.objects.length} ${t.name} ${t.objects.length === 1 ? "object" : "objects"}`;
		if (!expanded) return;
		const list = el("div", "bd-ontology-props", row);
		if (!t.properties.length) el("div", "bd-graph-note", list, "No properties yet.");
		for (const p of t.properties) {
			const line = el("div", "bd-ontology-prop", list);
			el("span", "bd-ontology-kind", line, KIND_ICON[p.kind] ?? "T").title = p.kind;
			el("span", "bd-ontology-prop-name", line, p.name);
			const bar = el("span", "bd-ontology-fill", line);
			el("span", "", bar).style.width = `${Math.round((p.filled / t.objects.length) * 100)}%`;
			bar.title = `${p.filled} of ${t.objects.length} filled`;
		}
	}
}

function stat(parent: HTMLElement, value: string, label: string): void {
	const box = el("div", "bd-ontology-stat", parent);
	el("div", "bd-ontology-stat-value", box, value);
	el("div", "bd-ontology-stat-label", box, label);
}
