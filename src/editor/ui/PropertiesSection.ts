import { buildOntology, suggestedProperties } from "../../model/ontology";
import { withProperties } from "../../model/ops";
import { isBlock, type BlockElement } from "../../model/types";
import { clearEl, el } from "../dom";
import type { Editor } from "../Editor";
import { iconButton, section } from "./controls";

let lists = 0;

/** Offers the drawing's object types while typing a block's tag. */
export function typeSuggestions(ed: Editor, tagSection: HTMLElement): void {
	const input = tagSection.querySelector("input, textarea");
	if (!input) return;
	const list = el("datalist", "", tagSection);
	list.id = `bd-types-${++lists}`;
	input.setAttribute("list", list.id);
	ed.listen(input, "focus", () => {
		clearEl(list);
		for (const t of buildOntology(ed.elements).types) if (t.name !== "Untyped") el("option", "", list).value = t.name;
	});
}

/**
 * The block's ontology properties as an editable name/value table. Names other objects of the
 * same type use are offered as one-click additions, so objects of a type share one schema.
 * Returns the sync function of the panel.
 */
export function propertiesSection(ed: Editor, parent: HTMLElement, id: string): () => void {
	const body = section(parent, "Properties (ontology)");
	body.classList.add("bd-properties");
	let shown = "";
	const block = (): BlockElement | null => {
		const b = ed.byId.get(id);
		return isBlock(b) ? b : null;
	};
	const save = (props: [string, string][]) => {
		const b = block();
		if (!b) return;
		const clean = props.filter(([k]) => k.trim()).map(([k, v]): [string, string] => [k.trim(), v]);
		const unique = clean.filter(([k], i) => clean.findIndex(([q]) => q === k) === i);
		if (JSON.stringify(unique) === JSON.stringify(b.properties ?? [])) return;
		ed.commit(ed.elements.map((e) => (e.id === id && isBlock(e) ? withProperties(e, unique) : e)));
	};

	const render = (): void => {
		const b = block();
		if (!b) return;
		clearEl(body);
		const rows: [HTMLInputElement, HTMLInputElement][] = [];
		const current = (): [string, string][] => rows.map(([k, v]) => [k.value, v.value]);
		const addRow = (name: string, value: string, focus = false) => {
			const row = el("div", "bd-property-row", body);
			const k = el("input", "bd-input bd-property-name", row);
			const v = el("input", "bd-input bd-property-value", row);
			k.type = v.type = "text";
			k.placeholder = "Name";
			v.placeholder = "Value";
			k.value = name;
			v.value = value;
			k.setAttribute("aria-label", "Property name");
			v.setAttribute("aria-label", `Value of ${name || "property"}`);
			const pair: [HTMLInputElement, HTMLInputElement] = [k, v];
			rows.push(pair);
			for (const input of pair) {
				ed.listen(input, "keydown", (e) => {
					const key = e as KeyboardEvent;
					key.stopPropagation();
					if (key.key === "Enter") input.blur();
				});
				ed.listen(input, "change", () => save(current()));
			}
			if (!ed.options.readOnly) {
				iconButton(row, "close", "Remove property", () => {
					rows.splice(rows.indexOf(pair), 1);
					save(current());
					render();
				});
			} else {
				k.readOnly = v.readOnly = true;
			}
			if (focus) k.focus();
		};
		for (const [k, v] of b.properties ?? []) addRow(k, v);
		if (ed.options.readOnly) {
			if (!b.properties?.length) el("div", "bd-property-empty", body, "No properties");
			return;
		}
		const actions = el("div", "bd-property-actions", body);
		const add = el("button", "bd-property-add", actions, "+ Property");
		add.type = "button";
		ed.listen(add, "click", () => {
			addRow("", "", true);
			body.appendChild(actions);
		});
		for (const name of suggestedProperties(ed.elements, b).slice(0, 6)) {
			const chip = el("button", "bd-property-suggest", actions, `+ ${name}`);
			chip.type = "button";
			chip.title = `Other ${b.tag.trim() || "untyped"} objects have “${name}”`;
			ed.listen(chip, "click", () => {
				save([...current(), [name, ""]]);
				render();
				const inputs = body.querySelectorAll<HTMLInputElement>(".bd-property-value");
				inputs[inputs.length - 1]?.focus();
			});
		}
	};

	const sync = () => {
		const b = block();
		const key = JSON.stringify([b?.properties ?? [], b?.tag, ed.elements.length]);
		if (key === shown || body.contains(body.ownerDocument.activeElement)) return;
		shown = key;
		render();
	};
	sync();
	return sync;
}
