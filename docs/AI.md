# Use your drawings as knowledge for AI

An AI assistant that looks things up before it answers (this is called retrieval, or RAG) can only find text. A drawing is a file of positions and shapes, so most tools skip it. Block Draw can write down what your drawings *say*, in small pieces an AI can find and quote.

## Three ways to use it

| You want to | Do this |
| --- | --- |
| Ask a chat about one drawing | Export menu → **Copy facts for an AI chat**. Paste it, then type your question. |
| Ask an AI plugin in Obsidian about all drawings | Run the command **Build AI knowledge from all drawings**. The plugin finds the new notes like any other note. |
| Feed your own RAG system | Run the same command and load `knowledge.jsonl` (see below). |

**Export knowledge for AI (.md)** writes the note for one drawing, for tools where you upload files.

The notes and `knowledge.jsonl` go into the folder `AI knowledge`; you can choose another one in **Settings → Block Draw → AI knowledge**. There you can also switch on **Keep the AI knowledge up to date**: a few seconds after you change a drawing, its note follows. Only files whose content changed are written, so moving a block does not make your AI tool index anything again.

Block Draw sends nothing anywhere. But an AI plugin or service that reads these files may send them to its provider. They hold all the text in your drawings, **including comments and folded descriptions**, so check that before you connect one.

## What is written

Each block, frame and drawing becomes one passage. A search returns a passage without its surroundings, so each one makes sense alone:

```text
Order service is of type “Go”, in the frame “Placing an order” of the drawing “Web shop”.
Checks the basket and creates the order.
owner of Order service: Payments team.
Shop website goes to Order service: checkout.
Order service goes to Card payment: charge.
Through other blocks, Order service also leads to: Orders, Paid orders, Warehouse.
```

- **Links are told from both ends**, and also what lies further along. That is how "What is affected if the card payment is down?" finds its answer.
- **Nothing is made up.** A link without a label "goes to" its target, and that is all. The passage about the drawing also lists what it leaves open: blocks without a description and links without a label.
- **Every passage names its source**, so an answer can point back to the drawing.
- **The same name in two drawings** is pointed out in both, but the blocks are not merged: they may be different things.
- Pictures are not read. Give a picture a title or description if it matters.

## How to get better answers

The AI knows only what you wrote. These help most:

1. Label the links: "charges", "reads", "nightly copy".
2. Describe each block in one sentence, and give it a type.
3. Add facts as properties: owner, SLA, version, schedule.
4. Use the same name for the same thing in every drawing.

**Shift+O** shows what is still missing.

## Load it into a vector database

`knowledge.jsonl` has one JSON object per line:

| Field | Meaning |
| --- | --- |
| `id` | The drawing's path and the block or frame. It stays the same when you edit the text or move the block. It changes when you rename or move the drawing file. |
| `text` | The passage, at most 1,000 characters. Do not split it further. |
| `metadata` | Texts to filter by and to cite: `kind` (`drawing`, `frame`, `block` or `note`, a piece of loose text), `title`, `type`, `frame`, `drawing`, `path`, `note` (the linked note), `url` (opens the drawing in Obsidian) and `hash` (changes only when the text does). |
| `links` | Where it leads: `to` (another `id`) and `relation`. Use it to build a graph, or to fetch the neighbors of a passage. |

This Python script keeps a [Chroma](https://www.trychroma.com) database in step with the file. It embeds only new and changed passages, and removes those that are gone:

```python
import json
import chromadb

with open("AI knowledge/knowledge.jsonl", encoding="utf-8") as f:
    rows = {r["id"]: r for r in map(json.loads, f)}

db = chromadb.PersistentClient("chroma").get_or_create_collection("drawings")
stored = db.get(include=["metadatas"])
known = {i: m["hash"] for i, m in zip(stored["ids"], stored["metadatas"])}

gone = [i for i in known if i not in rows]
if gone:
    db.delete(ids=gone)
changed = [r for r in rows.values() if known.get(r["id"]) != r["metadata"]["hash"]]
if changed:
    db.upsert(
        ids=[r["id"] for r in changed],
        documents=[r["text"] for r in changed],
        metadatas=[r["metadata"] for r in changed],
    )
print(f"{len(changed)} new or changed, {len(gone)} removed")

found = db.query(query_texts=["Who owns the order service?"], n_results=3)
for text, meta in zip(found["documents"][0], found["metadatas"][0]):
    print(f"\n{meta['title']} ({meta['url']})\n{text}")
```

Give the texts it finds to your model, and ask it to answer from them only and to cite the `url`.
