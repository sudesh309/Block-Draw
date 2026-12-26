import { unionBounds, type Point } from "../geometry/geom";
import { buildDiagram } from "../model/diagramBuild";
import { isDiagramText, parseDiagramText, type DiagramText } from "../model/diagramText";
import { isMermaid, parseMermaid } from "../model/mermaidRead";
import { insertClones, translateElements } from "../model/ops";
import { isBox } from "../model/types";
import { DRAWN } from "./blocks";
import type { Editor } from "./Editor";

/** A Mermaid flowchart, or a `blockdraw` code block holding a diagram; null for any other text. */
export function readPastedDiagram(text: string): DiagramText | null {
	const found = isMermaid(text) ? parseMermaid(text) : null;
	if (found) return found.nodes.length ? found : null;
	const own = /^\s*```blockdraw[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(text.replace(/\r\n/g, "\n"));
	return own && isDiagramText(own[1]) ? parseDiagramText(own[1]) : null;
}

/** Puts a pasted diagram on the canvas, around `at` or the middle of the view. */
export function pasteDiagram(ed: Editor, text: string, at?: Point): boolean {
	const diagram = readPastedDiagram(text);
	if (!diagram) return false;
	const { elements } = buildDiagram(diagram, DRAWN);
	const b = unionBounds(elements.filter(isBox));
	if (!b) return false;
	const p = at ?? ed.view.center();
	const to = ed.snapPoint({ x: p.x - b.width / 2, y: p.y - b.height / 2 });
	const ids = new Set(elements.map((e) => e.id));
	const moved = translateElements(elements, ids, to.x - b.x, to.y - b.y);
	const wasEmpty = !ed.elements.length;
	ed.commit(insertClones(ed.elements, moved, ids), { selection: ids });
	if (wasEmpty || !ed.view.overlaps({ ...b, ...to })) ed.zoomToFit({ animate: true });
	if (diagram.problems.length) ed.host.notice(`Some of the pasted diagram could not be read: ${diagram.problems[0].text}`);
	return true;
}
