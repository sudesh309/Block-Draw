// End-to-end UI tests for the editor, driven with real pointer/keyboard input in Chromium.
// Run: npm run test:ui   (set CHROMIUM_PATH if Chromium is not at /opt/pw-browsers/chromium,
// SHOTS=<dir> to save screenshots, and ONLY=<text> to run just the tests whose name contains it).
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const url = "file://" + join(here, "dist", "index.html");
const SHOTS = process.env.SHOTS || null;
const print = (line) => process.stdout.write(`${line}\n`);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium" });

/** Every request to a web address is refused and recorded: the editor must work entirely offline. */
const external = [];
async function offline(ctx) {
	await ctx.route(/^https?:/, (route) => {
		external.push(route.request().url());
		return route.abort();
	});
	return ctx;
}

const context = await offline(await browser.newContext({ viewport: { width: 1280, height: 800 } }));

let page;
let errors = [];

async function fresh() {
	if (page) await page.close();
	page = await context.newPage();
	errors = [];
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	page.on("pageerror", (e) => errors.push(e.message));
	await page.goto(url);
	await page.waitForFunction(() => !!window.bd);
	await page.waitForTimeout(50);
}

const els = () => page.evaluate(() => window.bd.editor.getElements());
const sel = () => page.evaluate(() => [...window.bd.editor.selection]);
const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
/** Screen position of a world point. */
const toScreen = (p) => page.evaluate((p) => window.bd.editor.worldToScreen(p), p);
async function centerOf(id) {
	const el = await page.evaluate((id) => window.bd.editor.byId.get(id), id);
	return toScreen({ x: el.x + el.width / 2, y: el.y + el.height / 2 });
}
async function sideDot(id, side) {
	return page.evaluate(
		({ id, side }) => {
			const ed = window.bd.editor;
			const b = ed.byId.get(id);
			const off = 16 / ed.vp.zoom;
			const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
			const p =
				side === "right" ? { x: b.x + b.width + off, y: c.y } : side === "left" ? { x: b.x - off, y: c.y } : side === "top" ? { x: c.x, y: b.y - off } : { x: c.x, y: b.y + b.height + off };
			return ed.worldToScreen(p);
		},
		{ id, side },
	);
}
async function drag(from, to, opts = {}) {
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	const steps = opts.steps ?? 8;
	for (let i = 1; i <= steps; i++) {
		await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
	}
	await page.mouse.up();
	await frame();
}
async function addBlock(x, y, title) {
	await page.mouse.dblclick(x, y);
	await frame();
	await page.keyboard.type(title);
	await page.keyboard.press("Enter");
	await frame();
	const list = await els();
	return list[list.length - 1];
}
async function shot(name) {
	if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

/* ------------------------------------------------------------------ tests */

test("shows the empty state and renders without errors", async () => {
	assert.equal(await page.isVisible(".bd-empty-hint"), true);
	assert.equal(await page.locator(".bd-toolbar .bd-btn").count() >= 10, true);
	await shot("00-empty");
});

test("double-click creates a block and typing sets its title", async () => {
	const b = await addBlock(400, 300, "Start");
	assert.equal(b.type, "block");
	assert.equal(b.title, "Start");
	assert.equal(b.x % 20, 0);
	assert.equal(await page.isVisible(".bd-empty-hint"), false);
	assert.equal(await page.evaluate(() => window.bd.changes > 0), true);
});

test("block tool drag creates a block of the dragged size", async () => {
	await page.keyboard.press("b");
	await drag({ x: 400, y: 500 }, { x: 600, y: 600 });
	await page.keyboard.press("Escape");
	const list = await els();
	assert.equal(list.length, 1);
	assert.equal(list[0].width, 200);
	assert.equal(list[0].height, 100);
	assert.equal(await page.evaluate(() => window.bd.editor.tool), "select");
});

test("long titles grow the block height", async () => {
	const b = await addBlock(400, 300, "A very long block title that certainly needs several lines to fit inside");
	assert.ok(b.height > 80, `height ${b.height}`);
});

test("dragging an edge dot onto another block connects them", async () => {
	const a = await addBlock(300, 300, "A");
	const b = await addBlock(700, 300, "B");
	await page.mouse.click(10, 790); // deselect
	await page.mouse.move((await centerOf(a.id)).x, (await centerOf(a.id)).y);
	await frame();
	const dot = await sideDot(a.id, "right");
	await drag(dot, await centerOf(b.id));
	const conns = (await els()).filter((e) => e.type === "connector");
	assert.equal(conns.length, 1);
	assert.equal(conns[0].from.id, a.id);
	assert.equal(conns[0].to.id, b.id);
	await shot("01-connected");
});

test("dropping a connection on empty space creates a connected block", async () => {
	const a = await addBlock(300, 300, "A");
	await page.mouse.click((await centerOf(a.id)).x, (await centerOf(a.id)).y);
	const dot = await sideDot(a.id, "bottom");
	await drag(dot, { x: 300, y: 560 });
	assert.equal(await page.evaluate(() => window.bd.editor.editingId !== null), true);
	await page.keyboard.type("Created");
	await page.keyboard.press("Enter");
	const list = await els();
	const blocks = list.filter((e) => e.type === "block");
	const conns = list.filter((e) => e.type === "connector");
	assert.equal(blocks.length, 2);
	assert.equal(blocks[1].title, "Created");
	assert.equal(conns.length, 1);
	assert.equal(conns[0].to.id, blocks[1].id);
});

test("clicking an edge dot adds a connected block in that direction", async () => {
	const a = await addBlock(300, 300, "A");
	await page.mouse.click((await centerOf(a.id)).x, (await centerOf(a.id)).y);
	await page.mouse.click(...Object.values(await sideDot(a.id, "right")));
	await page.keyboard.press("Escape");
	const blocks = (await els()).filter((e) => e.type === "block");
	assert.equal(blocks.length, 2);
	assert.ok(blocks[1].x > a.x + a.width, "new block is to the right");
	assert.equal(blocks[1].y, a.y);
});

test("moving snaps to the grid and undo/redo restore positions", async () => {
	const a = await addBlock(300, 300, "Move me");
	const c = await centerOf(a.id);
	await drag(c, { x: c.x + 113, y: c.y + 47 });
	const moved = (await els())[0];
	assert.equal(moved.x % 20, 0);
	assert.equal(moved.y % 20, 0);
	assert.notEqual(moved.x, a.x);
	await page.keyboard.press("Control+z");
	await frame();
	assert.equal((await els())[0].x, a.x);
	await page.keyboard.press("Control+Shift+z");
	await frame();
	assert.equal((await els())[0].x, moved.x);
});

test("marquee selects, Delete removes blocks with their connectors, undo restores", async () => {
	const a = await addBlock(300, 300, "A");
	const b = await addBlock(600, 300, "B");
	await page.evaluate(({ a, b }) => window.bd.editor.connect(a, b), { a: a.id, b: b.id });
	await page.mouse.click(10, 790);
	await drag({ x: 150, y: 150 }, { x: 900, y: 450 });
	assert.equal((await sel()).length, 3);
	await page.keyboard.press("Delete");
	assert.equal((await els()).length, 0);
	await page.keyboard.press("Control+z");
	await frame();
	assert.equal((await els()).length, 3);
});

test("frame tool adopts blocks inside; moving the frame carries them", async () => {
	const a = await addBlock(400, 300, "Inside");
	await addBlock(1100, 650, "Outside");
	await page.keyboard.press("f");
	await drag({ x: 300, y: 160 }, { x: 760, y: 520 });
	await page.keyboard.type("Overview");
	await page.keyboard.press("Enter");
	const list = await els();
	const f = list.find((e) => e.type === "frame");
	assert.equal(f.title, "Overview");
	const inside = list.find((e) => e.id === a.id);
	const outside = list.find((e) => e.title === "Outside");
	assert.equal(inside.frameId, f.id);
	assert.equal(outside.frameId, null);
	// drag by the title
	const titlePos = await toScreen({ x: f.x + 20, y: f.y - 12 });
	await drag(titlePos, { x: titlePos.x + 100, y: titlePos.y + 40 });
	const after = await els();
	const f2 = after.find((e) => e.id === f.id);
	const inside2 = after.find((e) => e.id === a.id);
	assert.equal(f2.x - f.x, 100);
	assert.equal(inside2.x - inside.x, 100);
	assert.equal(after.find((e) => e.title === "Outside").x, outside.x);
	await shot("02-frame");
});

test("dragging a block out of / into a frame updates membership", async () => {
	await page.evaluate(() => {
		const ed = window.bd.editor;
		ed.addFrame({ x: 400, y: 100, width: 400, height: 300 });
	});
	const fid = (await els())[0].id;
	const p = await toScreen({ x: 600, y: 250 });
	const b = await addBlock(p.x, p.y, "Member");
	assert.equal(b.frameId, fid);
	const c = await centerOf(b.id);
	const out = await toScreen({ x: 1000, y: 250 });
	await drag(c, out);
	assert.equal((await els()).find((e) => e.id === b.id).frameId, null);
	await drag(out, c);
	assert.equal((await els()).find((e) => e.id === b.id).frameId, fid);
});

test("blocks link to frames; following and going back moves the view", async () => {
	await page.evaluate(() => {
		const ed = window.bd.editor;
		ed.addFrame({ x: 0, y: 0, width: 500, height: 400 });
		ed.addFrame({ x: 1600, y: 900, width: 500, height: 400 });
		const [f1, f2] = ed.frames();
		ed.updateElement(f1.id, { title: "Login" });
		ed.updateElement(f2.id, { title: "Dashboard" });
		ed.insertBlocks([ed.makeBlock({ x: 100, y: 100, width: 160, height: 80 }, { title: "Sign in" })]);
		ed.zoomToBounds({ x: 0, y: 0, width: 500, height: 400 }, { animate: false });
	});
	const [f1, f2] = (await els()).filter((e) => e.type === "frame");
	const block = (await els()).find((e) => e.type === "block");
	assert.equal(block.frameId, f1.id);
	// select the block and pick the frame from the link dropdown
	await page.mouse.click((await centerOf(block.id)).x, (await centerOf(block.id)).y);
	await page.selectOption(".bd-props .bd-select", `frame:${f2.id}`);
	await frame();
	assert.equal((await els()).find((e) => e.id === block.id).link, `frame:${f2.id}`);
	assert.equal(await page.locator(".bd-link-badge").count(), 1);
	await shot("03-linked-block");
	// click the badge
	const badge = await toScreen({ x: block.x + block.width - 12, y: block.y + 12 });
	await page.mouse.click(badge.x, badge.y);
	await page.waitForTimeout(500);
	const center = await page.evaluate(() => {
		const ed = window.bd.editor;
		const s = ed.viewSize();
		return ed.screenToWorld({ x: s.width / 2, y: s.height / 2 });
	});
	assert.ok(Math.abs(center.x - (f2.x + f2.width / 2)) < 30, `x ${center.x}`);
	assert.equal(await page.isVisible(".bd-back-btn.is-visible"), true);
	await shot("04-followed-link");
	await page.click(".bd-back-btn");
	await page.waitForTimeout(500);
	const back = await page.evaluate(() => {
		const ed = window.bd.editor;
		const s = ed.viewSize();
		return ed.screenToWorld({ x: s.width / 2, y: s.height / 2 });
	});
	assert.ok(Math.abs(back.x - 250) < 30, `back x ${back.x}`);
	// Ctrl+click follows too
	const c = await centerOf(block.id);
	await page.keyboard.down("Control");
	await page.mouse.click(c.x, c.y);
	await page.keyboard.up("Control");
	await page.waitForTimeout(500);
	const again = await page.evaluate(() => window.bd.editor.navStack.length);
	assert.equal(again, 1);
});

test("note links go through the host picker and open via the host", async () => {
	const b = await addBlock(400, 300, "Spec");
	await page.evaluate(() => {
		window.bd.nextPick = "[[Specs/Login spec]]";
	});
	await page.selectOption(".bd-props .bd-select", "__pick__");
	await page.waitForTimeout(50);
	assert.equal((await els()).find((e) => e.id === b.id).link, "[[Specs/Login spec]]");
	const c = await centerOf(b.id);
	await page.keyboard.down("Control");
	await page.mouse.click(c.x, c.y);
	await page.keyboard.up("Control");
	const opened = await page.evaluate(() => window.bd.opened);
	assert.deepEqual(opened, [{ link: "[[Specs/Login spec]]", newLeaf: false }]);
	await page.keyboard.press("Control+k");
	await page.waitForTimeout(20);
	assert.equal(await page.evaluate(() => window.bd.pickCalls.length), 2);
});

test("double-clicking a connector edits its label", async () => {
	const a = await addBlock(300, 300, "Q?");
	const b = await addBlock(700, 300, "Yes path");
	await page.evaluate(({ a, b }) => window.bd.editor.connect(a, b), { a: a.id, b: b.id });
	await frame();
	const mid = await toScreen({ x: (a.x + a.width + b.x) / 2, y: a.y + a.height / 2 });
	await page.mouse.dblclick(mid.x, mid.y);
	await page.keyboard.type("yes");
	await page.keyboard.press("Enter");
	const conn = (await els()).find((e) => e.type === "connector");
	assert.equal(conn.label, "yes");
	assert.equal(await page.locator(".bd-connector-label").count(), 1);
});

test("block comments: panel toggle and clicking the canvas badge", async () => {
	const a = await addBlock(400, 300, "Checkout");
	assert.equal(await page.locator(".bd-comment-badge").count(), 0);
	await page.evaluate((id) => window.bd.editor.updateElement(id, { comment: "Ask about discount codes" }), a.id);
	await frame();
	assert.equal(await page.locator(".bd-comment-badge").count(), 1);
	assert.equal(await page.locator(".bd-comment-callout").count(), 0);
	// the eye in the Comment label row drives commentOpen
	await page.click('.bd-props .bd-visibility-btn[title="Show comment on the canvas"]');
	await frame();
	assert.equal((await els()).find((e) => e.id === a.id).commentOpen, true);
	assert.equal(await page.locator(".bd-comment-callout").count(), 1);
	assert.equal(await page.locator(".bd-comment-badge.is-open").count(), 1);
	await shot("05-comment-open");
	// clicking the badge on the canvas toggles it back off
	const b = (await els()).find((e) => e.id === a.id);
	const badge = await toScreen({ x: b.x + b.width - 12, y: b.y + b.height - 12 });
	await page.mouse.click(badge.x, badge.y);
	await frame();
	assert.equal((await els()).find((e) => e.id === a.id).commentOpen, false);
	assert.equal(await page.locator(".bd-comment-callout").count(), 0);
	// the badge is still there (the comment itself was not removed), just collapsed
	assert.equal(await page.locator(".bd-comment-badge").count(), 1);
});

test("connector comments: badge near the label and the context menu", async () => {
	const a = await addBlock(300, 300, "Start");
	const b = await addBlock(700, 300, "Finish");
	const conn = await page.evaluate(({ a, b }) => window.bd.editor.connect(a, b, { select: true }), { a: a.id, b: b.id });
	await page.evaluate((id) => window.bd.editor.updateElement(id, { comment: "Double-check timeout handling" }), conn.id);
	await frame();
	assert.equal(await page.locator(".bd-comment-badge").count(), 1);
	const mid = await toScreen({ x: (a.x + a.width + b.x) / 2, y: a.y + a.height / 2 });
	await page.mouse.click(mid.x, mid.y, { button: "right" });
	const menus = await page.evaluate(() => window.bd.menus);
	const titles = menus[menus.length - 1];
	assert.ok(titles.includes("Show comment"));
	assert.ok(titles.includes("Remove comment"));
	await page.evaluate(() => window.bd.clickMenu("Show comment"));
	await frame();
	assert.equal((await els()).find((e) => e.type === "connector").commentOpen, true);
	assert.equal(await page.locator(".bd-comment-callout").count(), 1);
	// "Remove comment" clears it and the badge disappears entirely
	await page.mouse.click(mid.x, mid.y, { button: "right" });
	await page.evaluate(() => window.bd.clickMenu("Remove comment"));
	await frame();
	const after = (await els()).find((e) => e.type === "connector");
	assert.equal(after.comment, "");
	assert.equal(after.commentOpen, false);
	assert.equal(await page.locator(".bd-comment-badge").count(), 0);
});

test("properties panel changes shape and fill", async () => {
	const b = await addBlock(400, 300, "Styled");
	await page.click('.bd-props .bd-seg-btn[title="Decision"]');
	await page.click('.bd-props .bd-swatch[title="#ffc9c9"]');
	const after = (await els()).find((e) => e.id === b.id);
	assert.equal(after.shape, "diamond");
	assert.equal(after.style.fill, "#ffc9c9");
	// new blocks inherit the current style
	const c = await addBlock(800, 300, "Next");
	assert.equal(c.style.fill, "#ffc9c9");
});

test("resize handle changes the block size", async () => {
	const b = await addBlock(400, 300, "Resize");
	const se = await toScreen({ x: b.x + b.width + 4, y: b.y + b.height + 4 });
	await drag(se, { x: se.x + 80, y: se.y + 40 });
	const after = (await els()).find((e) => e.id === b.id);
	assert.equal(after.width, b.width + 80);
	assert.equal(after.height, b.height + 40);
});

test("copy/paste and duplicate create offset copies", async () => {
	const b = await addBlock(400, 300, "Copy me");
	await page.keyboard.press("Control+c");
	await page.keyboard.press("Control+v");
	await frame();
	let blocks = (await els()).filter((e) => e.type === "block");
	assert.equal(blocks.length, 2);
	assert.equal(blocks[1].title, "Copy me");
	assert.equal(blocks[1].x, b.x + 20);
	await page.keyboard.press("Control+d");
	blocks = (await els()).filter((e) => e.type === "block");
	assert.equal(blocks.length, 3);
});

test("alt+drag duplicates", async () => {
	const b = await addBlock(400, 300, "Alt");
	const c = await centerOf(b.id);
	await page.keyboard.down("Alt");
	await drag(c, { x: c.x + 200, y: c.y });
	await page.keyboard.up("Alt");
	const blocks = (await els()).filter((e) => e.type === "block");
	assert.equal(blocks.length, 2);
	assert.equal(blocks[0].x, b.x);
	assert.equal(blocks[1].x, b.x + 200);
});

test("context menu offers block actions", async () => {
	const b = await addBlock(400, 300, "Menu");
	const c = await centerOf(b.id);
	await page.mouse.click(c.x, c.y, { button: "right" });
	const menus = await page.evaluate(() => window.bd.menus);
	const titles = menus[menus.length - 1];
	assert.ok(titles.includes("Link to frame or note…"));
	assert.ok(titles.includes("Duplicate"));
	assert.ok(titles.includes("Delete"));
	await page.evaluate(() => window.bd.clickMenu("Duplicate"));
	assert.equal((await els()).filter((e) => e.type === "block").length, 2);
});

test("re-attaching a connector end to another block", async () => {
	const a = await addBlock(300, 250, "A");
	const b = await addBlock(700, 250, "B");
	const c = await addBlock(700, 550, "C");
	await page.evaluate(({ a, b }) => window.bd.editor.connect(a, b, { select: true }), { a: a.id, b: b.id });
	await frame();
	const end = await page.evaluate(() => {
		const ed = window.bd.editor;
		const conn = ed.selectedConnectors()[0];
		return ed.worldToScreen(ed.renderer.route(conn).route.end);
	});
	await drag(end, await centerOf(c.id));
	const conn = (await els()).find((e) => e.type === "connector");
	assert.equal(conn.to.id, c.id);
});

test("wheel zooms with ctrl and pans without", async () => {
	await addBlock(400, 300, "Zoom");
	const z0 = await page.evaluate(() => window.bd.editor.vp.zoom);
	await page.mouse.move(400, 300);
	await page.keyboard.down("Control");
	await page.mouse.wheel(0, -200);
	await page.keyboard.up("Control");
	await frame();
	const z1 = await page.evaluate(() => window.bd.editor.vp.zoom);
	assert.ok(z1 > z0);
	const x0 = await page.evaluate(() => window.bd.editor.vp.x);
	await page.mouse.wheel(120, 0);
	await frame();
	assert.equal(await page.evaluate(() => window.bd.editor.vp.x), x0 - 120);
	await page.keyboard.press("Shift+Digit1");
	await page.waitForTimeout(450);
});

test("frames panel lists frames and navigates", async () => {
	await page.evaluate(() => {
		const ed = window.bd.editor;
		ed.addFrame({ x: 0, y: 0, width: 400, height: 300 });
		ed.addFrame({ x: 2000, y: 0, width: 400, height: 300 });
	});
	await page.click('.bd-toolbar .bd-btn[aria-label="Frames"]');
	await frame();
	assert.equal(await page.locator(".bd-frame-item").count(), 2);
	await page.click(".bd-frame-item >> nth=1");
	await page.waitForTimeout(450);
	const center = await page.evaluate(() => {
		const ed = window.bd.editor;
		const s = ed.viewSize();
		return ed.screenToWorld({ x: s.width / 2, y: s.height / 2 });
	});
	assert.ok(Math.abs(center.x - 2200) < 30);
	await shot("05-frames-panel");
	// reorder: move second up
	await page.hover(".bd-frame-item >> nth=1");
	await page.click('.bd-frame-item >> nth=1 >> .bd-btn[aria-label="Move up"]');
	await frame();
	const order = (await els()).filter((e) => e.type === "frame").map((f) => f.x);
	assert.deepEqual(order, [2000, 0]);
});

/** The ids of the drawn blocks in stacking order, bottom first, as the SVG has them. */
const blockStack = () => page.evaluate(() => [...document.querySelectorAll(".bd-layer-blocks > .bd-block, .bd-layer-blocks-front > .bd-block")].map((n) => n.getAttribute("data-id")));

test("bring to front and send to back work from the panel, the menu and the keyboard", async () => {
	const a = await addBlock(300, 300, "A");
	const b = await addBlock(400, 330, "B");
	const c = await addBlock(500, 360, "C");
	const ids = [a.id, b.id, c.id];
	assert.deepEqual(await blockStack(), ids);
	const select = async (id) => {
		await page.evaluate((id) => window.bd.editor.setSelection([id]), id);
		await frame();
	};

	await select(a.id);
	await page.click('.bd-panel .bd-btn[aria-label="Bring to front"]');
	await frame();
	assert.deepEqual(await blockStack(), [b.id, c.id, a.id], "panel: bring to front");
	await page.click('.bd-panel .bd-btn[aria-label="Send to back"]');
	await frame();
	assert.deepEqual(await blockStack(), ids, "panel: send to back");

	await select(b.id);
	await page.keyboard.press("Control+Shift+BracketRight");
	await frame();
	assert.deepEqual(await blockStack(), [a.id, c.id, b.id], "keyboard: bring to front");
	await page.keyboard.press("Control+Shift+BracketLeft");
	await frame();
	assert.deepEqual(await blockStack(), [b.id, a.id, c.id], "keyboard: send to back");
	await page.keyboard.press("Control+BracketRight");
	await frame();
	assert.deepEqual(await blockStack(), [a.id, b.id, c.id], "keyboard: bring forward");
	await page.keyboard.press("Control+BracketLeft");
	await frame();
	assert.deepEqual(await blockStack(), [b.id, a.id, c.id], "keyboard: send backward");

	// the right-click menu, on the block that is now on top of the others
	await select(c.id);
	const at = await centerOf(c.id);
	await page.mouse.click(at.x, at.y, { button: "right" });
	await frame();
	await page.locator(".harness-menu-item", { hasText: "Send to back" }).click();
	await frame();
	assert.deepEqual(await blockStack(), [c.id, b.id, a.id], "menu: send to back");
});

test("a block can be brought in front of a link, and a link sent behind a block", async () => {
	const id = await page.evaluate(() => {
		const ed = window.bd.editor;
		const a = ed.makeBlock({ x: 100, y: 100, width: 160, height: 80 }, { title: "A" });
		const c = ed.makeBlock({ x: 600, y: 100, width: 160, height: 80 }, { title: "C" });
		// a small block that sits on the straight link between the two
		const onLink = ed.makeBlock({ x: 350, y: 110, width: 160, height: 60 }, { title: "On the link" });
		ed.insertBlocks([a, c, onLink]);
		const link = ed.connect(a.id, c.id);
		ed.updateElement(link.id, { routing: "straight" });
		ed.clearSelection();
		ed.zoomToFit({ animate: false });
		return { onLink: onLink.id, link: link.id };
	});
	await frame();
	const onLinkPoint = { x: 430, y: 140 };
	const hit = () => page.evaluate((p) => window.bd.editor.hitTest(p), onLinkPoint);
	/** The element drawn on top at that point, as the browser sees it. */
	const drawnTop = async () => {
		const at = await toScreen(onLinkPoint);
		return page.evaluate(({ x, y }) => {
			const rect = document.querySelector(".bd-canvas, svg")?.getBoundingClientRect();
			const el = document.elementsFromPoint(x + (rect?.left ?? 0), y + (rect?.top ?? 0)).find((e) => e.closest(".bd-block, .bd-connector"));
			return el?.closest(".bd-block, .bd-connector")?.getAttribute("data-id") ?? null;
		}, at);
	};
	const panel = (label) => page.click(`.bd-panel .bd-btn[aria-label="${label}"]`);

	assert.deepEqual([(await hit()).kind, await drawnTop()], ["connector", id.link], "a link is above the blocks to begin with");

	await page.evaluate((id) => window.bd.editor.setSelection([id]), id.onLink);
	await frame();
	await panel("Bring to front");
	await frame();
	assert.equal(await page.locator(`.bd-layer-blocks-front > [data-id="${id.onLink}"]`).count(), 1, "the block moved to the layer above the links");
	assert.deepEqual([(await hit()).kind, (await hit()).id, await drawnTop()], ["block", id.onLink, id.onLink], "the block now covers the link and takes its clicks");

	await panel("Send to back");
	await frame();
	assert.equal(await page.locator(`.bd-layer-blocks-front > [data-id="${id.onLink}"]`).count(), 0);
	assert.deepEqual([(await hit()).kind, await drawnTop()], ["connector", id.link], "sent back: the link is on top again");

	await page.evaluate((id) => window.bd.editor.setSelection([id]), id.link);
	await frame();
	await panel("Send to back");
	await frame();
	assert.equal(await page.locator(`.bd-layer-connectors-behind > [data-id="${id.link}"]`).count(), 1, "the link moved below the blocks");
	// (a selected link shows a grip in its middle, drawn above everything: look at it unselected)
	await page.evaluate(() => window.bd.editor.clearSelection());
	await frame();
	assert.deepEqual([(await hit()).kind, await drawnTop()], ["block", id.onLink], "a link sent behind is covered by the block");
	// where nothing covers it, the link can still be clicked
	const free = await page.evaluate((p) => window.bd.editor.hitTest(p), { x: 300, y: 140 });
	assert.deepEqual([free.kind, free.id], ["connector", id.link]);
	await page.evaluate((id) => window.bd.editor.setSelection([id]), id.link);
	await frame();
	await panel("Bring to front");
	await frame();
	assert.equal(await page.locator(`.bd-layer-connectors > [data-id="${id.link}"]`).count(), 1, "bring to front puts the link back above the blocks");
	await shot("z-order-link-and-block");
});

test("a link can be bent by dragging it, and its bends move, copy, reset and undo with it", async () => {
	const id = await page.evaluate(() => {
		const ed = window.bd.editor;
		const a = ed.makeBlock({ x: 100, y: 200, width: 160, height: 80 }, { title: "A" });
		const c = ed.makeBlock({ x: 600, y: 200, width: 160, height: 80 }, { title: "C" });
		ed.insertBlocks([a, c]);
		const link = ed.connect(a.id, c.id);
		ed.zoomToFit({ animate: false });
		ed.setSelection([link.id]);
		return { a: a.id, c: c.id, link: link.id };
	});
	await frame();
	const bends = async (linkId = id.link) => (await els()).find((e) => e.id === linkId).waypoints ?? null;
	const drag = async (from, to) => {
		const [a, b] = [await toScreen(from), await toScreen(to)];
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(b.x, b.y, { steps: 6 });
		await page.mouse.up();
		await frame();
	};
	/** Whether the drawn route has a corner or end at the point. */
	const routePasses = (p, linkId = id.link) =>
		page.evaluate(
			({ p, linkId }) => {
				const ed = window.bd.editor;
				return ed.renderer.route(ed.byId.get(linkId)).route.points.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1e-6);
			},
			{ p, linkId },
		);

	assert.equal(await bends(), null, "a new link has no bends of its own");
	// the grip in the middle of the straight link (430, 240) pulled up makes a first bend
	await drag({ x: 430, y: 240 }, { x: 440, y: 120 });
	assert.deepEqual(await bends(), [{ x: 440, y: 120 }], "the bend is where it was dropped (on the grid)");
	assert.equal(await routePasses({ x: 440, y: 120 }), true, "the link goes through the bend");
	assert.deepEqual(await sel(), [id.link], "the link stays selected");
	await shot("link-bent");

	// the handle moves it; grabbing a handle never adds a second bend
	await drag({ x: 440, y: 120 }, { x: 440, y: 60 });
	assert.deepEqual(await bends(), [{ x: 440, y: 60 }]);
	await page.keyboard.press("Control+z");
	await frame();
	assert.deepEqual(await bends(), [{ x: 440, y: 120 }], "moving a bend is one undo step");
	await page.keyboard.press("Control+z");
	await frame();
	assert.equal(await bends(), null, "and adding it was another");
	await page.keyboard.press("Control+Shift+z");
	await frame();
	assert.deepEqual(await bends(), [{ x: 440, y: 120 }]);

	// a second bend goes between the first and the end, in route order
	await page.evaluate((id) => window.bd.editor.setSelection([id]), id.link);
	await frame();
	await drag({ x: 600, y: 120 }, { x: 600, y: 120 }); // a click on empty space deselects ...
	await page.evaluate((id) => window.bd.editor.setSelection([id]), id.link);
	await frame();
	const second = await page.evaluate((id) => {
		const ed = window.bd.editor;
		const pts = ed.renderer.route(ed.byId.get(id)).route.points;
		// the middle of the last long stretch, which comes after the first bend
		let best = null;
		for (let i = 1; i < pts.length; i++) {
			const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
			if (len > 60 && (!best || i > best.i)) best = { i, p: { x: (pts[i].x + pts[i - 1].x) / 2, y: (pts[i].y + pts[i - 1].y) / 2 } };
		}
		return best.p;
	}, id.link);
	await drag(second, { x: 540, y: 340 });
	const two = await bends();
	assert.equal(two.length, 2);
	assert.deepEqual(two[0], { x: 440, y: 120 }, "the first bend is still first");
	assert.deepEqual(two[1], { x: 540, y: 340 });

	// double-click removes a bend
	const at = await toScreen({ x: 440, y: 120 });
	await page.mouse.dblclick(at.x, at.y);
	await frame();
	assert.deepEqual(await bends(), [{ x: 540, y: 340 }], "double-clicking a bend removes it");
	assert.equal(await page.locator(".bd-textedit, textarea.bd-inline-edit").count(), 0, "and does not start editing the label");

	// bends travel with the blocks, whether they are moved or copied
	await page.keyboard.press("Control+a");
	await page.keyboard.press("ArrowRight");
	await frame();
	assert.deepEqual(await bends(), [{ x: 560, y: 340 }], "nudging the blocks moves the bends with them");
	await page.keyboard.press("Control+d");
	await frame();
	const links = (await els()).filter((e) => e.type === "connector");
	assert.equal(links.length, 2);
	const copy = links.find((l) => l.id !== id.link);
	const [orig, dup] = [await page.evaluate((i) => window.bd.editor.byId.get(i), id.a), null];
	const copyFrom = await page.evaluate((i) => window.bd.editor.byId.get(i), copy.from.id);
	assert.deepEqual(
		[copy.waypoints[0].x - copyFrom.x, copy.waypoints[0].y - copyFrom.y],
		[560 - orig.x, 340 - orig.y],
		"a copy keeps its bends in the same place relative to its blocks",
	);
	assert.equal(dup, null);

	// reset: from the panel, and from the context menu
	await page.evaluate((id) => window.bd.editor.setSelection([id]), id.link);
	await frame();
	await page.click(".bd-panel .bd-reset-route");
	await frame();
	assert.equal(await bends(), null, "reset route takes the bends out");
	await page.keyboard.press("Control+z");
	await frame();
	assert.equal((await bends()).length, 1, "and is one undo step");
	const where = await toScreen({ x: 560, y: 340 });
	await page.mouse.click(where.x + 40, where.y - 40, { button: "right" }).catch(() => undefined);
	await page.evaluate((id) => window.bd.editor.setSelection([id]), id.link);
	await frame();
	const mid = await page.evaluate((id) => {
		const ed = window.bd.editor;
		const r = ed.renderer.route(ed.byId.get(id)).route;
		return r.points[Math.floor(r.points.length / 2)];
	}, id.link);
	const ms = await toScreen(mid);
	await page.mouse.click(ms.x, ms.y, { button: "right" });
	await frame();
	await page.locator(".harness-menu-item", { hasText: "Reset route" }).click();
	await frame();
	assert.equal(await bends(), null, "the context menu resets the route too");
	assert.deepEqual(errors, []);
});

test("icons and active controls stay readable on dark themes, whatever the accent color", async () => {
	await page.evaluate(() => {
		const ed = window.bd.editor;
		const b = ed.makeBlock({ x: 100, y: 100, width: 160, height: 80 }, { title: "A", description: "d", comment: "c" });
		ed.insertBlocks([b]);
		ed.setSelection([b.id]);
	});
	await frame();
	/** The colors a control really shows: its text over its own background over the panel's. */
	const shown = (selector) =>
		page.evaluate((selector) => {
			const px = (css, under) => {
				const c = document.createElement("canvas");
				c.width = c.height = 1;
				const g = c.getContext("2d");
				g.fillStyle = under;
				g.fillRect(0, 0, 1, 1);
				g.fillStyle = css;
				g.fillRect(0, 0, 1, 1);
				const d = g.getImageData(0, 0, 1, 1).data;
				return [d[0], d[1], d[2]];
			};
			const rgb = (a) => `rgb(${a.join(",")})`;
			const panel = px(getComputedStyle(document.querySelector(".bd-props")).backgroundColor, "#000");
			return [...document.querySelectorAll(selector)]
				.filter((e) => e.offsetParent !== null)
				.map((e) => {
					const cs = getComputedStyle(e);
					const bg = px(cs.backgroundColor, rgb(panel));
					return { name: e.title || e.textContent, bg, fg: px(cs.color, rgb(bg)) };
				});
		}, selector);
	const lum = (c) => {
		const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const contrast = (a, b) => {
		const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
		return (hi + 0.05) / (lo + 0.05);
	};
	const themes = [
		["light", false, {}],
		["dark", true, {}],
		["dark with a black accent", true, { "--interactive-accent": "#000000" }],
		["dark with a navy accent", true, { "--interactive-accent": "#1a237e" }],
		["dark, black panel, dull text", true, { "--background-primary": "#000000", "--text-muted": "#4a4a4a", "--interactive-accent": "#2b2b2b" }],
	];
	try {
		for (const [name, dark, vars] of themes) {
			await page.evaluate(
				([dark, vars]) => {
					document.body.classList.toggle("theme-dark", dark);
					document.body.removeAttribute("style");
					for (const [k, v] of Object.entries(vars)) document.body.style.setProperty(k, v);
				},
				[dark, vars],
			);
			await frame();
			const controls = [
				...(await shown(".bd-visibility-btn")),
				...(await shown(".bd-btn.is-active")),
				...(await shown(".bd-seg-btn.is-active")),
			];
			assert.ok(controls.length >= 4, `${name}: the eyes and the active controls are on screen`);
			for (const c of controls) {
				assert.ok(contrast(c.fg, c.bg) >= 3, `${name}: “${c.name}” is ${contrast(c.fg, c.bg).toFixed(2)}:1 against its background, below the 3:1 icons need`);
			}
		}
	} finally {
		await page.evaluate(() => {
			document.body.classList.remove("theme-dark");
			document.body.removeAttribute("style");
		});
	}
});

test("arrow keys nudge, Escape clears the selection", async () => {
	const b = await addBlock(400, 300, "Nudge");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("Shift+ArrowDown");
	const after = (await els())[0];
	assert.equal(after.x, b.x + 20);
	assert.equal(after.y, b.y + 100);
	await page.keyboard.press("Escape");
	assert.equal((await sel()).length, 0);
});

test("serialization round-trips the drawing", async () => {
	const a = await addBlock(300, 300, "A");
	const b = await addBlock(700, 300, "B");
	await page.evaluate(({ a, b }) => window.bd.editor.connect(a, b), { a: a.id, b: b.id });
	const text = await page.evaluate(() => window.bd.serialize());
	const before = await els();
	await page.evaluate((t) => window.bd.load(t), text);
	assert.deepEqual(await els(), before);
	const json = await page.evaluate(() => window.bd.structuredJson());
	assert.equal(json.stats.blocks, 2);
	assert.equal(json.unframed.connections.length, 1);
	const svg = await page.evaluate(() => window.bd.svg());
	assert.ok(svg.startsWith("<svg"));
	assert.ok(svg.includes(">A<") && svg.includes(">B<"));
});

test("composed diagram screenshot (light and dark)", async () => {
	await page.evaluate(() => {
		const ed = window.bd.editor;
		const f1 = ed.addFrame({ x: 0, y: 0, width: 760, height: 420 });
		const f2 = ed.addFrame({ x: 860, y: 0, width: 520, height: 420 });
		ed.updateElement(f1.id, { title: "Checkout flow" });
		ed.updateElement(f2.id, { title: "Payment details" });
		const mk = (x, y, title, extra = {}) => ed.makeBlock({ x, y, width: 160, height: 80 }, { title, ...extra });
		const cart = mk(40, 60, "Cart");
		const check = mk(300, 60, "Logged in?", { shape: "diamond", style: { ...ed.current.block, fill: "#ffec99" } });
		const login = mk(300, 260, "Sign in", { style: { ...ed.current.block, fill: "#ffc9c9" } });
		const pay = mk(560, 60, "Payment", { link: `frame:${f2.id}`, description: "Card, wallet or invoice" });
		const card = mk(900, 60, "Card form", { style: { ...ed.current.block, fill: "#b2f2bb" } });
		const db = mk(1160, 260, "Orders DB", { shape: "cylinder", style: { ...ed.current.block, fill: "#d0bfff" } });
		const done = mk(900, 260, "Confirmation", { shape: "ellipse" });
		ed.insertBlocks([cart, check, login, pay, card, db, done]);
		ed.connect(cart.id, check.id);
		const yes = ed.connect(check.id, pay.id);
		const no = ed.connect(check.id, login.id);
		ed.updateElement(yes.id, { label: "yes" });
		ed.updateElement(no.id, { label: "no" });
		ed.connect(login.id, pay.id);
		ed.connect(card.id, done.id);
		const save = ed.connect(done.id, db.id);
		ed.updateElement(save.id, { routing: "curved", style: { ...ed.current.connector, strokeStyle: "dashed" } });
		ed.clearSelection();
		ed.zoomToFit({ animate: false });
	});
	await frame();
	assert.equal(errors.length, 0, errors.join("\n"));
	await shot("06-composed-light");
	await page.evaluate(() => document.body.classList.add("theme-dark"));
	await frame();
	await shot("07-composed-dark");
	await page.evaluate(() => document.body.classList.remove("theme-dark"));
	const json = await page.evaluate(() => window.bd.structuredJson());
	assert.equal(json.frames.length, 2);
	assert.equal(json.frames[0].linksTo[0].title, "Payment details");
	assert.equal(json.frames[1].linkedFrom[0].title, "Checkout flow");
});

/** Three connected blocks A → B → C, an isolated D, and two frames. */
async function sampleChain() {
	return page.evaluate(() => {
		const ed = window.bd.editor;
		const f1 = ed.addFrame({ x: 0, y: 0, width: 640, height: 300 });
		const f2 = ed.addFrame({ x: 740, y: 0, width: 420, height: 300 });
		ed.updateElement(f1.id, { title: "Front end" });
		ed.updateElement(f2.id, { title: "Back end" });
		const mk = (x, y, title, fill) => ed.makeBlock({ x, y, width: 160, height: 80 }, { title, style: { ...ed.current.block, fill } });
		const a = mk(40, 100, "Web app", "#a5d8ff");
		const b = mk(320, 100, "API gateway", "#b2f2bb");
		const c = mk(780, 100, "Orders service", "#b2f2bb");
		const d = mk(780, 200, "Audit log", "#ffec99");
		ed.insertBlocks([a, b, c, d]);
		ed.connect(a.id, b.id);
		ed.connect(b.id, c.id);
		ed.clearSelection();
		ed.zoomToFit({ animate: false });
		return { a: a.id, b: b.id, c: c.id, d: d.id, f1: f1.id, f2: f2.id };
	});
}

const classesOf = (id) => page.evaluate((id) => document.querySelector(`.bd-block[data-id="${id}"]`)?.getAttribute("class") ?? "", id);

test("3D effect: panel toggle raises blocks and links, and context menu toggles it back", async () => {
	const ids = await sampleChain();
	const c = await centerOf(ids.b);
	await page.mouse.click(c.x, c.y);
	await page.click('.bd-props .bd-seg-btn[title="Raised 3D tile"]');
	await frame();
	let b = (await els()).find((e) => e.id === ids.b);
	assert.equal(b.style.threeD, true);
	assert.match(await classesOf(ids.b), /bd-3d/);
	// extrusion paths plus a gradient face
	const parts = await page.evaluate((id) => document.querySelectorAll(`.bd-block[data-id="${id}"] > path`).length, ids.b);
	assert.ok(parts > 5, `expected extrusion paths, got ${parts}`);
	assert.equal(await page.evaluate((id) => !!document.querySelector(`.bd-block[data-id="${id}"] linearGradient`), ids.b), true);
	await page.mouse.click(c.x, c.y, { button: "right" });
	await page.evaluate(() => window.bd.clickMenu("3D effect"));
	b = (await els()).find((e) => e.id === ids.b);
	assert.equal(b.style.threeD, false);
	// connectors: select one and raise it
	const conn = (await els()).find((e) => e.type === "connector");
	await page.evaluate((id) => window.bd.editor.setSelection([id]), conn.id);
	await frame();
	await page.click('.bd-props .bd-seg-btn[title="Raised 3D line with shadow"]');
	await page.click('.bd-props .bd-seg-btn[title="Animated flow along the arrowheads (both ways when there are two)"]');
	await frame();
	const after = (await els()).find((e) => e.id === conn.id);
	assert.equal(after.style.threeD, true);
	assert.equal(after.style.flow, true);
	const cls = await page.evaluate((id) => document.querySelector(`.bd-connector[data-id="${id}"]`)?.getAttribute("class"), conn.id);
	assert.match(cls, /bd-flow/);
	assert.match(cls, /bd-3d/);
	assert.equal(await page.locator(`.bd-connector[data-id="${conn.id}"] .bd-connector-shadow`).count(), 1);
});

test("themes restyle the drawing in one undoable step; palettes switch the swatches", async () => {
	const ids = await sampleChain();
	await page.mouse.click(640, 760, { button: "right" });
	await page.evaluate(() => window.bd.clickMenu("Theme: Futuristic"));
	await frame();
	let all = await els();
	const blocks = all.filter((e) => e.type === "block");
	assert.ok(blocks.every((b) => b.style.threeD));
	const byId = Object.fromEntries(blocks.map((b) => [b.id, b]));
	// blocks that shared a fill still share one, and differ from the other groups
	assert.equal(byId[ids.b].style.fill, byId[ids.c].style.fill);
	assert.notEqual(byId[ids.a].style.fill, byId[ids.b].style.fill);
	const conn = all.find((e) => e.type === "connector" && e.from.id === ids.a);
	assert.equal(conn.style.stroke, byId[ids.a].style.stroke, "futuristic links take their source block's neon");
	assert.equal(all.find((e) => e.id === ids.f1).style.fill, "#0f172a");
	await page.keyboard.press("Control+z");
	all = await els();
	assert.equal(all.find((e) => e.id === ids.a).style.fill, "#a5d8ff");
	assert.equal(all.find((e) => e.id === ids.a).style.threeD, false);
	// quick theme on the selection only
	await page.evaluate((id) => window.bd.editor.setSelection([id]), ids.d);
	await frame();
	await page.click('.bd-props .bd-theme-btn[data-theme="executive"]');
	all = await els();
	assert.equal(all.find((e) => e.id === ids.d).style.threeD, true);
	assert.equal(all.find((e) => e.id === ids.a).style.threeD, false);
	// palette switch
	await page.click('.bd-props .bd-seg-btn[title="Futuristic colors"]');
	await frame();
	assert.equal(await page.locator('.bd-props .bd-swatch[title="#22d3ee"]').count() > 0, true);
	await page.click('.bd-props .bd-swatch[title="#1e1b4b"]');
	assert.equal((await els()).find((e) => e.id === ids.d).style.fill, "#1e1b4b");
});

test("tag shows above the title and is saved", async () => {
	const b = await addBlock(400, 300, "Orders");
	await page.fill('.bd-props input[placeholder^="e.g. Service"]', "Service · Java");
	await page.evaluate(() => document.activeElement.blur());
	await frame();
	const after = (await els()).find((e) => e.id === b.id);
	assert.equal(after.tag, "Service · Java");
	const text = await page.evaluate((id) => document.querySelector(`.bd-block[data-id="${id}"] .bd-text`).textContent, b.id);
	assert.ok(text.startsWith("SERVICE · JAVA"), text);
	const json = await page.evaluate(() => window.bd.structuredJson());
	assert.equal(json.unframed.blocks[0].tag, "Service · Java");
});

test("trace highlights upstream and downstream, dims the rest", async () => {
	const ids = await sampleChain();
	const c = await centerOf(ids.b);
	await page.mouse.click(c.x, c.y);
	await page.keyboard.press("t");
	await frame();
	assert.match(await classesOf(ids.b), /bd-trace-root/);
	assert.match(await classesOf(ids.a), /bd-trace-up/);
	assert.match(await classesOf(ids.c), /bd-trace-down/);
	assert.match(await classesOf(ids.d), /bd-dimmed/);
	assert.equal(await page.locator(".bd-connector.bd-trace-path").count(), 2);
	assert.match(await page.textContent(".bd-hint"), /1 upstream .* 1 downstream/);
	await shot("08-trace");
	await page.keyboard.press("Escape");
	await frame();
	assert.doesNotMatch(await classesOf(ids.d), /bd-dimmed/);
	assert.equal(await page.locator(".bd-svg.bd-tracing").count(), 0);
});

test("presentation: overview then frames, spotlight on click, Esc restores the editor", async () => {
	const ids = await sampleChain();
	const before = await page.evaluate(() => ({ ...window.bd.editor.vp }));
	await page.keyboard.press("p");
	await page.waitForTimeout(400);
	assert.equal(await page.locator(".bd-editor.bd-presenting").count(), 1);
	assert.match(await page.textContent(".bd-present-counter"), /^1 \/ 3 · /);
	assert.equal(await page.textContent(".bd-present-title"), "Overview");
	assert.equal(await page.isVisible(".bd-toolbar"), false);
	await page.keyboard.press("ArrowRight");
	await settled();
	assert.equal(await page.textContent(".bd-present-title"), "Front end");
	await page.keyboard.press("ArrowRight");
	await settled();
	assert.match(await page.textContent(".bd-present-counter"), /^3 \/ 3 · /);
	await page.keyboard.press("s");
	await page.mouse.move(600, 380);
	const c = await centerOf(ids.c);
	await page.mouse.click(c.x, c.y);
	await frame();
	assert.match(await classesOf(ids.c), /bd-trace-root/);
	// clicks never edit or move anything
	assert.equal((await els()).find((e) => e.id === ids.c).x, 780);
	await shot("09-presentation-dark");
	await page.keyboard.press("Escape");
	await frame();
	assert.equal(await page.locator(".bd-editor.bd-presenting").count(), 1, "first Esc clears the spotlight");
	await page.keyboard.press("Escape");
	await frame();
	assert.equal(await page.locator(".bd-editor.bd-presenting").count(), 0);
	assert.equal(await page.locator(".bd-present-bar").count(), 0);
	assert.equal(await page.evaluate(() => window.bd.editor.options.readOnly), false);
	await page.waitForTimeout(400);
	const after = await page.evaluate(() => ({ ...window.bd.editor.vp }));
	assert.deepEqual(after, before);
});

/** A → B on one row with a link between them; returns the ids. */
/** Waits until the view has stopped moving. */
const settled = () =>
	page.evaluate(async () => {
		const ed = window.bd.editor;
		for (let still = 0, last = ""; still < 5; ) {
			await new Promise((r) => requestAnimationFrame(r));
			const now = JSON.stringify(ed.vp);
			still = now === last ? still + 1 : 0;
			last = now;
		}
	});

/** Two frames side by side with a chain a -> b | c -> d through them, presented. */
async function presentTwoFrames() {
	const ids = await page.evaluate(() => {
		const ed = window.bd.editor;
		const [f1, f2] = [0, 1400].map((x) => ed.addFrame({ x, y: 0, width: 700, height: 400 }).id);
		ed.updateElement(f2, { description: "Notes for two." });
		const mk = (x, title, tag = "") => ed.makeBlock({ x, y: 160, width: 160, height: 80 }, { title, tag });
		const [a, b, c, d] = [mk(60, "A"), mk(440, "B"), mk(1460, "C", "Delta"), mk(1840, "D")];
		ed.insertBlocks([a, b, c, d]);
		const [ab, bc, cd] = [
			[a, b],
			[b, c],
			[c, d],
		].map(([from, to]) => ed.connect(from.id, to.id).id);
		ed.updateElement(cd, { style: { ...ed.byId.get(cd).style, strokeStyle: "dashed" } });
		ed.presenter.start();
		return { f1, f2, a: a.id, b: b.id, c: c.id, d: d.id, ab, bc, cd };
	});
	await settled();
	return ids;
}
const opacityOf = (id) => page.evaluate((id) => Number(getComputedStyle(document.querySelector(`.bd-svg [data-id="${id}"]`)).opacity), id);
const onScreen = (id) =>
	page.evaluate((id) => {
		const ed = window.bd.editor;
		const b = ed.byId.get(id);
		const p = ed.worldToScreen(b);
		const q = ed.worldToScreen({ x: b.x + b.width, y: b.y + b.height });
		const s = ed.view.viewSize();
		return p.x >= 0 && p.y >= 0 && q.x <= s.width && q.y <= s.height;
	}, id);

test("presenting a frame: the rest steps back, and the camera pulls back on the way to the next frame", async () => {
	const ids = await presentTwoFrames();
	assert.equal(await opacityOf(ids.c), 1, "the overview shows everything");
	await page.keyboard.press("ArrowRight");
	await settled();
	await page.waitForTimeout(500);
	for (const id of [ids.f1, ids.a, ids.ab]) assert.equal(await opacityOf(id), 1);
	for (const id of [ids.f2, ids.c, ids.cd]) assert.equal(await opacityOf(id), 0.1);
	assert.equal(await opacityOf(ids.bc), 0.35, "a link that leaves the frame stays readable");
	const zooms = await page.evaluate(async () => {
		const ed = window.bd.editor;
		const out = [ed.vp.zoom];
		ed.presenter.next();
		for (const t0 = performance.now(); performance.now() - t0 < 1500; ) {
			await new Promise((r) => requestAnimationFrame(r));
			out.push(ed.vp.zoom);
		}
		return out;
	});
	assert.ok(Math.min(...zooms) < Math.min(zooms[0], zooms.at(-1)) * 0.95, "pulls back between the frames");
	assert.equal(await opacityOf(ids.f2), 1);
	// the frame ends above its notes
	const frameBottom = (await toScreen({ x: 1400, y: 400 })).y;
	const notes = await page.locator(".bd-present-notes").boundingBox();
	assert.ok(frameBottom <= notes.y, `${frameBottom} <= ${notes.y}`);
	await page.keyboard.press("Escape");
	await settled();
	assert.equal(await opacityOf(ids.a), 1);
	assert.equal(await page.locator(".bd-focus-out, .bd-focus-edge, .bd-away, .bd-bar-shown").count(), 0);
	assert.equal(await page.evaluate(() => [...document.querySelectorAll(".bd-svg [data-id]")].filter((n) => n.style.opacity).length), 0);
});

test("presenting: a spotlight shows the whole chain by direction, and clearing it returns to the slide", async () => {
	const ids = await presentTwoFrames();
	await page.keyboard.press("End");
	await settled();
	const slide = await page.evaluate(() => ({ ...window.bd.editor.vp }));
	assert.equal(await onScreen(ids.a), false);
	const c = await centerOf(ids.c);
	await page.mouse.click(c.x, c.y);
	await settled();
	await page.waitForTimeout(900);
	for (const id of [ids.a, ids.b, ids.c, ids.d]) assert.equal(await onScreen(id), true, "the whole chain is on screen");
	assert.equal(await opacityOf(ids.a), 1);
	assert.equal(await page.textContent(".bd-present-legend"), "CDelta2 upstream2 hops1 downstream1 hop✕");
	assert.equal(await page.isVisible(".bd-present-notes"), false, "the slide's notes wait for the slide");
	const line = (id) =>
		page.evaluate((id) => {
			const node = document.querySelector(`.bd-connector[data-id="${id}"]`);
			const cs = getComputedStyle(node.querySelector(".bd-connector-line"));
			return { stroke: cs.stroke, dash: cs.strokeDasharray, packets: node.querySelectorAll(".bd-packet").length };
		}, id);
	const [up, down] = [await line(ids.ab), await line(ids.cd)];
	assert.notEqual(up.stroke, down.stroke, "upstream and downstream have their own color");
	assert.equal(up.dash, "none", "a solid link stays solid");
	assert.notEqual(down.dash, "none", "a dashed link stays dashed");
	assert.deepEqual([up.packets, down.packets], [1, 1]);
	await shot("14-presenting-spotlight");
	await page.keyboard.press("Escape");
	await settled();
	assert.equal(await page.locator(".bd-packet, .bd-hop-up, .bd-hop-down").count(), 0);
	assert.deepEqual(await page.evaluate(() => ({ ...window.bd.editor.vp })), slide);
	assert.equal(await page.locator(".bd-editor.bd-presenting").count(), 1);
});

test("presenting hides every editor panel that was open, and brings them back", async () => {
	await sampleChain();
	const open = () => page.evaluate(() => [...document.querySelectorAll(".bd-panel")].filter((n) => n.checkVisibility()).length);
	await page.keyboard.press("Shift+O");
	await frame();
	const before = await open();
	assert.ok(before > 0);
	await page.keyboard.press("p");
	await settled();
	assert.equal(await open(), 0);
	await page.keyboard.press("?");
	assert.equal(await page.isVisible(".bd-present-guide"), true);
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await settled();
	assert.equal(await open(), before);
});

test("presenting: the controls hide when idle and return at the bottom edge", async () => {
	await presentTwoFrames();
	const bar = () => page.evaluate(() => Number(getComputedStyle(document.querySelector(".bd-present-bar")).opacity));
	await page.mouse.move(600, 300);
	await page.waitForTimeout(3000);
	assert.equal(await bar(), 0);
	await page.mouse.move(300, 760);
	await page.waitForTimeout(400);
	assert.equal(await bar(), 1);
});

test("presenting with reduced motion: views change at once and nothing travels", async () => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	const ids = await presentTwoFrames();
	await page.keyboard.press("End");
	await frame();
	const now = await page.evaluate(() => ({ ...window.bd.editor.vp }));
	await page.waitForTimeout(300);
	assert.deepEqual(await page.evaluate(() => ({ ...window.bd.editor.vp })), now);
	const c = await centerOf(ids.c);
	await page.mouse.click(c.x, c.y);
	await frame();
	assert.equal(await onScreen(ids.a), true);
	assert.equal(await page.locator(".bd-packet").first().isVisible(), false);
});

async function linkedPair(style = {}) {
	const ids = await page.evaluate((style) => {
		const ed = window.bd.editor;
		const a = ed.makeBlock({ x: 100, y: 200, width: 160, height: 80 }, { title: "Service A" });
		const b = ed.makeBlock({ x: 500, y: 200, width: 160, height: 80 }, { title: "Service B" });
		ed.insertBlocks([a, b]);
		const c = ed.connect(a.id, b.id, { select: true });
		ed.updateElement(c.id, { style: { ...c.style, ...style } });
		ed.zoomToFit({ animate: false });
		return { a: a.id, b: b.id, c: c.id };
	}, style);
	await frame();
	return ids;
}

/** Direction (+1 left to right, -1 right to left) and animation of each strand of a link. */
const strands = (id) =>
	page.evaluate((id) => {
		return [...document.querySelectorAll(`.bd-connector[data-id="${id}"] .bd-connector-line`)].map((el) => {
			const nums = el.getAttribute("d").match(/-?\d+(?:\.\d+)?/g).map(Number);
			return { dir: Math.sign(nums[nums.length - 2] - nums[0]), anim: getComputedStyle(el).animationName };
		});
	}, id);

const FLOW_BUTTON = '.bd-props .bd-seg-btn[title="Animated flow along the arrowheads (both ways when there are two)"]';

test("flow on a two-way link animates two lanes in opposite directions", async () => {
	const ids = await linkedPair({ startArrow: "arrow", endArrow: "arrow" });
	const conn = `.bd-connector[data-id="${ids.c}"]`;
	assert.equal((await strands(ids.c)).length, 1, "a plain two-way link is one line");
	await page.click(FLOW_BUTTON);
	await frame();
	assert.equal(await page.locator(`${conn} .bd-flow-lane`).count(), 2);
	const lanes = await strands(ids.c);
	assert.ok(lanes.every((l) => l.anim === "bd-flow-dash"), "both lanes animate");
	assert.deepEqual(lanes.map((l) => l.dir).sort(), [-1, 1], "one lane runs each way");
	await shot("15-two-way-flow");
	// the animation really moves each lane's dashes along its own direction
	const offsets = await page.evaluate((sel) => {
		const lanes = [...document.querySelectorAll(`${sel} .bd-flow-lane`)];
		const anims = document.getAnimations().filter((a) => lanes.includes(a.effect?.target));
		for (const a of anims) {
			a.pause();
			a.currentTime = 450;
		}
		return lanes.map((el) => parseFloat(getComputedStyle(el).strokeDashoffset));
	}, conn);
	assert.ok(offsets.length === 2 && offsets.every((o) => o < -5), `dashes advance along each path: ${offsets}`);
	// switching Flow off restores the single line
	await page.click('.bd-props .bd-seg-btn[title="Static line"]');
	await frame();
	assert.equal(await page.locator(`${conn} .bd-flow-lane`).count(), 0);
	assert.equal((await strands(ids.c)).length, 1);
});

test("flow follows the arrowheads: end-only runs forward, start-only runs backward", async () => {
	const ids = await linkedPair({ flow: true });
	assert.deepEqual((await strands(ids.c)).map((l) => l.dir), [1], "default arrow at the end: left to right");
	await page.evaluate((id) => {
		const ed = window.bd.editor;
		const c = ed.byId.get(id);
		ed.updateElement(id, { style: { ...c.style, startArrow: "arrow", endArrow: "none" } });
	}, ids.c);
	await frame();
	assert.deepEqual((await strands(ids.c)).map((l) => l.dir), [-1], "arrow at the start: right to left");
	assert.equal((await strands(ids.c)).length, 1);
});

test("tracing a block animates two-way links in both directions, and only while traced", async () => {
	const ids = await linkedPair({ startArrow: "arrow", endArrow: "arrow" });
	const conn = `.bd-connector[data-id="${ids.c}"]`;
	assert.equal(await page.locator(`${conn} .bd-flow-lane`).count(), 0);
	await page.evaluate((id) => window.bd.editor.traceBlock(id), ids.a);
	await frame();
	assert.equal(await page.locator(`${conn} .bd-flow-lane`).count(), 2, "lanes while the link is on the trace");
	assert.deepEqual((await strands(ids.c)).map((l) => l.dir).sort(), [-1, 1]);
	assert.ok((await strands(ids.c)).every((l) => l.anim === "bd-flow-dash"));
	await page.keyboard.press("Escape");
	await frame();
	assert.equal(await page.locator(`${conn} .bd-flow-lane`).count(), 0, "back to one line afterwards");
});

test("blocks inside another block: their links are drawn above it and can be selected", async () => {
	const ids = await page.evaluate(() => {
		const ed = window.bd.editor;
		const box = ed.makeBlock({ x: 60, y: 60, width: 520, height: 260 }, { title: "Platform", style: { ...ed.current.block, fill: "#e7f5ff", textVAlign: "top" } });
		const web = ed.makeBlock({ x: 100, y: 140, width: 140, height: 70 }, { title: "Web" });
		const api = ed.makeBlock({ x: 400, y: 140, width: 140, height: 70 }, { title: "API" });
		ed.insertBlocks([box, web, api]);
		const link = ed.connect(web.id, api.id);
		ed.updateElement(link.id, { label: "calls", comment: "over HTTPS" });
		ed.clearSelection();
		ed.zoomToFit({ animate: false });
		return { box: box.id, web: web.id, api: api.id, link: link.id };
	});
	await frame();
	// a point on the link, between "Web" and its label (the link is a straight line at y = 175)
	const onLink = await toScreen({ x: 270, y: 175 });
	const topmost = (p) =>
		page.evaluate(({ x, y }) => {
			const el = document.elementFromPoint(x, y);
			return { link: el?.closest(".bd-connector")?.getAttribute("data-id") ?? null, block: el?.closest(".bd-block")?.getAttribute("data-id") ?? null };
		}, p);
	assert.deepEqual(await topmost(onLink), { link: ids.link, block: null }, "the link is the topmost thing at its own pixels, not hidden under the container");
	// the label and the comment badge of that link are above the container as well
	const label = await page.evaluate(() => {
		const r = document.querySelector(".bd-connector-label rect").getBoundingClientRect();
		const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
		return !!el?.closest(".bd-connector-label");
	});
	assert.equal(label, true, "the label is visible on top of the container");
	await shot("17-nested-links");
	// clicking the link selects it (not the container around it)
	await page.mouse.click(onLink.x, onLink.y);
	assert.deepEqual(await sel(), [ids.link]);
	// the blocks keep their clicks: the container, and the inner blocks next to their own link
	const inWeb = await centerOf(ids.web);
	await page.mouse.click(inWeb.x, inWeb.y);
	assert.deepEqual(await sel(), [ids.web]);
	const inBox = await toScreen({ x: 150, y: 280 });
	await page.mouse.click(inBox.x, inBox.y);
	assert.deepEqual(await sel(), [ids.box]);
	const nearWeb = await toScreen({ x: 236, y: 175 }); // just inside Web's right edge, where its link starts
	await page.mouse.click(nearWeb.x, nearWeb.y);
	assert.deepEqual(await sel(), [ids.web], "a link does not steal clicks from its own end blocks");
});

test("cursors: hover cursors come from data-cursor; tools and panning override them", async () => {
	const b = await addBlock(400, 300, "Hover");
	const cursor = () => page.evaluate(() => getComputedStyle(window.bd.editor.svg).cursor);
	const c = await centerOf(b.id);
	await page.mouse.move(c.x, c.y);
	assert.equal(await cursor(), "move");
	const se = await toScreen({ x: b.x + b.width + 4, y: b.y + b.height + 4 });
	await page.mouse.move(se.x, se.y);
	assert.equal(await cursor(), "nwse-resize", "a resize handle of the selected block");
	await page.mouse.move(c.x, c.y);
	await page.keyboard.down("Space");
	assert.equal(await cursor(), "grab", "holding Space pans, even over a block");
	await page.keyboard.up("Space");
	assert.equal(await cursor(), "move");
	await page.keyboard.press("b");
	await page.mouse.move(c.x + 5, c.y);
	assert.equal(await cursor(), "crosshair", "drawing tools show a crosshair");
	await page.keyboard.press("h");
	await page.mouse.move(c.x, c.y);
	assert.equal(await cursor(), "grab", "the pan tool grabs");
	await page.mouse.down();
	assert.equal(await cursor(), "grabbing", "and grabs harder while dragging");
	await page.mouse.up();
	assert.equal(await cursor(), "grab");
});

test("vertical text alignment: top, middle and bottom from the panel", async () => {
	const b = await addBlock(400, 300, "Orders");
	const current = async () => (await els()).find((e) => e.id === b.id);
	const textY = () => page.evaluate((id) => parseFloat(document.querySelector(`.bd-block[data-id="${id}"] .bd-text tspan`).getAttribute("y")), b.id);
	assert.equal((await current()).style.textVAlign, "middle", "centered by default");
	const middle = await textY();
	await page.click('.bd-props .bd-seg-btn[title="Align text to the top"]');
	await frame();
	assert.equal((await current()).style.textVAlign, "top");
	const top = await textY();
	await page.click('.bd-props .bd-seg-btn[title="Align text to the bottom"]');
	await frame();
	assert.equal((await current()).style.textVAlign, "bottom");
	const bottom = await textY();
	assert.ok(top < middle && middle < bottom, `top ${top} < middle ${middle} < bottom ${bottom}`);
	assert.ok(top < 30 && bottom > 50, "the title really sits near the top and the bottom edge of the 80 unit block");
	await shot("16-title-bottom");
	// new blocks start with the alignment that was chosen last
	await page.click('.bd-props .bd-seg-btn[title="Align text to the top"]');
	const next = await addBlock(800, 300, "Next");
	assert.equal(next.style.textVAlign, "top");
	// the inline editor opens where the text is, so editing does not make it jump
	await page.evaluate((id) => window.bd.editor.textEditor.start(id), next.id);
	await frame();
	const where = await page.evaluate((id) => {
		const ed = window.bd.editor;
		const blk = ed.byId.get(id);
		const area = document.querySelector(".bd-text-editor.is-active").getBoundingClientRect();
		const svg = ed.svg.getBoundingClientRect();
		return { areaTop: area.top - svg.top, blockTop: ed.worldToScreen({ x: blk.x, y: blk.y }).y, zoom: ed.vp.zoom };
	}, next.id);
	assert.ok(Math.abs(where.areaTop - where.blockTop - 8 * where.zoom) < 2, `editor sits at the top inset: ${JSON.stringify(where)}`);
	await page.keyboard.press("Escape");
});

test("description: eye toggle in the panel and the right-click menu", async () => {
	const b = await addBlock(400, 300, "Orders service");
	const field = '.bd-props textarea[placeholder^="Optional details"]';
	await page.fill(field, "Handles checkout and refunds");
	await page.evaluate(() => document.activeElement.blur());
	await frame();
	const textOf = () => page.evaluate((id) => document.querySelector(`.bd-block[data-id="${id}"] .bd-text`)?.textContent ?? "", b.id);
	const current = async () => (await els()).find((e) => e.id === b.id);
	assert.equal((await current()).descriptionOpen, true, "shown by default");
	assert.match(await textOf(), /Handles checkout/);
	// panel: Hidden
	await page.click('.bd-props .bd-visibility-btn[title="Hide description on the block"]');
	await frame();
	assert.equal((await current()).descriptionOpen, false);
	assert.doesNotMatch(await textOf(), /Handles checkout/);
	assert.match(await textOf(), /Orders service/);
	assert.equal((await current()).description, "Handles checkout and refunds", "the text is kept");
	assert.equal(await page.inputValue(field), "Handles checkout and refunds", "and still editable in the panel");
	assert.equal(await page.locator('.bd-props .bd-visibility-btn[title="Show description on the block"][aria-pressed="false"]').count(), 1);
	await shot("14-description-hidden");
	// right-click menu offers the opposite action
	const c = await centerOf(b.id);
	await page.mouse.click(c.x, c.y, { button: "right" });
	const menus = await page.evaluate(() => window.bd.menus);
	assert.ok(menus[menus.length - 1].includes("Show description"));
	await page.evaluate(() => window.bd.clickMenu("Show description"));
	await frame();
	assert.equal((await current()).descriptionOpen, true);
	assert.match(await textOf(), /Handles checkout/);
	assert.equal(await page.locator('.bd-props .bd-visibility-btn[title="Hide description on the block"][aria-pressed="true"]').count(), 1);
	// one undo step per toggle
	await page.keyboard.press("Control+z");
	await frame();
	assert.equal((await current()).descriptionOpen, false);
	// a block without a description has nothing to hide, so the menu does not offer it
	const plain = await addBlock(700, 300, "Plain");
	const pc = await centerOf(plain.id);
	await page.mouse.click(pc.x, pc.y, { button: "right" });
	const plainMenu = (await page.evaluate(() => window.bd.menus)).at(-1);
	assert.ok(!plainMenu.some((t) => /description/i.test(t)));
	await page.keyboard.press("Escape");
});

test("side panel: show/hide is a small eye in the label row, and rows stay tidy", async () => {
	const b = await addBlock(400, 300, "Orders service");
	await page.evaluate((id) => window.bd.editor.updateElement(id, { description: "Handles checkout", comment: "Owned by payments" }), b.id);
	await frame();
	const box = (sel) => page.evaluate((sel) => {
		const el = document.querySelector(sel);
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) };
	}, sel);
	// no wide Hidden / Shown buttons any more
	const texts = await page.$$eval(".bd-props .bd-seg-btn", (els) => els.map((e) => e.textContent.trim()));
	assert.ok(!texts.includes("Hidden") && !texts.includes("Shown"), `old toggle buttons are gone (${texts.join(", ")})`);
	for (const key of ["description", "comment"]) {
		const section = `.bd-props .bd-section[data-section="${key}"]`;
		const label = await box(`${section} .bd-section-label`);
		const eye = await box(`${section} .bd-visibility-btn`);
		const field = await box(`${section} .bd-textarea`);
		assert.ok(eye.width <= 26 && eye.height <= 26, `${key}: the toggle is a small icon button (${eye.width}×${eye.height})`);
		assert.ok(eye.top >= label.top - 6 && eye.bottom <= label.bottom + 6, `${key}: the toggle shares the label's row`);
		assert.ok(eye.left > label.right, `${key}: and sits to its right`);
		assert.ok(field.top - label.bottom < 12, `${key}: the field follows the label directly, with no extra row (${field.top - label.bottom}px)`);
		// a description is shown by default, a comment starts collapsed
		assert.equal(await page.getAttribute(`${section} .bd-visibility-btn`, "aria-pressed"), key === "description" ? "true" : "false");
	}
	// the icon changes with the state, and a hidden field reads as switched off
	await page.click('.bd-props .bd-visibility-btn[title="Hide description on the block"]');
	await frame();
	assert.equal(await page.locator('.bd-props .bd-section[data-section="description"].is-off').count(), 1);
	assert.equal(await page.locator('.bd-props .bd-section[data-section="description"] .bd-visibility-btn.is-on').count(), 0);
	const opacity = await page.evaluate(() => getComputedStyle(document.querySelector('.bd-props [data-section="description"] .bd-textarea')).opacity);
	assert.ok(Number(opacity) < 1, "the hidden description's field is dimmed");
	assert.equal(await page.inputValue('.bd-props [data-section="description"] .bd-textarea'), "Handles checkout", "but it keeps its text and stays editable");
	// color rows: the custom picker is never alone on a row
	const rows = (title) =>
		page.evaluate((title) => {
			const sec = [...document.querySelectorAll(".bd-props .bd-section")].find((s) => s.querySelector(".bd-section-label")?.textContent === title);
			const tops = [...sec.querySelectorAll(".bd-swatch, .bd-color-input")].map((e) => Math.round(e.getBoundingClientRect().top));
			const counts = new Map();
			for (const t of tops) counts.set(t, (counts.get(t) ?? 0) + 1);
			return [...counts.values()];
		}, title);
	assert.deepEqual(await rows("Stroke"), [9], "stroke colors and the picker fit one row");
	assert.ok((await rows("Fill")).every((n) => n >= 2), "no lone swatch on the last fill row");
	// a few options read as one joined control
	assert.ok((await page.locator(".bd-props .bd-segmented.is-joined").count()) >= 4);
	await shot("18-side-panel");
});

test("presenting: clicking a comment badge shows or hides the comment, and the drawing is left alone", async () => {
	const ids = await page.evaluate(() => {
		const ed = window.bd.editor;
		const a = ed.makeBlock({ x: 40, y: 100, width: 160, height: 80 }, { title: "Web app", comment: "Owned by the web team" });
		const b = ed.makeBlock({ x: 400, y: 100, width: 160, height: 80 }, { title: "API", comment: "Rate limited", commentOpen: true });
		ed.insertBlocks([a, b]);
		const c = ed.connect(a.id, b.id);
		ed.updateElement(c.id, { label: "calls", comment: "gRPC over TLS" });
		ed.clearSelection();
		ed.zoomToFit({ animate: false });
		return { a: a.id, b: b.id, c: c.id };
	});
	await frame();
	const savedBefore = await page.evaluate(() => window.bd.serialize());
	await page.evaluate(() => window.bd.editor.presenter.start());
	await page.waitForTimeout(450);
	const callouts = () => page.locator(".bd-comment-callout").count();
	const clickBadge = async (selector) => {
		const box = await page.locator(selector).first().boundingBox();
		assert.ok(box, `badge ${selector} is visible`);
		await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		await frame();
	};
	// as authored: only the API block's comment is open
	assert.equal(await callouts(), 1);
	// block badge: closed -> open
	await clickBadge(`.bd-block[data-id="${ids.a}"] .bd-comment-badge`);
	assert.equal(await callouts(), 2, "the first click shows the comment");
	assert.equal(await page.locator(`.bd-block[data-id="${ids.a}"] .bd-comment-badge.is-open`).count(), 1);
	// the click was a comment toggle, not a spotlight
	assert.equal(await page.evaluate(() => window.bd.editor.traceRootId), null);
	await shot("13-presenting-comment");
	// block badge: open -> closed, and an authored-open comment can be hidden too
	await clickBadge(`.bd-block[data-id="${ids.a}"] .bd-comment-badge`);
	assert.equal(await callouts(), 1, "the second click hides it again");
	await clickBadge(`.bd-block[data-id="${ids.b}"] .bd-comment-badge`);
	assert.equal(await callouts(), 0, "an authored-open comment can be hidden while presenting");
	// connector badge works the same way
	await clickBadge(".bd-layer-labels .bd-comment-badge");
	assert.equal(await callouts(), 1, "connector comment shown");
	await clickBadge(".bd-layer-labels .bd-comment-badge");
	assert.equal(await callouts(), 0, "connector comment hidden");
	// the drawing itself never changed, so nothing was saved
	assert.equal(await page.evaluate(() => window.bd.serialize()), savedBefore);
	assert.equal(await page.evaluate((id) => window.bd.editor.byId.get(id).commentOpen, ids.b), true);
	// leaving the presentation restores the saved state, whatever was clicked
	await clickBadge(`.bd-block[data-id="${ids.a}"] .bd-comment-badge`);
	await page.keyboard.press("Escape");
	await frame();
	assert.equal(await page.locator(".bd-editor.bd-presenting").count(), 0);
	assert.equal(await callouts(), 1, "back to the authored state: only the API comment is open");
	assert.equal(await page.evaluate(() => window.bd.serialize()), savedBefore);
});

test("themed diagram screenshots (executive, futuristic)", async () => {
	await sampleChain();
	await page.evaluate(() => {
		const ed = window.bd.editor;
		const blocks = ed.getElements().filter((e) => e.type === "block");
		ed.updateElement(blocks[1].id, { tag: "Gateway · Kong" });
		ed.updateElement(blocks[2].id, { tag: "Service · Java", shape: "rounded" });
		ed.updateElement(blocks[3].id, { tag: "PostgreSQL", shape: "cylinder" });
		ed.applyTheme("executive");
		ed.zoomToFit({ animate: false });
	});
	await frame();
	await shot("10-theme-executive");
	await page.evaluate(() => {
		const ed = window.bd.editor;
		ed.applyTheme("futuristic");
		for (const c of ed.getElements().filter((e) => e.type === "connector")) ed.updateElement(c.id, { style: { ...c.style, flow: true } });
	});
	await frame();
	await shot("11-theme-futuristic");
	await page.evaluate(() => window.bd.editor.applyTheme("minimal"));
	await frame();
	await shot("12-theme-minimal");
	const svg = await page.evaluate(() => window.bd.svg());
	assert.ok(svg.includes("linearGradient") === false, "minimal is flat");
	assert.equal(errors.length, 0, errors.join("\n"));
});

test("double-tap on a touch screen adds a block", async () => {
	const touch = await offline(await browser.newContext({ viewport: { width: 900, height: 700 }, hasTouch: true, isMobile: true }));
	const tp = await touch.newPage();
	try {
		await tp.goto(url);
		await tp.waitForFunction(() => !!window.bd);
		await tp.touchscreen.tap(450, 350);
		await tp.waitForTimeout(80);
		await tp.touchscreen.tap(452, 351);
		await tp.waitForTimeout(150);
		const n = await tp.evaluate(() => window.bd.editor.getElements().length);
		assert.equal(n, 1, "one block, not two (native dblclick must not double up)");
		assert.equal(await tp.evaluate(() => window.bd.editor.editingId !== null), true);
	} finally {
		await touch.close();
	}
});

test("tablet mode's touch guard keeps a stroke's touchmove events in the drawing, except from the screen edge", async () => {
	const touch = await offline(await browser.newContext({ viewport: { width: 900, height: 700 }, hasTouch: true, isMobile: true }));
	const tp = await touch.newPage();
	try {
		await tp.goto(url);
		await tp.waitForFunction(() => !!window.bd);
		const id = await tp.evaluate(() => {
			const ed = window.bd.editor;
			const b = ed.makeBlock({ x: 200, y: 200, width: 140, height: 80 }, { title: "Touch" });
			ed.insertBlocks([b]);
			ed.setSelection([]);
			// What reaches the window, where Obsidian listens for its swipe gestures.
			window.seen = [];
			for (const type of ["touchstart", "touchmove", "touchend"]) window.addEventListener(type, (e) => window.seen.push(e.type));
			return b.id;
		});
		const cdp = await touch.newCDPSession(tp);
		const stroke = async (from, to) => {
			await tp.evaluate(() => (window.seen.length = 0));
			await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y, id: 1 }] });
			for (let i = 1; i <= 8; i++) {
				const p = { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 };
				await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...p, id: 1 }] });
			}
			await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await tp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
			return tp.evaluate(() => [...new Set(window.seen)].sort().join(" "));
		};
		const blockAt = () => tp.evaluate((id) => {
			const b = window.bd.editor.byId.get(id);
			return window.bd.editor.worldToScreen({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
		}, id);

		await tp.evaluate(() => window.bd.setTouchGuard(true));
		// On empty canvas (a stroke that starts on a block's text loses its touchend anyway: the text is redrawn while it moves).
		assert.equal(await stroke({ x: 450, y: 600 }, { x: 700, y: 600 }), "touchend touchstart", "touchstart and touchend still reach the page, touchmove does not");
		const before = await blockAt();
		assert.ok(!(await stroke(before, { x: before.x + 200, y: before.y })).includes("touchmove"), "moving a block keeps its touchmove events in the drawing too");
		const after = await blockAt();
		assert.ok(after.x - before.x >= 180, `the drawing still gets the stroke: the block moved by ${after.x - before.x}px`);

		assert.equal(await stroke({ x: 5, y: 600 }, { x: 300, y: 600 }), "touchend touchmove touchstart", "a stroke from the left edge reaches the page");
		assert.equal(await stroke({ x: 895, y: 600 }, { x: 600, y: 600 }), "touchend touchmove touchstart", "so does one from the right edge");

		await tp.evaluate(() => window.bd.setTouchGuard(false));
		assert.equal(await stroke({ x: 450, y: 600 }, { x: 700, y: 600 }), "touchend touchmove touchstart", "without the guard everything reaches the page");
	} finally {
		await touch.close();
	}
});

/** Three blocks in a row, A linked to C; nothing selected. The link crosses B's middle, where it wins over B. */
async function threeInARow() {
	return page.evaluate(() => {
		const ed = window.bd.editor;
		const make = (x, title) => ed.makeBlock({ x, y: 200, width: 120, height: 60 }, { title });
		const [a, b, c] = [make(100, "A"), make(300, "B"), make(500, "C")];
		ed.insertBlocks([a, b, c]);
		const link = ed.connect(a.id, c.id);
		ed.setSelection([]);
		return { a: a.id, b: b.id, c: c.id, link: link.id };
	});
}

/** Below the middle of a block, away from the link that crosses it. */
const lowerHalf = async (id) => {
	const c = await centerOf(id);
	return { x: c.x, y: c.y + 20 };
};

/** A pen stroke through CDP: `button` "left" is the tip, "right" the barrel button held down. */
async function penStroke(cdp, from, to, button, opts = {}) {
	const buttons = button === "right" ? 2 : 1;
	const send = (type, p, b) => cdp.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button, buttons: b, pointerType: "pen", clickCount: type === "mouseMoved" ? 0 : 1 });
	await send("mousePressed", from, buttons);
	for (let i = 1; i <= 8; i++) await send("mouseMoved", { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }, buttons);
	if (opts.beforeLift) await opts.beforeLift();
	await send("mouseReleased", to, 0);
	await frame();
}

test("tablet mode: holding the pen's button erases what the pen draws over, in one undo step, without a menu", async () => {
	await page.evaluate(() => window.bd.editor.setOptions({ tablet: true }));
	const ids = await threeInARow();
	const cdp = await page.context().newCDPSession(page);
	const menus = await page.evaluate(() => window.bd.menus.length);
	await penStroke(cdp, await lowerHalf(ids.a), await lowerHalf(ids.b), "right", {
		beforeLift: async () => {
			await frame();
			assert.equal((await els()).length, 4, "nothing is deleted before the pen lifts");
			// A and B are marked, and so is the link, which goes with A
			assert.equal(await page.locator(".bd-erase-mark").count(), 2);
			assert.equal(await page.locator(".bd-erase-mark-line").count(), 1);
			await shot("ui-erase-marks");
		},
	});
	assert.deepEqual((await els()).map((e) => e.id), [ids.c], "A, B and A's link are erased; C stays");
	assert.equal(await page.evaluate(() => window.bd.menus.length), menus, "the pen's button opened no menu");
	assert.equal(await page.locator(".bd-erase-mark").count(), 0);
	await page.keyboard.press("Control+z");
	await frame();
	assert.equal((await els()).length, 4, "one undo brings everything back");
});

test("tablet mode: the pen's tip draws as before, and without tablet mode the pen's button is a right click", async () => {
	const ids = await threeInARow();
	const cdp = await page.context().newCDPSession(page);
	const menus = await page.evaluate(() => window.bd.menus.length);
	const c = await centerOf(ids.c);
	// tablet mode off: the barrel button opens the context menu and erases nothing
	await penStroke(cdp, await lowerHalf(ids.a), await lowerHalf(ids.b), "right");
	assert.equal((await els()).length, 4, "nothing is erased without tablet mode");
	assert.equal(await page.evaluate(() => window.bd.menus.length), menus + 1, "the context menu opened, as with a right click");
	await page.keyboard.press("Escape");
	await page.evaluate(() => document.querySelector(".harness-menu")?.remove());
	// tablet mode on: the tip still moves a block
	await page.evaluate(() => window.bd.editor.setOptions({ tablet: true }));
	await penStroke(cdp, c, { x: c.x, y: c.y + 120 }, "left");
	const moved = await page.evaluate((id) => window.bd.editor.byId.get(id).y, ids.c);
	assert.equal(moved, 320, "the pen's tip dragged block C down");
	assert.equal((await els()).length, 4);
});

test("tablet mode: the pen's button erases nothing while presenting", async () => {
	await page.evaluate(() => window.bd.editor.setOptions({ tablet: true }));
	const ids = await threeInARow();
	const before = await page.evaluate(() => window.bd.serialize());
	await page.evaluate(() => window.bd.editor.presenter.start());
	await page.waitForTimeout(300);
	const cdp = await page.context().newCDPSession(page);
	await penStroke(cdp, await lowerHalf(ids.a), await lowerHalf(ids.b), "right");
	assert.equal(await page.evaluate(() => window.bd.serialize()), before, "the drawing is unchanged");
	await page.keyboard.press("Escape");
});

test("tablet mode: a pen's eraser end erases too", async () => {
	await page.evaluate(() => window.bd.editor.setOptions({ tablet: true }));
	const ids = await threeInARow();
	const b = await lowerHalf(ids.b);
	// CDP cannot press the eraser button (32), so the events are made in the page.
	await page.evaluate((p) => {
		const svg = window.bd.editor.svg;
		const fire = (type, x, buttons) =>
			svg.dispatchEvent(new PointerEvent(type, { pointerType: "pen", pointerId: 9, button: type === "pointermove" ? -1 : 5, buttons, clientX: x, clientY: p.y, bubbles: true, cancelable: true }));
		fire("pointerdown", p.x - 20, 32);
		fire("pointermove", p.x + 20, 32);
		fire("pointerup", p.x + 20, 0);
	}, b);
	await frame();
	assert.deepEqual((await els()).map((e) => e.id).sort(), [ids.a, ids.c, ids.link].sort(), "only B is erased");
});

test("the Eraser tool (E) erases blocks and links a drag passes over, but never frames", async () => {
	const ids = await page.evaluate(() => {
		const ed = window.bd.editor;
		const frame = ed.addFrame({ x: 80, y: 80, width: 400, height: 300 });
		const inside = ed.makeBlock({ x: 120, y: 140, width: 120, height: 60 }, { title: "Inside" });
		const outside = ed.makeBlock({ x: 600, y: 300, width: 120, height: 60 }, { title: "Outside" });
		ed.insertBlocks([inside, outside]);
		ed.setSelection([]);
		return { frame: frame.id, inside: inside.id, outside: outside.id };
	});
	await page.keyboard.press("e");
	await frame();
	assert.equal(await page.evaluate(() => window.bd.editor.tool), "erase");
	assert.equal(await page.locator('.bd-tool[data-tool="erase"].is-active').count(), 1, "the toolbar shows the Eraser as the active tool");
	// from inside the frame, across its right border, to the block outside it
	const start = await toScreen({ x: 300, y: 330 });
	await drag(start, await centerOf(ids.outside));
	const left = (await els()).map((e) => e.id);
	assert.ok(!left.includes(ids.outside), "the block the drag reached is erased");
	assert.ok(left.includes(ids.frame) && left.includes(ids.inside), "the frame it crossed and the block inside it stay");
	assert.equal(await page.evaluate(() => window.bd.editor.tool), "erase", "the Eraser stays on for the next stroke");
	// Escape during a stroke keeps everything
	const inside = await centerOf(ids.inside);
	await page.mouse.move(inside.x - 40, inside.y);
	await page.mouse.down();
	await page.mouse.move(inside.x + 40, inside.y, { steps: 4 });
	assert.equal(await page.locator(".bd-erase-mark").count(), 1, "the block is marked");
	await page.keyboard.press("Escape");
	await page.mouse.up();
	await frame();
	assert.ok((await els()).some((e) => e.id === ids.inside), "Escape cancelled the stroke");
	assert.equal(await page.locator(".bd-erase-mark").count(), 0);
});

test("tablet mode with fingers that pan: a finger drag moves the drawing, a tap selects, the pen still draws", async () => {
	const touch = await offline(await browser.newContext({ viewport: { width: 900, height: 700 }, hasTouch: true, isMobile: true }));
	const tp = await touch.newPage();
	try {
		await tp.goto(url);
		await tp.waitForFunction(() => !!window.bd);
		const id = await tp.evaluate(() => {
			const ed = window.bd.editor;
			ed.setOptions({ tablet: true, fingerAction: "pan" });
			const b = ed.makeBlock({ x: 200, y: 200, width: 140, height: 80 }, { title: "Finger" });
			ed.insertBlocks([b]);
			ed.setSelection([]);
			return b.id;
		});
		const cdp = await touch.newCDPSession(tp);
		const touchStroke = async (from, to) => {
			await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...from, id: 1 }] });
			for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8, id: 1 }] });
			await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await tp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
		};
		const state = () => tp.evaluate((id) => ({ vp: { ...window.bd.editor.vp }, block: { ...window.bd.editor.byId.get(id) }, sel: [...window.bd.editor.selection] }), id);
		const center = () => tp.evaluate((id) => {
			const b = window.bd.editor.byId.get(id);
			return window.bd.editor.worldToScreen({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
		}, id);
		const before = await state();
		const c = await center();
		await touchStroke(c, { x: c.x + 150, y: c.y + 60 });
		const after = await state();
		assert.equal(after.vp.x - before.vp.x, 150, "the finger moved the drawing");
		assert.equal(after.vp.y - before.vp.y, 60);
		assert.equal(after.block.x, before.block.x, "the block under the finger did not move");
		assert.deepEqual(after.sel, [], "and nothing was selected");
		const c2 = await center();
		await touchStroke(c2, c2);
		assert.deepEqual((await state()).sel, [id], "a tap selects the block");
		await penStroke(cdp, c2, { x: c2.x, y: c2.y + 100 }, "left");
		assert.equal((await state()).block.y, before.block.y + 100, "the pen still drags the block");
	} finally {
		await touch.close();
	}
});

test("tablet mode: a hand resting on the screen while the pen draws is ignored", async () => {
	const touch = await offline(await browser.newContext({ viewport: { width: 900, height: 700 }, hasTouch: true, isMobile: true }));
	const tp = await touch.newPage();
	try {
		await tp.goto(url);
		await tp.waitForFunction(() => !!window.bd);
		const ids = await tp.evaluate(() => {
			const ed = window.bd.editor;
			ed.setOptions({ tablet: true });
			const palm = ed.makeBlock({ x: 500, y: 400, width: 160, height: 100 }, { title: "Under the hand" });
			const drawn = ed.makeBlock({ x: 100, y: 100, width: 120, height: 60 }, { title: "Drawn" });
			ed.insertBlocks([palm, drawn]);
			ed.setSelection([]);
			return { palm: palm.id, drawn: drawn.id };
		});
		const cdp = await touch.newCDPSession(tp);
		const pos = (id) => tp.evaluate((id) => ({ x: window.bd.editor.byId.get(id).x, y: window.bd.editor.byId.get(id).y }), id);
		const screenOf = (id) => tp.evaluate((id) => {
			const b = window.bd.editor.byId.get(id);
			return window.bd.editor.worldToScreen({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
		}, id);
		const palmAt = await screenOf(ids.palm);
		const palmStart = await pos(ids.palm);
		// the hand lands first and slides a little, dragging the block under it
		await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...palmAt, id: 1 }] });
		for (let i = 1; i <= 4; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: palmAt.x + 10 * i, y: palmAt.y, id: 1 }] });
		assert.notDeepEqual(await pos(ids.palm), palmStart, "the hand dragged the block (it was not known to be a hand yet)");
		// then the pen comes down and drags another block, while the hand keeps sliding
		const drawnAt = await screenOf(ids.drawn);
		const send = (type, p, buttons) => cdp.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", buttons, pointerType: "pen", clickCount: type === "mouseMoved" ? 0 : 1 });
		await send("mousePressed", drawnAt, 1);
		assert.deepEqual(await pos(ids.palm), palmStart, "when the pen comes down, what the hand did is undone");
		for (let i = 1; i <= 4; i++) {
			await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: palmAt.x + 40 + 10 * i, y: palmAt.y + 5 * i, id: 1 }] });
			await send("mouseMoved", { x: drawnAt.x, y: drawnAt.y + 20 * i }, 1);
		}
		// a second finger landing while the pen is down is the hand too: no pinch zoom
		const zoom = await tp.evaluate(() => window.bd.editor.vp.zoom);
		await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: palmAt.x + 80, y: palmAt.y + 20, id: 1 }, { x: palmAt.x + 160, y: palmAt.y + 60, id: 2 }] });
		await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: palmAt.x + 60, y: palmAt.y, id: 1 }, { x: palmAt.x + 220, y: palmAt.y + 120, id: 2 }] });
		await send("mouseReleased", { x: drawnAt.x, y: drawnAt.y + 80 }, 0);
		await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await tp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
		assert.deepEqual(await pos(ids.palm), palmStart, "the block under the hand stays where it was");
		assert.equal((await pos(ids.drawn)).y, 180, "the pen dragged its block");
		assert.equal(await tp.evaluate(() => window.bd.editor.vp.zoom), zoom, "the hand did not zoom");
	} finally {
		await touch.close();
	}
});

test("tablet mode: a toolbar button hides and shows the properties panel; without tablet mode it is not there", async () => {
	const b = await addBlock(300, 250, "Props");
	await page.evaluate((id) => window.bd.editor.setSelection([id]), b.id);
	await frame();
	const btn = page.locator('.bd-toolbar .bd-btn[aria-label="Properties panel"]');
	assert.equal(await btn.isVisible(), false, "no button without tablet mode");
	assert.equal(await page.isVisible(".bd-props.is-visible"), true, "the panel opens with the selection, as before");
	await page.evaluate(() => window.bd.editor.setOptions({ tablet: true }));
	await frame();
	assert.equal(await btn.isVisible(), true);
	assert.equal(await page.isVisible(".bd-props.is-visible"), true, "tablet mode alone changes nothing");
	await btn.click();
	await frame();
	assert.equal(await page.isVisible(".bd-props.is-visible"), false, "the button hides the panel");
	assert.deepEqual(await sel(), [b.id], "the selection stays");
	await btn.click();
	await frame();
	assert.equal(await page.isVisible(".bd-props.is-visible"), true, "and shows it again");
	await btn.click();
	await page.evaluate(() => window.bd.editor.setOptions({ tablet: false }));
	await frame();
	assert.equal(await page.isVisible(".bd-props.is-visible"), true, "turning tablet mode off shows the panel as before");
	assert.equal(await btn.isVisible(), false);
});

/** A paste event with the given clipboard parts, the way the browser sends one. */
async function pasteEvent(parts) {
	await page.evaluate((parts) => {
		const ed = window.bd.editor;
		ed.root.focus();
		const data = new DataTransfer();
		if (parts.text) data.setData("text/plain", parts.text);
		if (parts.html) data.setData("text/html", parts.html);
		if (parts.png) {
			const bytes = Uint8Array.from(atob(parts.png), (c) => c.charCodeAt(0));
			data.items.add(new File([bytes], "shot.png", { type: "image/png" }));
		}
		ed.root.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	}, parts);
	await page.waitForTimeout(150);
	await frame();
}

const PNG_2X2 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVQIW2P8z8Dwn4GBgYGJAQoAHhgCAh6X4CYAAAAASUVORK5CYII=";

test("pasting a spreadsheet's table, tab-separated text or a Markdown table makes a table block", async () => {
	await pasteEvent({
		text: "Item\tQty\nApple\t3\nPear\t12",
		html: "<table><tr><th>Item</th><th>Qty</th></tr><tr><td>Apple</td><td>3</td></tr><tr><td>Pear</td><td colspan=1>12</td></tr></table>",
		png: PNG_2X2,
	});
	let list = await els();
	assert.equal(list.length, 1, "one block, though the clipboard also holds a picture of the cells");
	assert.deepEqual(list[0].table, [["Item", "Qty"], ["Apple", "3"], ["Pear", "12"]]);
	assert.equal(list[0].image, undefined);
	assert.equal(await page.locator(".bd-table").count(), 1);
	assert.ok((await page.locator(".bd-table-text tspan").allTextContents()).includes("Pear"));
	assert.deepEqual(await sel(), [list[0].id], "the new table is selected");
	await pasteEvent({ text: "a\tb\nc\td" });
	await pasteEvent({ text: "| H1 | H2 |\n| --- | --- |\n| x | y |" });
	list = await els();
	assert.deepEqual(list.map((e) => e.table?.[0]), [["Item", "Qty"], ["a", "b"], ["H1", "H2"]]);
	await page.keyboard.press("Control+z");
	assert.equal((await els()).length, 2, "one undo removes the last paste");
	// survives a save and load
	const text = await page.evaluate(() => window.bd.serialize());
	await page.evaluate((t) => window.bd.load(t), text);
	await frame();
	assert.equal(await page.locator(".bd-table").count(), 2);
});

test("pasting a picture makes a picture block that keeps its proportions; plain text and our own copies paste as before", async () => {
	await pasteEvent({ png: PNG_2X2 });
	await page.waitForFunction(() => window.bd.editor.getElements().length === 1);
	let list = await els();
	assert.match(list[0].image, /^data:image\/png;base64,/);
	assert.equal(list[0].width, list[0].height, "a square picture stays square");
	assert.equal(await page.locator(".bd-image").count(), 1);
	// resizing a corner keeps the ratio
	await page.evaluate((id) => window.bd.editor.setSelection([id]), list[0].id);
	await frame();
	const corner = await page.evaluate((id) => {
		const ed = window.bd.editor;
		const b = ed.byId.get(id);
		return ed.worldToScreen({ x: b.x + b.width + 4, y: b.y + b.height + 4 });
	}, list[0].id);
	await drag(corner, { x: corner.x + 60, y: corner.y + 10 });
	list = await els();
	assert.equal(list[0].width, list[0].height, "the ratio is kept");
	// plain text still becomes a block with that title
	await pasteEvent({ text: "Hello there" });
	list = await els();
	assert.equal(list.length, 2);
	assert.equal(list[1].title, "Hello there");
	assert.equal(list[1].table, undefined);
	// copy and paste of the picture block carries the picture
	await page.evaluate((id) => window.bd.editor.setSelection([id]), list[0].id);
	const payload = await page.evaluate((id) => window.bd.editor.clipboard.copySelectionText(), list[0].id);
	await pasteEvent({ text: payload });
	list = await els();
	assert.equal(list.length, 3);
	assert.equal(list[2].image, list[0].image);
	// a bad picture is refused with a notice
	const notices = await page.evaluate(() => window.bd.notices.length);
	await page.evaluate(() => {
		const data = new DataTransfer();
		data.items.add(new File([new Uint8Array([1, 2, 3])], "x.png", { type: "image/png" }));
		window.bd.editor.root.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	});
	await page.waitForTimeout(200);
	assert.equal((await els()).length, 3);
	assert.equal(await page.evaluate(() => window.bd.notices.length), notices + 1);
});

test("double-clicking a table edits its cells; rows and columns can be added and removed, in one undo step", async () => {
	await pasteEvent({ text: "Item\tQty\nApple\t3" });
	const [t] = await els();
	const c = await centerOf(t.id);
	await page.mouse.dblclick(c.x, c.y);
	await frame();
	assert.equal(await page.locator(".bd-table-editor.is-active .bd-table-cell").count(), 4);
	assert.equal(await page.evaluate(() => document.activeElement.value), "Item", "the first cell has the cursor");
	await page.keyboard.type("Fruit");
	await page.keyboard.press("Tab");
	await page.keyboard.press("Enter"); // down to "3"
	await page.keyboard.type("30");
	await page.click('.bd-table-editor-bar [aria-label="Add a row below"]');
	await page.keyboard.type("Pear");
	await page.click('.bd-table-editor-bar [aria-label="Add a column to the right"]');
	await page.keyboard.type("ripe");
	assert.equal((await els())[0].table.length, 2, "nothing is saved while editing");
	await page.keyboard.press("Escape");
	await frame();
	let now = (await els())[0];
	assert.deepEqual(now.table, [["Fruit", "Qty", ""], ["Apple", "30", ""], ["", "Pear", "ripe"]]);
	assert.ok(now.height > t.height && now.width > t.width, "the block grew with its new row and column");
	assert.equal(await page.locator(".bd-table-editor.is-active").count(), 0);
	await page.keyboard.press("Control+z");
	assert.deepEqual((await els())[0].table, [["Item", "Qty"], ["Apple", "3"]], "one undo takes all of it back");
	// clicking the canvas saves too; removing works
	await page.mouse.dblclick(c.x, c.y);
	await page.click('.bd-table-editor-bar [aria-label="Remove this column"]');
	await page.mouse.click(900, 600);
	await page.waitForTimeout(50);
	await frame();
	now = (await els())[0];
	assert.deepEqual(now.table, [["Qty"], ["3"]]);
	// an ordinary block still edits its title
	const b = await addBlock(700, 200, "Plain");
	assert.equal(b.title, "Plain");
});

test("find (Ctrl+F) walks through blocks, frames and links that match, and brings each into view", async () => {
	const ids = await page.evaluate(() => {
		const ed = window.bd.editor;
		const mk = (x, title, extra = {}) => ed.makeBlock({ x, y: 100, width: 140, height: 70 }, { title, ...extra });
		const a = mk(0, "Orders API", { tag: "Java" });
		const b = mk(3000, "Billing", { description: "charges orders" });
		const c = mk(6000, "Cache");
		ed.insertBlocks([a, b, c]);
		const link = ed.connect(a.id, c.id);
		ed.updateElement(link.id, { label: "ORDERS topic" });
		ed.setSelection([]);
		return { a: a.id, b: b.id, c: c.id, link: link.id };
	});
	await page.keyboard.press("Control+f");
	assert.equal(await page.locator(".bd-find.is-open").count(), 1);
	await page.keyboard.type("orders");
	await frame();
	assert.equal(await page.textContent(".bd-find-count"), "1 of 3");
	assert.deepEqual(await sel(), [ids.a]);
	await page.keyboard.press("Enter");
	assert.equal(await page.textContent(".bd-find-count"), "2 of 3");
	assert.deepEqual(await sel(), [ids.b], "a description matches too");
	await page.waitForTimeout(500);
	const bScreen = await centerOf(ids.b);
	assert.ok(bScreen.x > 0 && bScreen.x < 1280 && bScreen.y > 0 && bScreen.y < 800, "the match was brought into view");
	await page.keyboard.press("Enter");
	assert.deepEqual(await sel(), [ids.link], "and a link's label");
	await page.keyboard.press("Shift+Enter");
	assert.deepEqual(await sel(), [ids.b]);
	await page.fill(".bd-find-input", "zzz");
	assert.equal(await page.textContent(".bd-find-count"), "No matches");
	await page.keyboard.press("Escape");
	assert.equal(await page.locator(".bd-find.is-open").count(), 0);
	assert.equal(await page.evaluate(() => document.activeElement === window.bd.editor.root), true, "the keyboard is back on the canvas");
	assert.equal((await els()).length, 4, "finding changes nothing");
});

test("alignment guides appear while a dragged block lines up with another, and never move it", async () => {
	const ids = await page.evaluate(() => {
		const ed = window.bd.editor;
		const a = ed.makeBlock({ x: 100, y: 100, width: 160, height: 80 }, { title: "A" });
		const b = ed.makeBlock({ x: 400, y: 300, width: 160, height: 80 }, { title: "B" });
		ed.insertBlocks([a, b]);
		ed.setSelection([]);
		return { a: a.id, b: b.id };
	});
	const from = await centerOf(ids.b);
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x + 40, from.y - 100, { steps: 4 });
	await frame();
	assert.equal(await page.locator(".bd-align-guide").count(), 0, "no guide while nothing lines up");
	await page.mouse.move(from.x + 40, from.y - 200, { steps: 4 }); // same top, middle and bottom as A
	await frame();
	assert.equal(await page.locator(".bd-align-guide").count(), 3);
	await page.mouse.up();
	await frame();
	assert.equal(await page.locator(".bd-align-guide").count(), 0, "guides go when the drag ends");
	const b = (await els()).find((e) => e.id === ids.b);
	assert.deepEqual([b.x, b.y], [440, 100], "the block is where the grid put it");
});

test("an image file dropped on the canvas becomes a picture there", async () => {
	await page.evaluate((png) => {
		const ed = window.bd.editor;
		const data = new DataTransfer();
		const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
		data.items.add(new File([bytes], "logo.png", { type: "image/png" }));
		data.items.add(new File(["hello"], "notes.txt", { type: "text/plain" }));
		const r = ed.svg.getBoundingClientRect();
		ed.root.dispatchEvent(new DragEvent("drop", { dataTransfer: data, clientX: r.left + 600, clientY: r.top + 400, bubbles: true, cancelable: true }));
	}, PNG_2X2);
	await page.waitForFunction(() => window.bd.editor.getElements().length === 1);
	const [pic] = await els();
	assert.match(pic.image, /^data:image\/png/);
	const at = await centerOf(pic.id);
	assert.ok(Math.abs(at.x - 600) <= 20 && Math.abs(at.y - 400) <= 20, "it lands where it was dropped");
});

test("presenting shows a frame's description as notes, a timer, and B blanks the screen", async () => {
	await page.evaluate(() => {
		const ed = window.bd.editor;
		const f = ed.addFrame({ x: 0, y: 0, width: 500, height: 300 });
		ed.updateElement(f.id, { description: "Start with the customer's request." });
		ed.insertBlocks([ed.makeBlock({ x: 60, y: 80, width: 160, height: 80 }, { title: "Shop" })]);
		ed.presenter.start();
	});
	await page.waitForTimeout(400);
	assert.equal(await page.textContent(".bd-present-notes.is-visible"), "Start with the customer's request.");
	assert.match(await page.textContent(".bd-present-counter"), /^1 \/ 1 · 0:0\d$/);
	await page.waitForTimeout(1200);
	assert.match(await page.textContent(".bd-present-counter"), /· 0:0[1-9]$/, "the clock runs");
	await page.keyboard.press("n");
	assert.equal(await page.isVisible(".bd-present-notes"), false, "N hides the notes");
	await page.keyboard.press("n");
	assert.equal(await page.isVisible(".bd-present-notes"), true);
	await page.keyboard.press("b");
	assert.equal(await page.isVisible(".bd-canvas"), false, "B blanks the screen");
	await page.keyboard.press("b");
	assert.equal(await page.isVisible(".bd-canvas"), true);
	await page.keyboard.press("Escape");
	assert.equal(await page.locator(".bd-blank, .bd-notes-off, .bd-present-notes").count(), 0, "nothing is left behind");
});

test("L lays blocks out along their links as one undo step; Shift+L flows down", async () => {
	const ids = await page.evaluate(() => {
		const ed = window.bd.editor;
		const mk = (x, y, title) => ed.makeBlock({ x, y, width: 160, height: 80 }, { title });
		const [a, b, c, d] = [mk(600, 400, "A"), mk(100, 100, "B"), mk(100, 400, "C"), mk(600, 100, "D")];
		ed.insertBlocks([a, b, c, d]);
		ed.connect(a.id, b.id);
		ed.connect(b.id, c.id);
		ed.connect(a.id, d.id);
		ed.clearSelection();
		return { a: a.id, b: b.id, c: c.id, d: d.id };
	});
	const before = await els();
	await page.keyboard.press("l");
	const at = async () => Object.fromEntries((await els()).filter((e) => e.type === "block").map((e) => [e.title, e]));
	let p = await at();
	assert.ok(p.A.x < p.B.x && p.B.x < p.C.x, "each step of the flow is further right");
	assert.equal(p.B.x, p.D.x, "blocks on the same layer line up");
	assert.ok(Math.abs(p.B.y - p.D.y) >= 80, "and do not overlap");
	await page.keyboard.press("Shift+L");
	p = await at();
	assert.ok(p.A.y < p.B.y && p.B.y < p.C.y, "Shift+L flows downwards");
	await page.keyboard.press("Control+z");
	await page.keyboard.press("Control+z");
	assert.deepEqual(await els(), before, "two undos restore the drawing");
});

test("the graph panel shows the critical path, loops and unlinked blocks, and highlights them", async () => {
	await page.evaluate(() => {
		const ed = window.bd.editor;
		const mk = (x, y, title) => ed.makeBlock({ x, y, width: 160, height: 80 }, { title });
		const [a, b, c, lone] = [mk(0, 0, "Gateway"), mk(300, 0, "Orders"), mk(600, 0, "Billing"), mk(0, 300, "Legacy")];
		ed.insertBlocks([a, b, c, lone]);
		ed.connect(a.id, b.id);
		ed.connect(b.id, c.id);
		ed.connect(c.id, b.id);
		ed.clearSelection();
	});
	await page.keyboard.press("Shift+G");
	assert.equal(await page.locator(".bd-graph-panel.is-open").count(), 1);
	assert.match(await page.textContent(".bd-graph-stats"), /^4 blocks · 3 links · 2 groups/);
	const item = (label) => page.locator(".bd-graph-item", { hasText: label }).first();
	assert.match(await item("Loop 1").textContent(), /Orders ↔ Billing/);
	assert.match(await item("Unlinked blocks").textContent(), /Legacy/);
	await item("Critical path").click();
	await frame();
	assert.equal(await page.locator(".bd-svg.bd-tracing").count(), 1, "the path is highlighted on the canvas");
	assert.match(await page.textContent(".bd-hint"), /^Critical path/);
	await page.keyboard.press("Escape");
	await frame();
	assert.equal(await page.locator(".bd-svg.bd-tracing").count(), 0, "Esc clears the highlight");
	const before = await els();
	await page.locator(".bd-graph-button", { hasText: "Top to bottom" }).click();
	assert.notDeepEqual(await els(), before, "the panel's layout buttons arrange the drawing");
	await page.keyboard.press("Shift+G");
	assert.equal(await page.locator(".bd-graph-panel.is-open").count(), 0);
});

test("block properties: add, edit and remove them in the side panel, with names other objects of the type use offered", async () => {
	const ids = await page.evaluate(() => {
		const ed = window.bd.editor;
		const a = ed.makeBlock({ x: 100, y: 100, width: 160, height: 80 }, { title: "Orders", tag: "Service" });
		const b = ed.makeBlock({ x: 400, y: 100, width: 160, height: 80 }, { title: "Auth", tag: "Service" });
		ed.insertBlocks([a, b]);
		ed.setSelection([a.id]);
		return { a: a.id, b: b.id };
	});
	await frame();
	await page.click(".bd-property-add");
	await page.fill(".bd-property-name", "owner");
	await page.keyboard.press("Tab");
	await page.keyboard.type("Payments");
	await page.keyboard.press("Enter");
	await frame();
	const props = async (id) => (await els()).find((e) => e.id === id).properties;
	assert.deepEqual(await props(ids.a), [["owner", "Payments"]]);
	await page.evaluate((id) => window.bd.editor.setSelection([id]), ids.b);
	await frame();
	assert.equal(await page.textContent(".bd-property-suggest"), "+ owner", "the type's other property names are offered");
	await page.click(".bd-property-suggest");
	await frame();
	assert.deepEqual(await props(ids.b), [["owner", ""]]);
	await page.click(".bd-property-row .bd-btn");
	await frame();
	assert.equal(await props(ids.b), undefined, "removing the last property removes the field");
});

test("the ontology panel lists object and link types and data-quality issues, and selects what a row stands for", async () => {
	const ids = await page.evaluate(() => {
		const ed = window.bd.editor;
		const mk = (x, title, tag, properties) => ed.makeBlock({ x, y: 100, width: 160, height: 80 }, { title, tag, ...(properties ? { properties } : {}) });
		const a = mk(0, "Orders", "Service", [["owner", "Payments"]]);
		const b = mk(300, "Auth", "Service");
		const db = mk(600, "Orders DB", "Database");
		ed.insertBlocks([a, b, db]);
		ed.connect(a.id, db.id);
		ed.connect(b.id, db.id);
		ed.clearSelection();
		return { a: a.id, b: b.id, db: db.id };
	});
	await page.keyboard.press("Shift+O");
	assert.equal(await page.locator(".bd-ontology-panel.is-open").count(), 1);
	assert.deepEqual(await page.locator(".bd-ontology-stat-value").allTextContents(), ["2", "1", "50%"]);
	assert.deepEqual(await page.locator(".bd-ontology-type-head .bd-graph-label").allTextContents(), ["Service", "Database"]);
	assert.match(await page.textContent(".bd-ontology-link"), /Service\s*links to →\s*Database\s*2 links/);
	await page.locator(".bd-ontology-type-head", { hasText: "Service" }).click();
	assert.deepEqual((await page.evaluate(() => [...window.bd.editor.selection])).sort(), [ids.a, ids.b].sort(), "a type row selects its objects");
	await page.locator(".bd-graph-item.is-warning", { hasText: "lacks “owner”" }).click();
	assert.deepEqual(await page.evaluate(() => [...window.bd.editor.selection]), [ids.b], "an issue row selects what to fix");
	await page.fill(".bd-ontology-filter", "data");
	assert.deepEqual(await page.locator(".bd-ontology-type-head .bd-graph-label").allTextContents(), ["Database"], "the filter narrows the lists");
	await page.keyboard.press("Escape");
	assert.equal(await page.locator(".bd-ontology-panel.is-open").count(), 0);
});

test("web fonts are opt-in: the font picker explains it, and nothing is requested", async () => {
	const b = await addBlock(300, 250, "Fonts");
	const c = await centerOf(b.id);
	await page.mouse.click(c.x, c.y);
	await frame();
	const note = () =>
		page.evaluate(() => {
			const n = document.querySelector(".bd-props .bd-field-note");
			return n ? !n.hidden : null;
		});
	const pick = async (id) => {
		await page.selectOption(".bd-font-select", id);
		await frame();
	};
	await pick("inter");
	assert.equal(await note(), true, "Inter is a web font and web fonts are off");
	await pick("segoe");
	assert.equal(await note(), false, "Segoe UI is a system font");
	await pick("roboto");
	assert.equal(await note(), true);
	await page.evaluate(() => window.bd.editor.setOptions({ webFonts: true }));
	await frame();
	assert.equal(await note(), false, "nothing to explain once web fonts are on");
	assert.deepEqual(external, [], "no network request while editing");
});

test("relayout() wraps the text again after the fonts changed", async () => {
	const b = await addBlock(300, 250, "alpha beta gamma delta");
	const lines = () => page.evaluate((id) => document.querySelectorAll(`[data-id="${id}"] tspan`).length, b.id);
	const before = await lines();
	assert.ok(before >= 1);
	// a much wider font: nothing changes on screen until the editor is told to measure again
	await page.evaluate(() => window.bd.setTextMeasure((text, size) => text.length * size * 1.4));
	await frame();
	assert.equal(await lines(), before, "cached drawing is kept");
	await page.evaluate(() => window.bd.editor.relayout());
	await frame();
	assert.ok((await lines()) > before, `wide text wraps onto more lines (${before} → ${await lines()})`);
	await page.evaluate(() => window.bd.setTextMeasure(null));
});

/* --------------------------------- found by the whole-plugin review (0.13.0) */

/** Pastes text the way the browser sends it. */
const pasteText = (text) =>
	page.evaluate((text) => {
		const ed = window.bd.editor;
		ed.root.focus();
		const data = new DataTransfer();
		data.setData("text/plain", text);
		ed.root.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	}, text);
/** Three blocks a, b (linked) and c, in a frame f with a and b in it. */
const loadScene = () =>
	page.evaluate(() => {
		const b = (id, x, y, frameId) => ({ id, type: "block", x, y, width: 100, height: 60, title: id, frameId });
		window.bd.load(
			JSON.stringify({
				type: "block-draw",
				version: 1,
				elements: [
					{ id: "f", type: "frame", x: 0, y: 0, width: 400, height: 200, title: "F" },
					b("a", 40, 40, "f"),
					b("b", 240, 100, "f"),
					b("c", 600, 300, null),
					{ id: "l", type: "connector", from: { id: "a" }, to: { id: "b" } },
				],
			}),
		);
		window.bd.editor.root.focus();
	});
const at = (id) => page.evaluate((id) => (({ x, y }) => ({ x, y }))(window.bd.editor.byId.get(id)), id);

test("pasting: damaged clipboard data is repaired, and a copy from elsewhere lands in view", async () => {
	await loadScene();
	await frame();
	await pasteText(JSON.stringify({ type: "block-draw/clipboard", version: 1, elements: [{ id: "x", type: "block", title: "bare" }, { id: "y", type: "what" }, 7] }));
	await frame();
	const bare = (await els()).find((e) => e.title === "bare");
	assert.ok(bare?.style && bare.width > 0, "defaults are filled in");
	assert.equal((await els()).length, 6);

	const payload = JSON.stringify({ type: "block-draw/clipboard", version: 1, elements: [{ id: "far", type: "block", x: 90000, y: 90000, width: 100, height: 60, title: "far" }] });
	await pasteText(payload);
	await pasteText(payload);
	await frame();
	const far = (await els()).filter((e) => e.title === "far");
	assert.equal(far.length, 2);
	assert.notDeepEqual([far[0].x, far[0].y], [far[1].x, far[1].y], "a second paste does not cover the first");
	for (const b of far) {
		const p = await toScreen(b);
		assert.ok(p.x > 0 && p.x < 1280 && p.y > 0 && p.y < 800, `in view, at ${p.x},${p.y}`);
	}
});

test("cutting only a link leaves it: there would be nothing to paste", async () => {
	await loadScene();
	await page.evaluate(() => {
		const ed = window.bd.editor;
		ed.setSelection(["l"]);
		ed.root.dispatchEvent(new ClipboardEvent("cut", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }));
	});
	await frame();
	assert.equal((await els()).some((e) => e.id === "l"), true);
});

test("during a drag, editing keys do nothing, and Esc puts back the drawing and the selection", async () => {
	await loadScene();
	await frame();
	const before = await els();
	const c = await centerOf("c");
	await page.mouse.move(c.x, c.y);
	await page.mouse.down();
	await page.mouse.move(c.x + 60, c.y + 60, { steps: 4 });
	await page.keyboard.press("Delete");
	await page.keyboard.press("Control+d");
	await frame();
	assert.equal((await els()).length, before.length, "nothing deleted or duplicated halfway");
	await page.keyboard.press("Escape");
	await page.mouse.up();
	await frame();
	assert.deepEqual(await els(), before);

	await page.keyboard.down("Alt");
	await page.mouse.move(c.x, c.y);
	await page.mouse.down();
	await page.mouse.move(c.x + 60, c.y + 60, { steps: 4 });
	await page.keyboard.up("Alt");
	await page.keyboard.press("Escape");
	await page.mouse.up();
	await frame();
	assert.deepEqual(await els(), before);
	assert.deepEqual(await sel(), ["c"], "the block itself is selected again, not its removed copy");
});

test("a drawing that changes on disk during a drag stays as it was loaded", async () => {
	await loadScene();
	await frame();
	const c = await centerOf("c");
	await page.mouse.move(c.x, c.y);
	await page.mouse.down();
	await page.mouse.move(c.x + 60, c.y + 60, { steps: 4 });
	await page.evaluate(() => window.bd.editor.load(window.bd.editor.elements.filter((e) => e.id === "a"), { resetHistory: false, fit: false }));
	await page.mouse.move(c.x + 90, c.y + 90, { steps: 2 });
	await page.keyboard.press("Escape");
	await page.mouse.up();
	await frame();
	assert.deepEqual((await els()).map((e) => e.id), ["a"]);
});

test("a cancelled pan does not leave the grabbing cursor behind", async () => {
	await page.keyboard.press("h");
	await page.mouse.move(500, 400);
	await page.mouse.down();
	await page.mouse.move(540, 420, { steps: 2 });
	await page.keyboard.press("Escape");
	await page.mouse.up();
	assert.equal(await page.evaluate(() => window.bd.editor.root.classList.contains("is-panning")), false);
});

test("aligning a frame together with its own blocks moves the blocks with it, once", async () => {
	await loadScene();
	await page.evaluate(() => {
		const ed = window.bd.editor;
		ed.setSelection(["f", "a", "b", "c"]);
		ed.alignSelection("bottom"); // lowest edge: c, at 360
	});
	assert.deepEqual([(await at("f")).y, (await at("a")).y, (await at("b")).y, (await at("c")).y], [160, 200, 260, 300]);
	await loadScene();
	await page.evaluate(() => {
		const ed = window.bd.editor;
		ed.setSelection(["f", "a", "b"]);
		ed.alignSelection("top");
	});
	assert.deepEqual([(await at("f")).y, (await at("a")).y, (await at("b")).y], [0, 40, 40], "only the frame and its blocks: the blocks line up inside it");
});

test("shortcuts work on a Cyrillic keyboard, also while presenting", async () => {
	await loadScene();
	await frame();
	const press = (key, code, init = {}) => page.evaluate(([key, code, init]) => window.bd.editor.root.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...init })), [key, code, init]);
	await press("и", "KeyB");
	assert.equal(await page.evaluate(() => window.bd.editor.tool), "block");
	await press("м", "KeyV");
	await page.evaluate(() => window.bd.editor.setSelection(["c"]));
	await page.keyboard.press("Delete");
	await press("я", "KeyZ", { ctrlKey: true });
	assert.equal((await els()).some((e) => e.id === "c"), true, "Ctrl+Z undid the deletion");
	await press("з", "KeyP");
	await press("ы", "KeyS");
	assert.equal(await page.evaluate(() => window.bd.editor.root.classList.contains("bd-stage-dark")), true);
});

test("open graph and ontology panels do not pile up listeners while the drawing changes", async () => {
	await loadScene();
	const counts = await page.evaluate(async () => {
		const ed = window.bd.editor;
		ed.toolbar.graph.toggle(true);
		ed.toolbar.ontology.toggle(true);
		ed.renderNow();
		const before = ed.cleanup.length;
		for (let i = 0; i < 20; i++) {
			ed.updateElement("c", { title: `c${i}` });
			ed.renderNow();
		}
		return [before, ed.cleanup.length];
	});
	assert.equal(counts[1], counts[0]);
});

/* ------------------------------------------------------------ text panel */

const typed = () => page.evaluate(() => new Promise((r) => setTimeout(r, 450)));
const source = () => page.inputValue(".bd-text-source");
const titles = async () => (await els()).filter((e) => e.type === "block").map((e) => e.title);

test("text panel: typing draws the diagram, keeps the indentation in a frame, and is one undo step", async () => {
	await page.keyboard.press("Shift+T");
	await page.keyboard.type("frame Placing an order\nShop website [Next.js] -> Order service [Go]: checkout\nOrder service -> Orders [PostgreSQL] (database)\n");
	await typed();
	assert.deepEqual(await titles(), ["Shop website", "Order service", "Orders"]);
	const id = (await els()).find((e) => e.title === "Orders").id;
	await page.keyboard.type("Order service ..> Paid orders [Queue]: paid\nPaid orders -> Warehouse, Confirmation email");
	await typed();
	const list = await els();
	const f = list.find((e) => e.type === "frame");
	assert.ok(list.filter((e) => e.type === "block").every((b) => b.frameId === f.id));
	assert.equal(list.find((e) => e.title === "Orders").id, id, "a block keeps its identity while typing goes on");
	assert.match(await page.textContent(".bd-text-status"), /^6 blocks · 5 links$/);
	await page.waitForTimeout(400);
	await shot("text-panel");
	await page.keyboard.press("Escape");
	await page.keyboard.press("Control+z");
	await frame();
	assert.deepEqual(await els(), []);
	assert.equal(await source(), "");
	await page.keyboard.press("Control+Shift+z");
	await frame();
	assert.equal((await titles()).length, 6);
	assert.match(await source(), /^frame Placing an order\n {2}Shop website \[Next\.js\]\n/);
});

test("text panel: follows the canvas, and a move leaves the text as it was typed", async () => {
	await page.keyboard.press("Shift+T");
	await page.keyboard.type("# my note\nA -> B");
	await typed();
	await page.waitForTimeout(400); // the view moves to the new diagram
	const b = (await els()).find((e) => e.title === "B");
	const c = await centerOf(b.id);
	await drag(c, { x: c.x, y: c.y + 120 });
	const moved = (await els()).find((e) => e.id === b.id);
	assert.notEqual(moved.y, b.y);
	assert.equal(await source(), "# my note\nA -> B");
	await page.locator(".bd-text-source").click();
	await page.keyboard.press("Control+End");
	await page.keyboard.type("\nB -> C");
	await typed();
	assert.deepEqual((await els()).find((e) => e.id === b.id), moved, "the moved block stays where it was put");
	await page.evaluate((id) => window.bd.editor.updateElement(id, { title: "Billing" }), b.id);
	await frame();
	assert.match(await source(), /A -> Billing/);
});

test("text panel: a mistake is named with its line and the drawing waits; cutting a line and putting it back loses nothing", async () => {
	await page.evaluate(() => {
		const ed = window.bd.editor;
		const a = ed.makeBlock({ x: 0, y: 0, width: 160, height: 80 }, { title: "Alpha" });
		const b = ed.makeBlock({ x: 300, y: 40, width: 200, height: 90 }, { title: "Beta", comment: "keep me", table: [["x"], ["1"]] });
		ed.insertBlocks([a, b]);
		ed.connect(a.id, b.id);
		ed.clearSelection();
	});
	const before = await els();
	await page.keyboard.press("Shift+T");
	const text = await source();
	await page.fill(".bd-text-source", `${text}Beta: color = mauve\n`);
	await typed();
	assert.match(await page.textContent(".bd-text-status"), new RegExp(`Line ${text.split("\n").length}: there is no color “mauve”`));
	assert.deepEqual(await els(), before);
	await shot("text-panel-problem");
	await page.fill(".bd-text-source", "Alpha\n");
	await typed();
	assert.deepEqual(await titles(), ["Alpha"]);
	await page.fill(".bd-text-source", text);
	await typed();
	assert.deepEqual(await els(), before);
});

const paste = (selector, text) =>
	page.evaluate(
		([selector, text]) => {
			const data = new DataTransfer();
			data.setData("text/plain", text);
			const at = selector ? document.querySelector(selector) : document;
			at.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		},
		[selector, text],
	);
const MERMAID = 'flowchart TD\n  A[Start] --> B{"Paid?"}\n  B -->|yes| C[(Orders)]\n  B -->|no| A\n  style A fill:#ffd43b\n';

test("a Mermaid flowchart pasted on the canvas becomes blocks; pasted in the text panel it becomes text", async () => {
	await page.evaluate(() => window.bd.editor.root.focus());
	await paste("", MERMAID);
	await frame();
	const list = await els();
	assert.deepEqual(list.filter((e) => e.type === "block").map((e) => [e.title, e.shape]), [["Start", "rectangle"], ["Paid?", "diamond"], ["Orders", "cylinder"]]);
	assert.equal(list.filter((e) => e.type === "connector").length, 3);
	assert.equal(list[0].style.fill, "#ffd43b");
	const [start, back] = [list[0], list.find((e) => e.label === "no")];
	assert.ok(back.waypoints.every((p) => Math.abs(p.x - start.x) < 300 && Math.abs(p.y - start.y) < 400), "the bends moved with the blocks");
	await page.waitForTimeout(400);
	await shot("mermaid-pasted");
	await page.keyboard.press("Control+z");
	await frame();
	await page.keyboard.press("Shift+T");
	await paste(".bd-text-source", MERMAID);
	await typed();
	assert.equal(await source(), "layout down\n\nStart (rectangle): color = #ffd43b\nPaid? (decision)\nOrders (database)\n\nStart -> Paid?\nPaid? -> Orders: yes\nPaid? -> Start: no\n");
	assert.deepEqual(await titles(), ["Start", "Paid?", "Orders"]);
});

/* --------------------------------------------- explain, big picture, quiz */

const SHOP = "frame Placing an order\n  Shop website [Next.js] -> Order service [Go]: checkout\n  Order service -> Card payment [Stripe]: charge\n  Order service -> Orders [PostgreSQL] (database)\n\nframe After payment\n  Orders -> Paid orders [Queue]: paid\n  Paid orders -> Warehouse, Confirmation email\n\nOrder service: Checks the basket and creates the order";
async function loadShop() {
	await page.keyboard.press("Shift+T");
	await page.fill(".bd-text-source", SHOP);
	await typed();
	await page.keyboard.press("Escape");
	await page.keyboard.press("Shift+T");
	await page.waitForTimeout(450);
}

test("explain: steps through the drawing in plain sentences, with the keys, and highlights each step", async () => {
	await loadShop();
	const before = await els();
	await page.keyboard.press("Shift+E");
	await page.waitForTimeout(450);
	assert.equal(await page.locator(".bd-explain-step").count(), 7);
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowRight");
	await frame();
	const active = await page.innerText(".bd-explain-step.is-active");
	assert.match(active, /^Order service \(Go\)\nChecks the basket and creates the order\.\nGoes to Card payment: charge\.\nGoes to Orders\.$/);
	assert.equal(await page.locator(".bd-svg.bd-tracing").count(), 1);
	assert.match(await page.textContent(".bd-hint"), /^2 of 7: Order service/);
	await shot("explain");
	await page.locator(".bd-explain-step").nth(6).click();
	assert.equal(await page.locator(".bd-explain-nav button").nth(1).isDisabled(), true);
	await page.keyboard.press("Escape");
	await frame();
	assert.equal(await page.locator(".bd-svg.bd-tracing").count(), 0);
	assert.equal(await page.locator(".bd-explain-panel.is-open").count(), 1);
	await page.keyboard.press("Shift+T");
	assert.equal(await page.locator(".bd-explain-panel.is-open").count(), 0, "the text panel takes its place");
	assert.deepEqual(await els(), before);
});

/** Screen position of the block with this id in the view over the canvas. */
const inStudy = (id) =>
	page.evaluate((id) => {
		const { study } = window.bd.editor.toolbar.explain;
		const b = study.shown.find((e) => e.id === id);
		const p = new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(study.stage.querySelector("svg").getScreenCTM());
		return { x: p.x, y: p.y };
	}, id);

test("big picture: each frame is one block, and a click goes to its details", async () => {
	await loadShop();
	const before = await els();
	await page.keyboard.press("Shift+B");
	await frame();
	const text = await page.textContent(".bd-study-stage");
	assert.match(text, /Placing an order/);
	assert.match(text, /paid/);
	await shot("big-picture");
	const f = before.filter((e) => e.type === "frame")[1];
	const p = await inStudy(f.id);
	await page.mouse.click(p.x, p.y);
	await page.waitForTimeout(450);
	assert.equal(await page.locator(".bd-study.is-open").count(), 0);
	const mid = await toScreen({ x: f.x + f.width / 2, y: f.y + f.height / 2 });
	assert.ok(Math.abs(mid.x - 640) < 5 && Math.abs(mid.y - 400) < 5, "the frame is in the middle");
	assert.deepEqual(await els(), before);
});

test("test yourself: asks for each block, gives a clue after a miss, shows the answer after two, and repeats only the missed", async () => {
	await loadShop();
	const before = await els();
	const blocks = before.filter((e) => e.type === "block");
	await page.keyboard.press("Shift+Q");
	await frame();
	assert.doesNotMatch(await page.textContent(".bd-study-stage"), /Order service|PostgreSQL|basket/);
	const asked = async () => /Where is (.*)\?/.exec(await page.textContent(".bd-study-line"))?.[1];
	const click = async (id) => {
		const p = await inStudy(id);
		await page.mouse.click(p.x, p.y);
		await frame();
	};
	const first = await asked();
	const other = blocks.find((b) => b.title !== first);
	await click(other.id);
	assert.match(await page.textContent(".bd-study-line"), /^Not that one\. .*It (comes after|leads to)/);
	await shot("quiz-clue");
	await click(other.id);
	for (let i = 1; i < blocks.length; i++) {
		const now = await asked();
		await click(blocks.find((b) => b.title === now).id);
	}
	assert.match(await page.textContent(".bd-study-line"), /You found 6 of 7 at the first try/);
	await shot("quiz-end");
	await page.locator(".bd-study-actions button", { hasText: "Only the orange ones" }).click();
	assert.equal(await asked(), first);
	await click(blocks.find((b) => b.title === first).id);
	assert.match(await page.textContent(".bd-study-line"), /You found all 1/);
	await page.keyboard.press("Escape");
	assert.equal(await page.locator(".bd-study.is-open").count(), 0);
	assert.deepEqual(await els(), before);
});

test("text typed right before the drawing closes is kept", async () => {
	await page.keyboard.press("Shift+T");
	await page.keyboard.type("A -> B");
	await page.evaluate(() => document.activeElement.blur());
	assert.deepEqual(await titles(), ["A", "B"]);
});

test("the editor never requests anything from the network", async () => {
	assert.deepEqual(external, [], `refused requests:\n${external.join("\n")}`);
});

/* ------------------------------------------------------------------ runner */

let failed = 0;
if (process.env.ONLY) tests.splice(0, tests.length, ...tests.filter((t) => t.name.includes(process.env.ONLY)));
for (const t of tests) {
	await fresh();
	try {
		await t.fn();
		assert.deepEqual(errors, [], "console errors");
		print(`  ✓ ${t.name}`);
	} catch (e) {
		failed++;
		print(`  ✗ ${t.name}\n    ${String(e && e.stack ? e.stack : e).split("\n").slice(0, 6).join("\n    ")}`);
		if (SHOTS) await page.screenshot({ path: join(SHOTS, `FAILED-${t.name.replace(/[^a-z0-9]+/gi, "-")}.png`) });
	}
}
await browser.close();
print(`\n${tests.length - failed}/${tests.length} UI tests passed`);
process.exit(failed ? 1 : 0);
