import type { DependencyTrace } from "../../model/graph";
import type { BlockElement } from "../../model/types";
import { el } from "../dom";

/** The spotlight's facts: the block and its type, and how much and how far it reaches on each side. */
export function fillPresentLegend(legend: HTMLElement, root: BlockElement, trace: DependencyTrace, onClear: () => void): void {
	const rootPill = el("span", "bd-legend-pill bd-legend-root", legend);
	el("span", "bd-legend-dot bd-legend-dot-focus", rootPill);
	el("span", "bd-legend-text", rootPill, root.title.trim().split("\n")[0] || "Block");
	if (root.tag.trim()) el("span", "bd-legend-detail", rootPill, root.tag.trim());
	for (const [side, name, count] of [
		["up", "upstream", trace.upstream.size],
		["down", "downstream", trace.downstream.size],
	] as const) {
		const pill = el("span", `bd-legend-pill bd-legend-${side}`, legend);
		el("span", `bd-legend-dot bd-legend-dot-${side}`, pill);
		el("span", "bd-legend-text", pill, `${count} ${name}`);
		const depth = Math.max(0, ...[...(trace.hops?.values() ?? [])].filter((h) => h.side === side).map((h) => h.n));
		if (count) el("span", "bd-legend-detail", pill, depth === 1 ? "1 hop" : `${depth} hops`);
	}

	const clearBtn = el("button", "bd-legend-clear", legend, "✕");
	clearBtn.type = "button";
	clearBtn.title = "Clear spotlight (esc)";
	clearBtn.setAttribute("aria-label", "Clear spotlight (esc)");
	clearBtn.addEventListener("pointerdown", (e) => e.preventDefault());
	clearBtn.addEventListener("click", onClear);
}
