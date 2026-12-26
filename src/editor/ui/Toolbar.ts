import type { BlockShape } from "../../model/types";
import { shortcut } from "../commands";
import { el } from "../dom";
import type { Editor } from "../Editor";
import type { Tool } from "../types";
import { iconButton } from "./controls";
import { ExplainPanel } from "./ExplainPanel";
import { FindPanel } from "./FindPanel";
import { GraphPanel } from "./GraphPanel";
import { OntologyPanel } from "./OntologyPanel";
import { TextPanel } from "./TextPanel";

interface ToolSpec {
	tool: Tool;
	shape?: BlockShape;
	icon: string;
	label: string;
}

const TOOLS: ToolSpec[] = [
	{ tool: "select", icon: "select", label: `Select — ${shortcut("tool-select")}` },
	{ tool: "pan", icon: "pan", label: `Pan — ${shortcut("tool-pan")} or hold Space` },
	{ tool: "block", shape: "rounded", icon: "block", label: `Block — ${shortcut("tool-block")}` },
	{ tool: "block", shape: "ellipse", icon: "ellipse", label: `Ellipse block — ${shortcut("tool-ellipse")}` },
	{ tool: "block", shape: "diamond", icon: "diamond", label: `Decision block — ${shortcut("tool-decision")}` },
	{ tool: "connector", icon: "connector", label: `Connector — ${shortcut("tool-connector")}` },
	{ tool: "frame", icon: "frame", label: `Frame — ${shortcut("tool-frame")}` },
	{ tool: "erase", icon: "eraser", label: `Eraser — ${shortcut("tool-erase")}` },
];

/** The hint a tool shows at the bottom of the canvas. */
export const TOOL_HINTS: Partial<Record<Tool, string>> = {
	block: "Click or drag to add a block",
	frame: "Drag to draw a frame — blocks inside it become part of it",
	connector: "Drag from one block to another to connect them",
	pan: "Drag to move around",
	erase: "Drag over blocks and links to erase them — frames stay",
};

export class Toolbar {
	readonly el: HTMLDivElement;
	private toolButtons: [ToolSpec, HTMLButtonElement][] = [];
	private undoBtn: HTMLButtonElement;
	private redoBtn: HTMLButtonElement;
	private framesBtn: HTMLButtonElement;
	/** Tablet mode: shows or hides the properties panel, which otherwise opens with every selection. */
	private propsBtn: HTMLButtonElement;
	private propsOff = false;
	readonly find: FindPanel;
	private findBtn: HTMLButtonElement;
	readonly graph: GraphPanel;
	readonly explain: ExplainPanel;
	private explainBtn: HTMLButtonElement;
	readonly text: TextPanel;
	private textBtn: HTMLButtonElement;
	readonly ontology: OntologyPanel;
	private ontologyBtn: HTMLButtonElement;
	private graphBtn: HTMLButtonElement;

	constructor(private readonly ed: Editor) {
		this.el = el("div", "bd-toolbar bd-panel", ed.root);
		const tools = el("div", "bd-toolbar-group", this.el);
		for (const spec of TOOLS) {
			if (ed.options.readOnly && spec.tool !== "select" && spec.tool !== "pan") continue;
			const btn = iconButton(tools, spec.icon, spec.label, () => ed.setTool(spec.tool, spec.shape), "bd-tool");
			btn.dataset.tool = spec.tool + (spec.shape ? `:${spec.shape}` : "");
			this.toolButtons.push([spec, btn]);
		}
		el("div", "bd-toolbar-sep", this.el);
		const actions = el("div", "bd-toolbar-group", this.el);
		this.undoBtn = iconButton(actions, "undo", `Undo — ${shortcut("undo")}`, () => ed.undo());
		this.redoBtn = iconButton(actions, "redo", `Redo — ${shortcut("redo")}`, () => ed.redo());
		el("div", "bd-toolbar-sep", this.el);
		const view = el("div", "bd-toolbar-group", this.el);
		this.find = new FindPanel(ed);
		this.findBtn = iconButton(view, "search", `Find — ${shortcut("find")}`, () => this.find.toggle());
		this.framesBtn = iconButton(view, "frames", "Frames", () => ed.framesPanel.toggle());
		this.explain = new ExplainPanel(ed);
		this.explainBtn = iconButton(view, "explain", `Explain the drawing step by step — ${shortcut("explain")}`, () => this.explain.toggle());
		this.text = new TextPanel(ed);
		this.textBtn = iconButton(view, "text-diagram", `The drawing as text — ${shortcut("text")}`, () => this.text.toggle());
		this.graph = new GraphPanel(ed);
		this.ontology = new OntologyPanel(ed);
		this.ontologyBtn = iconButton(view, "ontology", `Ontology: object types, link types, data quality — ${shortcut("ontology")}`, () => this.ontology.toggle());
		this.graphBtn = iconButton(view, "graph", `Graph: auto-layout and analysis — ${shortcut("graph")}`, () => this.graph.toggle());
		this.propsBtn = iconButton(view, "sliders", "Properties panel", () => {
			this.propsOff = !this.propsOff;
			ed.requestRender();
		});
		iconButton(view, "present", `Present — ${shortcut("present")}`, () => ed.presenter.start(), "bd-present-btn");
		if (ed.host.exportMenu) {
			iconButton(view, "export", "Export", (e) => {
				const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
				ed.host.showMenu(ed.host.exportMenu?.() ?? [], { x: r.left, y: r.bottom + 4 });
			}, "bd-export-btn");
		}
		iconButton(view, "help", `Keyboard shortcuts — ${shortcut("help")}`, () => ed.help.toggle());
		if (ed.options.readOnly) {
			this.undoBtn.hidden = true;
			this.redoBtn.hidden = true;
		}
	}

	update(): void {
		const ed = this.ed;
		for (const [spec, btn] of this.toolButtons) {
			let active = ed.tool === spec.tool;
			if (active && spec.tool === "block") {
				const shape = ed.toolShape;
				active = spec.shape === "rounded" ? shape !== "ellipse" && shape !== "diamond" : shape === spec.shape;
			}
			btn.classList.toggle("is-active", active);
		}
		this.undoBtn.disabled = !ed.history.canUndo;
		this.redoBtn.disabled = !ed.history.canRedo;
		this.framesBtn.classList.toggle("is-active", ed.framesPanel.isOpen());
		this.findBtn.classList.toggle("is-active", this.find.isOpen());
		this.graphBtn.classList.toggle("is-active", this.graph.isOpen());
		this.ontologyBtn.classList.toggle("is-active", this.ontology.isOpen());
		this.ontology.update();
		this.textBtn.classList.toggle("is-active", this.text.isOpen());
		this.text.update();
		this.explainBtn.classList.toggle("is-active", this.explain.isOpen());
		this.explain.update();
		this.propsBtn.hidden = !ed.options.tablet || ed.options.readOnly;
		this.propsBtn.classList.toggle("is-active", !this.propsOff);
	}

	/** Tablet mode: the properties panel was hidden with the toolbar button. */
	propsHidden(): boolean {
		return this.ed.options.tablet && this.propsOff;
	}
}
