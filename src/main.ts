import { normalizePath, Notice, Plugin, TFile, TFolder, type Editor as MarkdownEditor } from "obsidian";
import { createEmptyDrawing, parseDrawing, serializeDrawing } from "./model/file";
import { fileStamp } from "./model/ids";
import { DRAWING_THEMES } from "./model/themes";
import { FILE_EXTENSION, type DrawingFile } from "./model/types";
import { BlockDrawView, VIEW_ICON, VIEW_TYPE } from "./obsidian/BlockDrawView";
import { registerEmbeds } from "./obsidian/embed";
import { EXPORTERS, exporterRows, type ExportJob, type ExportKind } from "./obsidian/exporters";
import type { ExportContext } from "./obsidian/exports";
import { GoogleAuth } from "./obsidian/googleAuth";
import { KnowledgeFiles } from "./obsidian/knowledgeFiles";
import type { BlockDrawHost } from "./obsidian/plugin";
import { BlockDrawSettingTab } from "./obsidian/SettingTab";
import { getPath, loadSettings, settingsToSave, type Capability, type SecretStore, type StoredSettings } from "./kernel/settings";
import { setAllowedHosts } from "./obsidian/net";
import { deviceSecrets, vaultTag } from "./obsidian/secrets";
import { SETTINGS, type BlockDrawSettings } from "./obsidian/settings";
import { WebFontLoader } from "./obsidian/webFonts";

export default class BlockDrawPlugin extends Plugin implements BlockDrawHost {
	settings!: BlockDrawSettings;
	/** What data.json holds besides the settings, and which secrets could not leave it. */
	private stored: StoredSettings = { unknown: {}, inVault: new Set() };
	private secrets!: SecretStore;
	auth!: GoogleAuth;
	webFonts!: WebFontLoader;
	knowledge!: KnowledgeFiles;
	/** Value of the "Load web fonts" setting that was last applied. */
	private webFontsOn = false;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.auth = new GoogleAuth(this.app, () => ({
			clientId: this.settings.sheets.oauthClientId,
			clientSecret: this.settings.sheets.oauthClientSecret,
		}));

		this.knowledge = new KnowledgeFiles(this.app, {
			folder: () => this.settings.knowledgeFolder,
			auto: () => this.settings.knowledgeAuto,
			open: (file) => this.viewFor(file)?.shownDrawing(file) ?? null,
		});
		this.app.workspace.onLayoutReady(() => this.knowledge.watch(this));

		this.registerView(VIEW_TYPE, (leaf) => new BlockDrawView(leaf, this));
		this.registerExtensions([FILE_EXTENSION], VIEW_TYPE);
		registerEmbeds(this);

		this.addRibbonIcon(VIEW_ICON, "Create new block drawing", () => void this.createDrawing());
		this.registerCommands();
		this.registerMenus();
		this.addSettingTab(new BlockDrawSettingTab(this.app, this));

		// Google Fonts are only requested while the setting is on; turning it off (or unloading the plugin) removes them.
		this.webFonts = new WebFontLoader(this.app, () => this.relayoutViews());
		this.app.workspace.onLayoutReady(() => void this.syncWebFonts(false));
		this.registerEvent(this.app.workspace.on("window-open", (_win, win) => void this.webFonts.windowOpened(win.document)));
		this.register(() => this.webFonts.dispose());

		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf?.view instanceof BlockDrawView) leaf.view.editor?.focus();
			}),
		);
	}

	async loadSettings(): Promise<void> {
		this.secrets = deviceSecrets(this.app, `block-draw-${vaultTag(this.app)}-`);
		const loaded = loadSettings<BlockDrawSettings>(SETTINGS, await this.loadData(), this.secrets);
		this.settings = loaded.values;
		this.stored = loaded;
		this.syncAllowedHosts();
		if (loaded.migrated.length) {
			// Secrets written by 0.4.x were in data.json, which syncs with the vault: take them out now.
			await this.saveData(settingsToSave(SETTINGS, this.settings, this.stored, this.secrets));
			new Notice("Your Google Sheets secrets were moved out of the vault into this device's secret storage. Enter them once on your other devices.", 12000);
		}
	}

	async saveSettings(): Promise<void> {
		await this.saveData(settingsToSave(SETTINGS, this.settings, this.stored, this.secrets));
		this.syncAllowedHosts();
		if (this.settings.webFonts !== this.webFontsOn) void this.syncWebFonts(true);
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof BlockDrawView) leaf.view.applySettings();
		}
	}

	/**
	 * The network allow-list is what the tables declare: the hosts of every export (they only run
	 * when someone exports), and the hosts of a setting only while that setting is on.
	 */
	private syncAllowedHosts(): void {
		const needs: Capability[] = exporterRows().flatMap(([, ex]) => ex.needs ?? []);
		for (const def of SETTINGS) if (def.needs && getPath(this.settings, def.key) === true) needs.push(...def.needs);
		setAllowedHosts(needs);
	}

	isSecretInVault(key: string): boolean {
		return this.stored.inVault.has(key);
	}

	/** Applies the "Load web fonts" setting; `notify` tells the user when the fonts cannot be downloaded. */
	private async syncWebFonts(notify: boolean): Promise<void> {
		this.webFontsOn = this.settings.webFonts;
		try {
			await this.webFonts.setEnabled(this.webFontsOn);
			this.relayoutViews();
		} catch (e) {
			console.error("Block Draw: web fonts not loaded", e);
			if (notify) new Notice("Could not download the web fonts. Check your connection, then turn the setting off and on again.");
		}
	}

	/** Measures and wraps the text of every open drawing again (the fonts it is set in changed). */
	private relayoutViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof BlockDrawView) leaf.view.editor?.relayout();
		}
	}

	exportContext(): ExportContext {
		return { app: this.app, settings: this.settings, auth: this.auth };
	}

	/* ------------------------------------------------------------ files */

	private newDrawingFolder(explicit?: string): string {
		if (explicit !== undefined) return explicit;
		// In the file explorer, the folder (or the folder of the file) that is selected there.
		const selected = this.explorerSelection();
		if (selected) return selected;
		if (this.settings.newFileFolder) return normalizePath(this.settings.newFileFolder);
		const active = this.app.workspace.getActiveFile();
		return this.app.fileManager.getNewFileParent(active?.path ?? "").path;
	}

	/** Folder of the item that has the focus in the file explorer, when that is where the command was run from. */
	private explorerSelection(): string | null {
		const explorer = activeDocument.querySelector<HTMLElement>('.workspace-leaf.mod-active .workspace-leaf-content[data-type="file-explorer"]');
		const item = explorer?.querySelector<HTMLElement>(".nav-folder-title.has-focus, .nav-file-title.has-focus");
		const path = item?.dataset.path;
		if (path === undefined) return null;
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFolder) return file.path;
		return file?.parent?.path ?? null;
	}

	async createDrawing(folderPath?: string, opts: { open?: boolean } = {}): Promise<TFile> {
		const folder = this.newDrawingFolder(folderPath);
		if (folder && folder !== "/" && !(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder)) {
			await this.app.vault.createFolder(folder);
		}
		const base = `${this.settings.newFilePrefix || "Drawing"} ${fileStamp(new Date())}`;
		const dir = folder && folder !== "/" ? `${folder}/` : "";
		let path = normalizePath(`${dir}${base}.${FILE_EXTENSION}`);
		for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${dir}${base} ${i}.${FILE_EXTENSION}`);
		const file = await this.app.vault.create(path, serializeDrawing(createEmptyDrawing()));
		if (opts.open !== false) await this.app.workspace.getLeaf("tab").openFile(file, { active: true });
		return file;
	}

	activeDrawingView(): BlockDrawView | null {
		return this.app.workspace.getActiveViewOfType(BlockDrawView);
	}

	/** Open view for a file, if any (exports from the file menu use it to keep unsaved edits). */
	private viewFor(file: TFile): BlockDrawView | null {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof BlockDrawView && leaf.view.file?.path === file.path) return leaf.view;
		}
		return null;
	}

	/* ---------------------------------------------------------- exports */

	async runExport(view: BlockDrawView, kind: ExportKind, frameId?: string | null): Promise<void> {
		if (!view.file) return;
		await this.exportDrawing({ file: view.file, drawing: view.getDrawing(), frameId: frameId ?? null, view }, kind);
	}

	async exportFile(file: TFile, kind: ExportKind): Promise<void> {
		const view = this.viewFor(file);
		if (view) return this.exportDrawing({ file, drawing: view.getDrawing(), frameId: null, view }, kind);
		let drawing: DrawingFile;
		try {
			drawing = parseDrawing(await this.app.vault.read(file));
		} catch (e) {
			new Notice(`Cannot export “${file.basename}”: ${(e as Error).message}`);
			return;
		}
		await this.exportDrawing({ file, drawing, frameId: null, view: null }, kind);
	}

	private async exportDrawing(job: ExportJob, kind: ExportKind): Promise<void> {
		try {
			await EXPORTERS[kind].run(this.exportContext(), job);
		} catch (e) {
			console.error("Block Draw export failed", e);
			new Notice(`Export failed: ${(e as Error).message}`, 12000);
		}
	}

	/* --------------------------------------------------------- commands */

	private registerCommands(): void {
		this.addCommand({
			id: "create-drawing",
			name: "Create new drawing",
			callback: () => void this.createDrawing(),
		});
		this.addCommand({
			id: "create-drawing-and-link",
			name: "Create new drawing and link it in the current note",
			editorCallback: async (editor: MarkdownEditor, ctx) => {
				const source = ctx.file;
				const file = await this.createDrawing(undefined, { open: false });
				const link = this.app.fileManager.generateMarkdownLink(file, source?.path ?? "");
				editor.replaceSelection(link);
				await this.app.workspace.getLeaf("tab").openFile(file);
			},
		});
		this.addCommand({
			id: "insert-drawing-preview",
			name: "Insert preview of a drawing",
			editorCallback: (editor: MarkdownEditor, ctx) => {
				const drawings = this.app.vault.getFiles().filter((f) => f.extension === FILE_EXTENSION);
				const recent = drawings.sort((a, b) => b.stat.mtime - a.stat.mtime)[0];
				const linktext = recent ? this.app.metadataCache.fileToLinktext(recent, ctx.file?.path ?? "", false) : "My drawing.blockdraw";
				editor.replaceSelection(`\`\`\`blockdraw\nfile: ${linktext}\n\`\`\`\n`);
			},
		});

		this.addCommand({
			id: "insert-text-diagram",
			name: "Insert a diagram written as text",
			editorCallback: (editor: MarkdownEditor) => editor.replaceSelection("```blockdraw\nShop website -> Order service: checkout\nOrder service -> Orders [PostgreSQL] (database)\n```\n"),
		});

		this.addCommand({
			id: "build-ai-knowledge",
			name: "Build AI knowledge from all drawings",
			callback: () => void this.knowledge.update(true),
		});

		const withView = (id: string, name: string, run: (view: BlockDrawView) => void) =>
			this.addCommand({
				id,
				name,
				checkCallback: (checking) => {
					const view = this.activeDrawingView();
					if (!view) return false;
					if (!checking) run(view);
					return true;
				},
			});
		for (const [kind, ex] of exporterRows()) {
			withView(ex.command.id, ex.command.name, (v) => {
				const frames = ex.frameLabel ? (v.editor?.selectedFrames() ?? []) : [];
				void this.runExport(v, kind, frames.length === 1 ? frames[0].id : null);
			});
		}
		withView("zoom-to-fit", "Zoom to fit", (v) => v.editor?.zoomToFit({ animate: true }));
		withView("next-frame", "Go to next frame", (v) => v.editor?.stepFrame(1));
		withView("previous-frame", "Go to previous frame", (v) => v.editor?.stepFrame(-1));
		withView("add-frame", "Add frame", (v) => v.editor?.addFrameAfterContent());
		withView("toggle-frames-panel", "Toggle frames panel", (v) => v.editor?.framesPanel.toggle());
		withView("present", "Present drawing (one slide per frame)", (v) => v.editor?.presenter.start());
		withView("toggle-3d", "Toggle 3D effect (selection, or the whole drawing)", (v) => v.editor?.toggle3D());
		withView("trace-dependencies", "Trace dependencies of the selected block", (v) => {
			const only = v.editor?.selectedBlocks() ?? [];
			if (only.length === 1) v.editor?.toggleTrace(only[0].id);
			else new Notice("Select one block to trace its dependencies.");
		});
		for (const t of DRAWING_THEMES) {
			withView(`theme-${t.id}`, `Apply theme: ${t.name} (selection, or the whole drawing)`, (v) => v.editor?.applyTheme(t.id));
		}
	}

	private registerMenus(): void {
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (file instanceof TFolder) {
					menu.addItem((item) =>
						item
							.setTitle("New block drawing")
							.setIcon(VIEW_ICON)
							// with New note, New folder and New canvas, not at the bottom of the menu
							.setSection("action-primary")
							.onClick(() => void this.createDrawing(file.path)),
					);
				} else if (file instanceof TFile && file.extension === FILE_EXTENSION) {
					for (const [kind, ex] of exporterRows()) {
						if (!ex.menus.includes("file")) continue;
						menu.addItem((item) =>
							item
								.setTitle(ex.label)
								.setIcon(ex.icon)
								.onClick(() => void this.exportFile(file, kind)),
						);
					}
				}
			}),
		);
	}
}
