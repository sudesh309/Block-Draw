# Block Draw

Draw block diagrams in Obsidian and keep them next to the notes they belong to.

It suits the kind of diagram you make while working something out: how an order moves through a shop, which service talks to which, who does what in a process. You draw boxes, connect them, and put frames around the parts that belong together. Later you can show the drawing in a note, present it one frame at a time, or export it for people who don't use Obsidian.

![A drawing of an online shop in Obsidian, with one frame for placing an order and one for what happens after payment](https://raw.githubusercontent.com/sudesh309/Block-Draw/main/docs/images/editor.png)

## Install it

In Obsidian, open **Settings → Community plugins → Browse**, search for **Block Draw**, install it and turn it on. You need Obsidian 1.5 or later. It works on desktop, tablets and phones.

## Your first drawing

1. Click the Block Draw icon in the left ribbon. A new drawing opens. It's a normal file in your vault, ending in `.blockdraw`.
2. Double-click anywhere, type a name such as "Shop website", and press Enter. That's a block.
3. Point at the block. Small dots appear on its edges. Drag one into empty space and let go: you get a second block, already connected.
4. To connect two blocks you already have, drag a dot from one onto the other.
5. Press **F** and drag around a few blocks to put a frame around them. When you move the frame, its blocks move too.

Changes save on their own, and Ctrl/Cmd+Z undoes mistakes. Press **?** in a drawing to see every shortcut.

If things get messy, press **L** and Block Draw lines the blocks up for you, following the connections. If you preferred your own layout, one undo brings it back.

## Put a drawing in a note

Add this to any note, with the names of your own drawing and frame:

````markdown
```blockdraw
file: Online shop.blockdraw
frame: After payment
```
````

The note shows that part of the drawing and stays up to date when you change it. Leave out the `frame` line to show everything. Click the preview to open the drawing.

![A note about rebuilding a shop, with one frame of the drawing shown between the text](https://raw.githubusercontent.com/sudesh309/Block-Draw/main/docs/images/embed.png)

A normal link works as well: `[[Online shop.blockdraw#After payment]]` opens the drawing at that frame.

It also goes the other way. Select a block and press Ctrl/Cmd+K to link it to a note, a web page or another frame. Ctrl/Cmd+click the block to follow the link.

## Write it as text

If you'd rather type than draw, describe the diagram in a note:

````markdown
```blockdraw
frame Placing an order
  Shop website [Next.js] -> Order service [Go]: checkout
  Order service -> Orders [PostgreSQL] (database)

Order service: owner = Orders team
```
````

An arrow connects two blocks and creates them if they don't exist yet. Square brackets hold the type, round brackets the shape, and the indented lines belong to the frame.

In a drawing, press **Shift+T** to see it as text and edit it there. The canvas follows as you type. Blocks you already placed stay put, and new ones go into free space next to what they're connected to.

![The shop drawing with its text beside it](https://raw.githubusercontent.com/sudesh309/Block-Draw/main/docs/images/text-panel.png)

Do you have Mermaid flowcharts? Paste one into a drawing and it turns into blocks you can move. [All the things you can write](https://github.com/sudesh309/Block-Draw/blob/main/docs/TEXT.md) fit on one page.

## Understand a drawing

A drawing makes sense to the person who made it. These help everyone else, and you too, six months later. They only show things; your drawing stays as it is.

- **Explain (Shift+E)** tells the drawing as a story: where it starts, what each block does, and what happens next. Go through it with the arrow keys, and the canvas highlights each step. You can copy the whole explanation into a note.
- **Big picture (Shift+B)** folds every frame into one block, so you see how the parts fit together. Click a part to go to its details.
- **Test yourself (Shift+Q)** hides the names and asks "Where is Card payment?". It's a quick way to learn a system, or to check that a new colleague knows it. Select a frame first to be asked about that frame only.

![The shop drawing explained step by step, with the order service and what comes after it highlighted](https://raw.githubusercontent.com/sudesh309/Block-Draw/main/docs/images/explain.png)

## Present it

Press **P**. You see the whole drawing first, then one frame per slide. Use the arrow keys to move and Esc to stop.

When someone asks "what happens if this part goes down?", click the block. Everything it depends on lights up in one color, and everything that depends on it in another.

![Presenting the shop drawing: the order service is selected, and the blocks before and after it are highlighted](https://raw.githubusercontent.com/sudesh309/Block-Draw/main/docs/images/presentation.png)

If you write a description for a frame, press **N** during the presentation to show it as notes. **B** blanks the screen when you want people to look at you instead.

## Share it with people who don't use Obsidian

Click the download icon in the toolbar and pick a format:

| You want | Choose |
| --- | --- |
| A picture for an email or document | PNG or SVG |
| Slides that others can edit | Google Slides, one slide per frame |
| A spreadsheet that lists the blocks and connections | Excel or Google Sheets, one tab per frame |
| A diagram as text, for a wiki or a code repository | Mermaid, PlantUML or Graphviz DOT |
| Data for another tool | JSON, GraphML or RDF (Turtle) |
| Answers from an AI | [Facts for a chat, or knowledge for RAG](#let-an-ai-answer-from-your-drawings) |

PNG, SVG, Excel and the text formats work right away. The two Google exports need a one-time setup in your own Google account, and it takes several steps. The [setup guide](https://github.com/sudesh309/Block-Draw/blob/main/docs/DESIGN.md#setting-up-google-sheets-export) goes through them one by one.

## Let an AI answer from your drawings

AI tools can't read a drawing, so what you drew stays invisible to them. Block Draw can write it down as short facts that they can find and quote.

- **For one question:** choose **Copy facts for an AI chat** in the export menu, paste it into any chat and ask. The text tells the AI to answer from your drawing only, and to say so when the answer isn't there.
- **For all your drawings:** run the command **Build AI knowledge from all drawings**. It makes a folder of notes for AI plugins in Obsidian, and a `knowledge.jsonl` file for your own RAG system. A setting keeps it up to date while you draw.

Block Draw sends nothing anywhere, but the AI tool you use may. The facts include your comments. [How it works, and how to get better answers](https://github.com/sudesh309/Block-Draw/blob/main/docs/AI.md).

## Other things you might use

- **Pictures and tables.** Paste a screenshot, or cells copied from a spreadsheet, straight into the drawing.
- **Find.** Ctrl/Cmd+F searches all the text in a drawing.
- **Themes.** Right-click an empty spot to change the look of the whole drawing.
- **Comments.** Leave a remark on a block or connection. It stays folded behind a small badge until you click it.
- **Types and properties.** Give blocks a type, such as "Service", and details such as an owner. **Shift+O** lists them all and points out what's missing.
- **Graph panel.** In a large drawing, **Shift+G** finds loops, blocks nobody connected, and the longest chain.
- **Pen and touch.** On a tablet, swiping in a drawing draws instead of opening Obsidian's sidebars. Hold the button on your pen to erase.

## Good to know

- Exporting to the same Google Slides or Sheets file again replaces what Block Draw made there. Slides and tabs you added yourself stay, but edits to the exported ones are lost, so make lasting changes in the drawing.
- Pictures in a drawing are not copied to Google Slides.
- If you bend a connection by hand, Excel and Google Sheets draw it their own way.
- Two people can't edit the same drawing live.

## Privacy

Block Draw works offline. It has no ads, no tracking and no account.

It goes online only for two things, both with Google and both only if you choose them: exporting to Google Sheets or Slides (including the sign-in and connection test), and downloading fonts from Google Fonts, which is off unless you turn it on in the settings. Your Google secrets stay on your device and are not synced with your vault. More detail is in the [privacy notes](https://github.com/sudesh309/Block-Draw/blob/main/docs/DESIGN.md#network-use-and-privacy) and the [security policy](https://github.com/sudesh309/Block-Draw/blob/main/SECURITY.md).

## Help and more

Something not working, or an idea to share? [Open an issue](https://github.com/sudesh309/Block-Draw/issues) and say what you did and what you expected.

- [Full reference](https://github.com/sudesh309/Block-Draw/blob/main/docs/DESIGN.md): every feature, shortcut and export in detail
- [What's new](https://github.com/sudesh309/Block-Draw/blob/main/CHANGELOG.md)
- [File format](https://github.com/sudesh309/Block-Draw/blob/main/docs/FORMAT.md), [architecture decisions](https://github.com/sudesh309/Block-Draw/blob/main/docs/adr/README.md) and [contributing](https://github.com/sudesh309/Block-Draw/blob/main/CONTRIBUTING.md), for developers

To install without the plugin browser, download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/sudesh309/Block-Draw/releases/latest) into `.obsidian/plugins/block-draw/` in your vault, or add `sudesh309/Block-Draw` in BRAT.

Block Draw is free and open source under the [MIT license](https://github.com/sudesh309/Block-Draw/blob/main/LICENSE).
