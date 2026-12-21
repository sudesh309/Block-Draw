import { el } from "../dom";
import { iconButton } from "./controls";

/** The card behind "?" in a presentation: what the spotlight colors mean, and the keys. */
export function buildPresentGuide(root: HTMLElement, onClose: () => void): HTMLDivElement {
	const guide = el("div", "bd-present-guide bd-panel", root);
	const head = el("div", "bd-panel-head", guide);
	el("div", "bd-panel-title", head, "Presentation guide");
	iconButton(head, "close", "Close", onClose);

	const body = el("div", "bd-present-guide-body", guide);

	el("div", "bd-guide-heading", body, "Dependency spotlight (click a block)");
	const spotGrid = el("div", "bd-guide-spot-grid", body);
	for (const [cls, label, desc] of [
		["bd-legend-dot-focus", "Focus", "The block you clicked"],
		["bd-legend-dot-up", "Upstream", "What it depends on: data flowing in"],
		["bd-legend-dot-down", "Downstream", "What depends on it: data flowing out"],
		["bd-legend-dot-dim", "Dimmed", "Elements outside this flow"],
	]) {
		const row = el("div", "bd-guide-row", spotGrid);
		const dotWrap = el("span", "bd-guide-row-dot", row);
		el("span", `bd-legend-dot ${cls}`, dotWrap);
		el("strong", "bd-guide-label", row, label);
		el("span", "bd-guide-desc", row, desc);
	}

	el("div", "bd-guide-heading", body, "Navigation and shortcuts");
	const navGrid = el("div", "bd-guide-nav-grid", body);
	for (const [keys, action] of [
		["→ / Space / Enter", "Next slide"],
		["← / Backspace", "Previous slide"],
		["Click a block", "Toggle spotlight on its flow"],
		["Click a comment badge", "Show / hide that comment (the drawing is not changed)"],
		["Click canvas / Esc", "Clear spotlight"],
		["N", "Show / hide the notes (a frame's description)"],
		["B", "Blank the screen"],
		["S", "Toggle light / dark stage"],
		["L", "Toggle laser pointer"],
		["Mouse to the bottom edge", "Show the controls"],
		["Esc", "Exit presentation"],
	]) {
		const row = el("div", "bd-guide-nav-row", navGrid);
		el("span", "bd-guide-keys", row, keys);
		el("span", "bd-guide-action", row, action);
	}
	return guide;
}
