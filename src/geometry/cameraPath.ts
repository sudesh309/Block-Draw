/** What a camera looks at: a center in drawing units, and how many drawing units fit across the view. */
export interface CameraView {
	cx: number;
	cy: number;
	width: number;
}

export interface CameraPath {
	/** Perceived length: grows with both the distance travelled and the change of zoom. */
	length: number;
	/** The view at `t` in 0..1; the ends are exact. */
	at(t: number): CameraView;
}

/** How far a move pulls back on its way: 0 would never zoom out, larger values zoom out more. */
const CURVATURE = 1.2;

/**
 * The smooth zoom-and-pan path of van Wijk and Nuij ("Smooth and efficient zooming and panning",
 * 2003). The center travels in a straight line, and a long move pulls back just enough to keep the
 * start and the destination in relation, so a viewer sees where the next part of a drawing sits.
 */
export function cameraPath(from: CameraView, to: CameraView): CameraPath {
	const dx = to.cx - from.cx;
	const dy = to.cy - from.cy;
	const dist = Math.hypot(dx, dy);
	const zoomLog = Math.log(to.width / from.width);
	const rho = CURVATURE;
	const exact = (t: number, mid: (t: number) => CameraView): CameraView => (t <= 0 ? { ...from } : t >= 1 ? { ...to } : mid(t));

	// Practically no pan: only the zoom changes, at a constant ratio.
	if (dist < Math.min(from.width, to.width) * 1e-3) {
		return {
			length: Math.abs(zoomLog) / rho,
			at: (t) => exact(t, () => ({ cx: from.cx + dx * t, cy: from.cy + dy * t, width: from.width * Math.exp(zoomLog * t) })),
		};
	}

	const [w0, w1, r2, r4] = [from.width, to.width, rho ** 2, rho ** 4];
	const b0 = (w1 * w1 - w0 * w0 + r4 * dist * dist) / (2 * w0 * r2 * dist);
	const b1 = (w1 * w1 - w0 * w0 - r4 * dist * dist) / (2 * w1 * r2 * dist);
	const start = -Math.asinh(b0);
	const length = (-Math.asinh(b1) - start) / rho;
	return {
		length,
		at: (t) =>
			exact(t, () => {
				const s = rho * length * t + start;
				const along = (w0 / (r2 * dist)) * (Math.cosh(start) * Math.tanh(s) - Math.sinh(start));
				return { cx: from.cx + dx * along, cy: from.cy + dy * along, width: (w0 * Math.cosh(start)) / Math.cosh(s) };
			}),
	};
}

/** Slow start, slow stop, symmetric. */
export function easeInOut(t: number): number {
	return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}
