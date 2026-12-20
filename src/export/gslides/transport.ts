import { SheetsError, type HttpClient } from "../gsheets/transport";

/** One Slides API request (see slides.ts for the kinds this exporter sends). */
export type SlidesRequest = Record<string, unknown>;

export interface SlideInfo {
	objectId: string;
	/** Shape that holds the slide's speaker notes (created on first insert). */
	notesId: string | null;
}

export interface PresentationInfo {
	presentationId: string;
	url: string;
	/** Page size in EMU. */
	pageWidth: number;
	pageHeight: number;
	slides: SlideInfo[];
}

/** The three Slides API operations the exporter needs. */
export interface SlidesTransport {
	readonly name: string;
	create(title: string): Promise<PresentationInfo>;
	get(presentationId: string): Promise<PresentationInfo>;
	batchUpdate(presentationId: string, requests: SlidesRequest[]): Promise<void>;
}

/** Fields read back from a presentation: page size, and each slide with its notes shape. */
export const PRESENTATION_FIELDS = "presentationId,pageSize,slides(objectId,slideProperties/notesPage/notesProperties/speakerNotesObjectId)";

interface RawDimension {
	magnitude?: number;
	unit?: string;
}

interface RawPresentation {
	presentationId?: string;
	pageSize?: { width?: RawDimension; height?: RawDimension };
	slides?: { objectId?: string; slideProperties?: { notesPage?: { notesProperties?: { speakerNotesObjectId?: string } } } }[];
}

const EMU_PER_PT = 12700;
/** Google's default 16:9 page, used when a reply has no page size. */
const DEFAULT_WIDTH = 9144000;
const DEFAULT_HEIGHT = 5143500;

function emu(d: RawDimension | undefined, fallback: number): number {
	if (!d || typeof d.magnitude !== "number" || !(d.magnitude > 0)) return fallback;
	return d.unit === "PT" ? d.magnitude * EMU_PER_PT : d.magnitude;
}

export function toPresentationInfo(raw: RawPresentation): PresentationInfo {
	if (!raw || typeof raw.presentationId !== "string") throw new SheetsError("Unexpected response from Google Slides.");
	return {
		presentationId: raw.presentationId,
		// Built from the id, so only a Google Slides address is ever opened after the export.
		url: `https://docs.google.com/presentation/d/${encodeURIComponent(raw.presentationId)}/edit`,
		pageWidth: emu(raw.pageSize?.width, DEFAULT_WIDTH),
		pageHeight: emu(raw.pageSize?.height, DEFAULT_HEIGHT),
		slides: (raw.slides ?? [])
			.filter((s) => typeof s.objectId === "string")
			.map((s) => ({ objectId: s.objectId as string, notesId: s.slideProperties?.notesPage?.notesProperties?.speakerNotesObjectId ?? null })),
	};
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/* ------------------------------------------------------- Apps Script bridge */

/**
 * Slides through the Block Draw Apps Script web app (apps-script/Code.gs, bridge version 2 or
 * later, with the "Google Slides API" advanced service). Reuses the Sheets transport's checks
 * and error messages by sending its calls through an AppsScriptTransport-compatible caller.
 */
export class AppsScriptSlidesTransport implements SlidesTransport {
	readonly name = "Apps Script";

	constructor(private readonly call: <T>(action: string, payload: Record<string, unknown>) => Promise<T>) {}

	private async send<T>(action: string, payload: Record<string, unknown>): Promise<T> {
		try {
			return await this.call<T>(action, payload);
		} catch (e) {
			if (e instanceof SheetsError && /Unknown action/i.test(e.message)) {
				throw new SheetsError(
					"Your Apps Script bridge is older than Google Slides export. In Settings → Block Draw → Google Sheets, copy the code again, " +
						"paste it over Code.gs, add the “Google Slides API” service (Services → +), and deploy a new version.",
					e.status,
				);
			}
			throw e;
		}
	}

	async create(title: string): Promise<PresentationInfo> {
		return toPresentationInfo(await this.send<RawPresentation>("slides.create", { title }));
	}

	async get(presentationId: string): Promise<PresentationInfo> {
		return toPresentationInfo(await this.send<RawPresentation>("slides.get", { presentationId, fields: PRESENTATION_FIELDS }));
	}

	async batchUpdate(presentationId: string, requests: SlidesRequest[]): Promise<void> {
		await this.send("slides.batchUpdate", { presentationId, requests });
	}
}

/* ------------------------------------------------------ Slides REST + OAuth */

const API = "https://slides.googleapis.com/v1/presentations";

/** Calls the Slides REST API directly with an OAuth access token (scope drive.file is enough). */
export class RestSlidesTransport implements SlidesTransport {
	readonly name = "Google account";

	constructor(
		private readonly accessToken: () => Promise<string>,
		private readonly http: HttpClient,
	) {}

	private async send(method: "GET" | "POST", url: string, body?: unknown): Promise<unknown> {
		const token = await this.accessToken();
		const res = await this.http({
			url,
			method,
			headers: { Authorization: `Bearer ${token}` },
			contentType: body === undefined ? undefined : "application/json",
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		const data = parseJson(res.text) as { error?: { message?: string } } | undefined;
		if (res.status >= 400) {
			const message = data?.error?.message || `Google Slides request failed (HTTP ${res.status}).`;
			throw new SheetsError(message, res.status, res.status === 404);
		}
		return data;
	}

	async create(title: string): Promise<PresentationInfo> {
		return toPresentationInfo((await this.send("POST", API, { title })) as RawPresentation);
	}

	async get(presentationId: string): Promise<PresentationInfo> {
		return toPresentationInfo((await this.send("GET", `${API}/${encodeURIComponent(presentationId)}?fields=${encodeURIComponent(PRESENTATION_FIELDS)}`)) as RawPresentation);
	}

	async batchUpdate(presentationId: string, requests: SlidesRequest[]): Promise<void> {
		await this.send("POST", `${API}/${encodeURIComponent(presentationId)}:batchUpdate`, { requests });
	}
}
