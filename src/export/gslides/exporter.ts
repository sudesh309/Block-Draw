import { SheetsError } from "../gsheets/transport";
import { buildSlide, IdMaker, type SlideSpec } from "./slides";
import type { PresentationInfo, SlidesRequest, SlidesTransport } from "./transport";

export interface GoogleSlidesTarget {
	presentationId: string;
	/** Slides created by previous exports; only these are replaced on re-export. */
	slideIds?: string[];
}

export interface GoogleSlidesResult {
	presentationId: string;
	url: string;
	created: boolean;
	slideIds: string[];
}

/** Requests per batchUpdate call: keeps each call well under the API's payload limits. */
export const SLIDES_BATCH = 400;

export function chunk<T>(items: T[], size = SLIDES_BATCH): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}

/** A short random token so object ids never clash with an earlier export's. */
export function exportToken(): string {
	const bytes = new Uint8Array(6);
	crypto.getRandomValues(bytes);
	return "bd" + Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

/**
 * Writes slides to Google Slides: a new presentation, or the one exported before. On re-export
 * the slides this plugin made last time are replaced in place; slides people added are kept.
 */
export async function exportToGoogleSlides(
	slides: SlideSpec[],
	transport: SlidesTransport,
	opts: { title: string; target?: GoogleSlidesTarget | null; token?: string; onProgress?: (message: string) => void },
): Promise<GoogleSlidesResult> {
	if (!slides.length) throw new SheetsError("Nothing to export: the drawing has no blocks.");
	const progress = opts.onProgress ?? (() => undefined);
	let info: PresentationInfo | null = null;
	let created = false;
	if (opts.target?.presentationId) {
		progress("Opening the existing presentation…");
		try {
			info = await transport.get(opts.target.presentationId);
		} catch (e) {
			if (!(e instanceof SheetsError && e.notFound)) throw e;
			info = null;
		}
	}
	if (!info) {
		progress("Creating a new presentation…");
		info = await transport.create(opts.title);
		created = true;
	}

	// A new presentation starts with Google's own title slide: ours replace it.
	const managed = new Set(created ? info.slides.map((s) => s.objectId) : (opts.target?.slideIds ?? []));
	const old = info.slides.filter((s) => managed.has(s.objectId));
	const firstOld = info.slides.findIndex((s) => managed.has(s.objectId));
	const at = firstOld >= 0 ? firstOld : info.slides.length;

	const ids = new IdMaker(opts.token ?? exportToken());
	const slideIds = slides.map(() => ids.next("slide"));
	// New slides go where the old ones were, then the old ones go; a deck is never left empty.
	const structure: SlidesRequest[] = [
		...slideIds.map((objectId, i) => ({ createSlide: { objectId, insertionIndex: at + i } })),
		...old.map((s) => ({ deleteObject: { objectId: s.objectId } })),
	];
	progress("Adding slides…");
	await transport.batchUpdate(info.presentationId, structure);

	const page = { width: info.pageWidth, height: info.pageHeight };
	const content = slides.flatMap((spec, i) => buildSlide(spec, slideIds[i], page, ids));
	const batches = chunk(content);
	for (let i = 0; i < batches.length; i++) {
		progress(batches.length > 1 ? `Drawing slides (${i + 1}/${batches.length})…` : "Drawing slides…");
		await transport.batchUpdate(info.presentationId, batches[i]);
	}

	// Speaker notes: the frame descriptions. The notes shape ids are only known after the slides exist.
	if (slides.some((s) => s.notes.trim())) {
		progress("Adding speaker notes…");
		const after = await transport.get(info.presentationId);
		const notesOf = new Map(after.slides.map((s) => [s.objectId, s.notesId]));
		const notes: SlidesRequest[] = [];
		slides.forEach((spec, i) => {
			const notesId = notesOf.get(slideIds[i]);
			const text = spec.notes.trim();
			if (notesId && text) notes.push({ insertText: { objectId: notesId, text, insertionIndex: 0 } });
		});
		for (const batch of chunk(notes)) await transport.batchUpdate(info.presentationId, batch);
	}

	return { presentationId: info.presentationId, url: `${info.url}#slide=id.${slideIds[0]}`, created, slideIds };
}
