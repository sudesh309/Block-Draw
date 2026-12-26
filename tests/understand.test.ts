import { describe, expect, it } from "vitest";
import { DRAWN } from "../src/editor/blocks";
import { bigPicture } from "../src/model/bigPicture";
import { buildDiagram } from "../src/model/diagramBuild";
import { parseDiagramText } from "../src/model/diagramText";
import { Quiz } from "../src/model/quiz";
import { storyMarkdown, tellStory } from "../src/model/story";
import { isBlock, isConnector, type BlockElement, type DrawElement } from "../src/model/types";

const build = (text: string) => buildDiagram(parseDiagramText(text), DRAWN).elements;
const SHOP = build(`frame Placing an order
  Shop website [Next.js] -> Order service [Go]: checkout
  Order service -> Paid? (decision)
  Paid? -> Orders [PostgreSQL] (database): yes
  Paid? -> Shop website: no
frame After payment
  Orders -> Warehouse: new order
  Warehouse <-> Courier
Order service: Keeps every order
Order service: owner = Orders team
Legal archive`);
const title = (els: readonly DrawElement[], id: string) => els.find((e): e is BlockElement => e.id === id)?.title;

describe("the story of a drawing", () => {
	it("tells each block once, in the order of the links, in plain sentences", () => {
		const steps = tellStory(SHOP);
		expect(steps.map((s) => [s.title, ...s.sentences])).toEqual([
			["Shop website (Next.js)", "Goes to Order service: checkout."],
			["Order service (Go)", "Keeps every order.", "Owner: Orders team.", "Goes to Paid?"],
			["Paid?", "If “yes”, it goes to Orders.", "If “no”, it goes back to Shop website."],
			["Orders (PostgreSQL)", "Goes to Warehouse in “After payment”: new order."],
			["Warehouse", "Goes back and forth with Courier."],
			["Courier", "Nothing comes after this."],
			["Not connected to anything", "Legal archive."],
		]);
		expect(storyMarkdown(steps).split("\n")[0]).toBe("1. **Shop website (Next.js)** Goes to Order service: checkout.");
	});

	it("tells a block after everything that leads to it, and says where it starts", () => {
		const steps = tellStory(build("A -> B -> D\nA -> C -> E -> D"));
		expect(steps.map((s) => s.title)).toEqual(["A", "B", "C", "E", "D"]);
		expect(steps[0].sentences[0]).toMatch(/^It starts here/);
	});

	it("tells every block of large and looping drawings once", () => {
		for (const n of [7, 40, 200]) {
			const els = build(Array.from({ length: n * 2 }, (_, i) => `B${i % n} -> B${(i * 5 + 1) % n === i % n ? "x" : (i * 5 + 1) % n}`).join("\n"));
			const steps = tellStory(els);
			expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
			expect(steps.length).toBe(els.filter(isBlock).length);
		}
		expect(tellStory([])).toEqual([]);
	});
});

describe("the big picture", () => {
	it("folds each frame into one block and the links between two parts into one", () => {
		const big = bigPicture(SHOP, DRAWN) as DrawElement[];
		expect(big.filter(isBlock).map((b) => [b.title, b.description])).toEqual([
			["Placing an order", "Shop website, Order service, Paid?, Orders"],
			["After payment", "Warehouse, Courier"],
		]);
		const links = big.filter(isConnector);
		expect(links.map((c) => [title(big, c.from.id), title(big, c.to.id), c.label])).toEqual([["Placing an order", "After payment", "new order"]]);
		expect(big.filter(isBlock).map((b) => b.id)).toEqual(SHOP.filter((e) => e.type === "frame").map((e) => e.id));
	});

	it("needs a frame, and shortens long lists", () => {
		expect(bigPicture(build("A -> B"))).toBeNull();
		const big = bigPicture(build("frame F\n  A -> X: one\n  B -> X: two\n  C -> X: three\n  D, E, G\nX: hello\nframe H\n  Y\nA -> Y: 1\nB -> Y: 2\nC -> Y: 3")) as DrawElement[];
		expect(big.filter(isBlock)[0].description).toBe("A, X, B, C and 3 more");
		expect(big.filter(isConnector)[0].label).toBe("1, 2 and 1 more");
	});
});

describe("the quiz", () => {
	const els = build("A [secret] -> B: x\nB -> C\nC: the third");
	const id = (t: string) => els.find((e) => isBlock(e) && e.title === t)?.id as string;
	const inOrder = () => 0.999;

	it("hides the names until they are found, and counts first tries", () => {
		const q = new Quiz(els, undefined, inOrder);
		const shown = (t: string) => q.view().find((e): e is BlockElement => e.id === id(t)) as BlockElement;
		expect(q.current()?.title).toBe("A");
		expect(shown("A")).toMatchObject({ title: "?", tag: "" });
		expect(shown("C").description).toBe("");
		expect(q.answer(id("A"))).toBe("right");
		expect(shown("A").title).toBe("A");
		expect(q.answer(id("A"))).toBe("known");
		expect(q.clue()).toBe("It comes after A (x).");
		expect(q.answer(id("C"))).toBe("wrong");
		expect(q.answer(id("C"))).toBe("shown");
		expect(q.current()?.title).toBe("C");
		expect(q.answer(id("C"))).toBe("right");
		expect(q.current()).toBeNull();
		expect([...q.missedIds()]).toEqual([id("B")]);
	});

	it("asks again for the missed ones only, and takes either of two blocks with the same name", () => {
		const again = new Quiz(els, new Set([id("B")]));
		expect([again.total, again.current()?.title]).toEqual([1, "B"]);
		const twins = build("one = Same\ntwo = Same\nOther");
		const q = new Quiz(twins, undefined, inOrder);
		expect(q.answer(twins[1].id)).toBe("right");
		expect(q.current()?.id).toBe(twins[0].id);
	});
});
