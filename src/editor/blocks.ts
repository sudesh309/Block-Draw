import { routeAround } from "../geometry/routeAround";
import type { BuildOptions } from "../model/diagramBuild";
import type { BlockElement } from "../model/types";
import { layoutBlockText } from "../render/text";

/** Grows a block so its text fits (never shrinks it). */
export function fitBlockHeight(block: BlockElement): BlockElement {
	const need = layoutBlockText(block).requiredHeight;
	if (need <= block.height) return block;
	return { ...block, height: Math.ceil(need / 10) * 10 };
}

/** What buildDiagram needs to know about how things are drawn: how tall text is, and where links run. */
export const DRAWN: Pick<BuildOptions, "fit" | "route"> = { fit: fitBlockHeight, route: routeAround };
