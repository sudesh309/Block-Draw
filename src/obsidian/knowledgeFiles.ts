import { debounce, normalizePath, Notice, requireApiVersion, TFile, TFolder, type App, type Plugin } from "obsidian";
import { parseDrawing } from "../model/file";
import { buildKnowledge, knowledgeJsonl, knowledgeNote, NOTE_MARK, type KnowledgeSource } from "../model/knowledge";
import { FILE_EXTENSION, type DrawElement, type DrawingFile } from "../model/types";

const JSONL = "knowledge.jsonl";
const isDrawing = (file: unknown): file is TFile => file instanceof TFile && file.extension === FILE_EXTENSION;

interface Host {
	folder(): string;
	/** Whether the knowledge follows every change of a drawing. */
	auto(): boolean;
	/** The drawing as it is in an open view, with edits that are not saved yet. */
	open(file: TFile): DrawingFile | null;
}

/** The knowledge folder: a note for each drawing, and all of them in one file for vector databases. */
export class KnowledgeFiles {
	private readonly read = new Map<string, { mtime: number; size: number; elements: readonly DrawElement[] }>();
	private running: Promise<void> = Promise.resolve();
	private readonly later = debounce(() => void this.update(false), 4000, true);

	constructor(
		private readonly app: App,
		private readonly host: Host,
	) {}

	/** Follows changes to drawings while the setting is on. Call it once the vault is loaded. */
	watch(plugin: Plugin): void {
		const changed = (file: unknown) => {
			if (this.host.auto() && isDrawing(file)) this.later();
		};
		const { vault } = this.app;
		plugin.registerEvent(vault.on("modify", changed));
		plugin.registerEvent(vault.on("create", changed));
		plugin.registerEvent(vault.on("delete", changed));
		plugin.registerEvent(vault.on("rename", changed));
		plugin.register(() => this.later.cancel());
		if (this.host.auto()) this.later();
	}

	/** Brings the folder in line with the drawings, one run at a time. Files that are right already are not touched. */
	update(tell: boolean): Promise<void> {
		this.running = this.running
			.then(() => this.run(tell))
			.catch((e: unknown) => {
				console.error("Block Draw: AI knowledge not updated", e);
				new Notice(`The AI knowledge could not be updated: ${(e as Error).message}`, 12000);
			});
		return this.running;
	}

	private async run(tell: boolean): Promise<void> {
		const { vault } = this.app;
		const folder = normalizePath(this.host.folder());
		const unread = new Set<string>();
		const sources: KnowledgeSource[] = [];
		const files = vault.getFiles().filter(isDrawing).sort((a, b) => (a.path < b.path ? -1 : 1));
		for (const file of files) {
			try {
				sources.push({ path: file.path, name: file.basename, elements: await this.elementsOf(file) });
			} catch {
				unread.add(file.path);
			}
		}
		for (const path of this.read.keys()) if (!files.some((f) => f.path === path)) this.read.delete(path);
		const passages = buildKnowledge(sources);
		const notes = new Map<string, string>();
		const noteOf = (path: string) => normalizePath(`${folder}/${path.slice(0, -FILE_EXTENSION.length - 1)} knowledge.md`);
		for (const s of sources) {
			const text = knowledgeNote(passages.filter((p) => p.path === s.path));
			if (text) notes.set(noteOf(s.path), text);
		}

		const kept: string[] = [];
		for (const [path, text] of notes) if (!(await this.write(path, text, (old) => old.replace(/\r\n/g, "\n").startsWith(NOTE_MARK)))) kept.push(path);
		const all = normalizePath(`${folder}/${JSONL}`);
		if (!(await this.write(all, knowledgeJsonl(passages, vault.getName()), (old) => !old.trim() || old.startsWith('{"id":')))) kept.push(all);

		// notes of drawings that are gone; one that cannot be read right now keeps its note
		const waiting = new Set([...unread].map(noteOf));
		for (const f of vault.getMarkdownFiles()) {
			if (!f.path.startsWith(`${folder}/`) || notes.has(f.path) || waiting.has(f.path)) continue;
			if ((await vault.cachedRead(f)).replace(/\r\n/g, "\n").startsWith(NOTE_MARK)) await this.remove(f);
		}

		if (kept.length) new Notice(`Not replaced, because Block Draw did not make it: ${kept.join(", ")}. Rename it, or choose another folder for the AI knowledge.`, 12000);
		if (tell) {
			const n = notes.size;
			new Notice(`AI knowledge from ${n} ${n === 1 ? "drawing" : "drawings"} is in “${folder}”.${unread.size ? ` Not readable: ${[...unread].join(", ")}.` : ""}`, 8000);
		}
	}

	private async elementsOf(file: TFile): Promise<readonly DrawElement[]> {
		const shown = this.host.open(file);
		if (shown) return shown.elements;
		const { mtime, size } = file.stat;
		const known = this.read.get(file.path);
		if (known && known.mtime === mtime && known.size === size) return known.elements;
		const { elements } = parseDrawing(await this.app.vault.cachedRead(file));
		this.read.set(file.path, { mtime, size, elements });
		return elements;
	}

	/** To the trash the user chose; Obsidian before 1.6.6 cannot tell which, so there to the vault's own. */
	private async remove(file: TFile): Promise<void> {
		if (requireApiVersion("1.6.6")) await this.app.fileManager.trashFile(file);
		else await this.app.vault.adapter.trashLocal(file.path);
	}

	/** Writes a file unless it holds the text already. Returns false when a file that is not `ours` is in the way. */
	private async write(path: string, text: string, ours: (old: string) => boolean): Promise<boolean> {
		const { vault } = this.app;
		const existing = vault.getAbstractFileByPath(path);
		if (existing instanceof TFile) {
			const old = await vault.read(existing);
			if (old === text) return true;
			if (!ours(old)) return false;
			await vault.modify(existing, text);
			return true;
		}
		const parent = path.slice(0, path.lastIndexOf("/"));
		if (!(vault.getAbstractFileByPath(parent) instanceof TFolder)) await vault.createFolder(parent);
		await vault.create(path, text);
		return true;
	}
}
