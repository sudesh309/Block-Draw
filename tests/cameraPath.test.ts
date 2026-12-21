import { describe, expect, it } from "vitest";
import { cameraPath, easeInOut, type CameraView } from "../src/geometry/cameraPath";

const view = (cx: number, cy: number, width: number): CameraView => ({ cx, cy, width });
const steps = Array.from({ length: 101 }, (_, i) => i / 100);

describe("camera path", () => {
	it("starts and ends exactly on the given views", () => {
		const [a, b] = [view(10, 20, 900), view(1500, 700, 400)];
		const p = cameraPath(a, b);
		expect(p.at(0)).toEqual(a);
		expect(p.at(1)).toEqual(b);
		expect(p.at(0.0001).cx).toBeCloseTo(a.cx, 0);
		expect(p.at(0.9999).width).toBeCloseTo(b.width, 0);
	});

	it("moves the center straight at the target and never past it", () => {
		for (const [a, b] of [
			[view(0, 0, 900), view(1000, 620, 900)],
			[view(0, 0, 2200), view(1000, -620, 500)],
			[view(0, 0, 300), view(40, 10, 2600)],
		]) {
			const p = cameraPath(a, b);
			let last = 0;
			for (const t of steps) {
				const v = p.at(t);
				const along = v.cx / b.cx;
				expect(v.cy).toBeCloseTo(b.cy * along, 6);
				expect(along).toBeGreaterThanOrEqual(last - 1e-9);
				expect(along).toBeLessThanOrEqual(1 + 1e-9);
				last = along;
			}
		}
	});

	it("pulls back on the way to a far target, not to a near one, and takes longer", () => {
		const far = cameraPath(view(0, 0, 900), view(2000, 0, 900));
		const near = cameraPath(view(0, 0, 900), view(60, 0, 900));
		expect(far.at(0.5).width).toBeGreaterThan(1300);
		expect(near.at(0.5).width).toBeLessThan(905);
		expect(far.length).toBeGreaterThan(near.length * 5);
	});

	it("handles a pure zoom and no move at all", () => {
		const zoom = cameraPath(view(5, 5, 400), view(5, 5, 1600));
		expect(zoom.at(0.5)).toEqual({ cx: 5, cy: 5, width: expect.closeTo(800, 6) });
		const still = cameraPath(view(5, 5, 400), view(5, 5, 400));
		expect(still.length).toBe(0);
		expect(still.at(0.5)).toEqual(view(5, 5, 400));
	});

	it("eases symmetrically", () => {
		expect([easeInOut(0), easeInOut(0.5), easeInOut(1)]).toEqual([0, 0.5, 1]);
		expect(easeInOut(0.2) + easeInOut(0.8)).toBeCloseTo(1, 9);
	});
});
