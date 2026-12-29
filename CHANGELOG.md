# Changelog

## 1.1.0

An AI can now answer from your drawings. The file format is the same.

- **Knowledge for AI.** *Build AI knowledge from all drawings* writes what your drawings say as short passages that an AI can find and quote: a note for each drawing, for AI plugins in Obsidian, and `knowledge.jsonl` for vector databases. A setting keeps them up to date. Nothing is sent anywhere. [docs/AI.md](docs/AI.md) explains it.
- **Copy facts for an AI chat**, in the export menu: the facts of one drawing, with the instruction to answer from them only.
- **Export knowledge for AI (.md)** writes the note for one drawing.

## 1.0.0

Version 1.0. Drawings can be written as text, and three new views help people understand them. The file format is the same: all your drawings open as before.

- **Diagrams as text.** Write `Shop website -> Order service: checkout` in a `blockdraw` code block and the note shows the diagram. Types, shapes, frames, properties, links to notes, colors and themes can all be written. [docs/TEXT.md](docs/TEXT.md) has the whole language on one page.
- **Text panel (Shift+T).** Shows a drawing as text and changes it as you type; changes on the canvas show up in the text. Blocks you placed stay where they are, with their colors, pictures and comments. New ones go into free space next to what they are linked to, and a full frame grows.
- **Mermaid import.** Paste a Mermaid flowchart on the canvas to get blocks, or in the text panel to get text.
- **Explain (Shift+E).** Tells a drawing step by step in plain sentences, in the order of the links, and highlights each step. The explanation can be copied into a note.
- **Big picture (Shift+B).** Shows each frame as one block, with the links between them. Click a part to go to its details.
- **Test yourself (Shift+Q).** Hides the block names and asks for them one by one, with clues, and repeats the ones you missed.
- **Copy as text for a note**, in the export menu, and the command *Insert a diagram written as text*.
- In diagrams made from text, links go around the blocks in their way.
- Fixed: a bend placed exactly where a link leaves its block stopped the drawing from showing.

## 0.13.1

No change to how the plugin works. The plugin page is rewritten as a plain guide that follows one example from the first block to an export, with new screenshots, and the short description is clearer.

## 0.13.0

Presentation mode, reworked for boardroom use. The motion now explains the architecture and the data flow, and the decoration is gone:

- **Camera moves show where you are going.** The view travels straight to the next frame and pulls back on long moves, so the audience sees how the parts relate. Longer moves take longer; before, every move took a third of a second.
- **One frame at a time.** On a frame's slide, everything outside it steps back. Links that leave the frame stay readable, as its interfaces. The frame's title is larger, and notes sit below the frame instead of on it.
- **The dependency spotlight shows direction and depth.** Upstream and downstream links and blocks have their own color and light up hop by hop, and a packet runs along each link the way the data goes. Solid and dashed links keep their line style. The legend adds the block's type and the number of hops.
- **The whole chain is visible.** When a block's dependencies reach beyond the slide, the camera pulls back to show them all, and returns to the slide afterwards.
- **A cleaner stage.** No glows and no corner shading, a neutral dark stage, a plain pointer. The controls and the pointer hide when you do not use them; move the mouse to the bottom edge to bring the controls back.
- **Reduced motion** in the operating system is respected: views change at once, also in the editor.
- Fixed: an open ontology, graph or find panel stayed on top of the presentation.
- Fixed: the Flow animation of dashed and dotted links jumped at every repeat.

Fixed after a review of the whole plugin:

- **Lost edits.** Closing a drawing within about two seconds of an edit put the file back to how it was when you opened it, and every change since then was lost. Closing it, or opening another file in its tab, now saves everything, including text you are still typing.
- **Note previews** appear as soon as their drawing exists, and say so when it is renamed or deleted. Two quick saves no longer show the drawing twice.
- **Dragging:** Esc during Alt+drag selects the original again instead of nothing. Editing keys and pasting do nothing in the middle of a drag; they could record half a move. A file that changes on disk during a drag is no longer mixed with the old drawing.
- **Copy and paste:** blocks copied from another drawing or a far corner are pasted in view. Cutting only a link no longer deletes it without copying it. Damaged clipboard data is repaired instead of breaking the drawing.
- **Shortcuts** with letters work on Cyrillic, Greek, Hebrew and other non-Latin keyboards.
- **Align and distribute** no longer move a block twice when its frame is selected too. **Bring forward** and **Send backward** keep the order of the selected blocks.
- **Links** to a frame with `%` in its title open at that frame, and links to a frame in another drawing work when its title holds `#`, `|`, `^` or brackets. Typing `www.example.com` in the link box offers the web address.
- **Exports:** very large drawings export as PNG at the largest size that works, instead of failing. Long frame titles no longer make a file name too long. Mermaid shows titles with `#` or starting with "1." or "-" as written. In RDF, similar names ("C++" and "C#") stay two types. Line breaks and control characters no longer break DOT, PlantUML, GraphML or RDF files. Closing a drawing during a Google export no longer loses the link to the spreadsheet or presentation, so the next export updates it.
- Numbers in tables written by hand in the file are kept.
- The settings now say that Slides export needs the Google Slides API as well.

## 0.12.1

Maintenance: updated development tools (eslint 10.12, typescript-eslint 8.71.2, the Obsidian API types 1.14.4, Playwright 1.64.1, @types/node 22.20.5) and the CI setup-node action (7.2.0). No change to how the plugin works.

## 0.12.0

Export frames straight into an editable Google Slides presentation:

- **Export to Google Slides** (command, file menu and view menu). Each frame becomes one slide, titled after the frame; blocks outside every frame go on an extra "Other blocks" slide. A drawing without frames becomes one slide.
- **Everything stays editable.** Blocks become real Slides shapes (rounded rectangle, rectangle, ellipse, diamond, parallelogram, hexagon, cylinder) with their colors, outlines, type, title and description as text. Tables become real Slides tables. Links become connector lines glued to their blocks, with their arrowheads, dash style and labels, so moving a shape in Slides keeps it connected. Web links on blocks stay clickable; comments and properties go into each shape's alt text; a frame's description goes into its speaker notes.
- **Export one frame**: right-click a frame and choose **Export frame “…” to Google Slides**. It always makes a new presentation.
- **Re-export** updates the same presentation: it replaces only the slides it made before and keeps slides you added yourself (turn this off with **Update the same spreadsheet**; **Export to a new Google Slides presentation** always makes a new one). **Open the exported Google Slides** appears in the view menu after an export.
- Pictures are not copied to Slides; their shape is kept with a note in the alt text.
- **Setup:** it uses the same Google connection as Sheets export. If you use the Apps Script bridge, update `Code.gs` from this release, add the **Google Slides API** service in the Apps Script editor, and deploy a new version; **Test connection** warns when the bridge is too old. If you sign in with Google, enable the **Google Slides API** in your Google Cloud project.
- The presentation is recorded in the drawing as `exports.googleSlides` (see [docs/FORMAT.md](docs/FORMAT.md)).

## 0.11.0

Ontology, after the object-and-link model of tools like Palantir's Ontology:

- **Every block is an object, and its Type is its object type.** The Tag field is now called Type. While you type it, it offers the types already in the drawing.
- **Properties.** Give a block named properties (owner, SLA, repository, cost, anything) in the new Properties section of the side panel. When other objects of the same type have properties this one lacks, their names are offered as one-click buttons, so every object of a type shares one schema. Find (Ctrl/Cmd+F) searches property values too.
- **Ontology panel** (**Shift+O**, or the cube button in the toolbar). It is read from the drawing itself, so it is always up to date:
  - **object types** with their object counts, colors and properties: each property's inferred kind (text, number, yes/no, link or date) and how many objects fill it;
  - **link types** (source type, link label, target type) with their counts;
  - **data-quality issues**: blocks without a type, objects missing a property their type uses, and links without a label.

  Click a row to select those objects or links and bring them into view. The filter box narrows every list.
- **Ontology exports:** **Export ontology (JSON)** writes the object types, link types, objects and links. **Export ontology as RDF (Turtle)** writes OWL classes, data and object properties, and the individuals, for Protégé, graph databases and other semantic tools. The structured JSON export now includes block properties.
- Properties are saved in the drawing as a new optional `properties` field (see [docs/FORMAT.md](docs/FORMAT.md)). Older versions of Block Draw open these drawings, but saving one there drops its properties.

## 0.10.0

Graph tools for system architects:

- **Auto-layout.** Press **L** to arrange the blocks along their links from left to right, or **Shift+L** for top to bottom. With two or more blocks selected only those move; otherwise everything does. Each step of the flow becomes a column (or row), blocks on the same step line up, crossings are reduced, separate groups sit side by side, and unlinked blocks go in a row after them. Blocks stay in their frames, and a frame grows if they need more room. Bends you added to the moved links are removed. It is one undo step.
- **Graph panel** (**Shift+G**, or the new graph button in the toolbar). It has the two layout buttons and an analysis of the diagram: block, link and group counts, entry and exit points, and density. It also lists:
  - the **critical path** (the longest chain of links);
  - every **loop** (blocks that depend on each other in a circle);
  - **unlinked blocks**;
  - the five most-connected **hubs**;
  - with two blocks selected, the **shortest path** between them (following link direction where it can).

  Click a row to highlight it on the canvas; Esc clears it.
- **Graph exports**, in the export menu and the command palette:
  - **Mermaid** (.mmd), plus **Copy as Mermaid for a note**, which Obsidian draws when you paste it;
  - **Graphviz DOT** (.dot);
  - **PlantUML** (.puml);
  - **GraphML** (.graphml), which yEd, Gephi, Cytoscape and NetworkX open.

  Frames become subgraphs, clusters, packages or nested graphs. Block shapes, tags and colors, and link labels, direction and dashes are kept.

## 0.9.1

- **New block drawing is easy to find when you right-click a folder.** It used to sit near the bottom of the menu, after "Show in system explorer"; it now comes right after New note, New folder and New canvas. It creates the drawing inside that folder.
- **The New drawing command and ribbon button create the drawing in the folder you selected** in the file explorer (when that is where you are), instead of always using the folder of the open note. On the newest Obsidian, a plain click on a folder does not mark it as selected, so use the folder's right-click menu there.

## 0.9.0

For drawing:

- **Edit a table in place.** Double-click a table: Tab moves to the next cell, Enter to the next row, and the small bar above it adds or removes a row or column at the cursor. Esc or a click outside saves, as one undo step.
- **Drop image files on the canvas** and they become pictures where you drop them.

For system architects:

- **Find (Ctrl/Cmd+F, or the magnifier in the toolbar).** Search titles, tags, descriptions, comments, table cells, frame titles and link labels. Enter and Shift+Enter walk through the matches; each is selected and brought into view.
- **Alignment guides.** While you drag blocks, a dashed line shows where their edges or centers line up with another block's. They only show alignment; the grid still decides where a block lands.

For presenters:

- **Speaker notes.** A frame's description is shown under its slide; **N** hides and shows the notes.
- **A timer** next to the slide number, and **B** to blank the screen while you talk.
- **N** no longer goes to the next slide (it is the notes key now); →, Space and Enter still do.

## 0.8.0

- **Paste pictures and tables.** Paste a picture (a screenshot, an image copied from a web page) and it appears in the middle of the view as a block: move it, resize it (a corner keeps its proportions), connect it, put it in a frame, copy it, present it, export it to SVG and PNG. Paste a table copied from a spreadsheet, a web page, a note or a Markdown table and you get a table block with a header row. **Paste** in the right-click menu does the same where there is no keyboard. Large pictures are scaled down (to at most 1600 px) so a drawing file stays small, and pictures are saved inside the drawing. Pasting text or Block Draw's own copies works as before. Tables are included in the structured JSON export.
- A drawing with pictures or tables opens in older versions of Block Draw as plain blocks, and saving it there removes the pictures and tables. See [docs/FORMAT.md](docs/FORMAT.md).

## 0.7.0

Tablet mode gets the pen features from issue #11. Nothing changes on a computer or with tablet mode off, apart from the new Eraser tool.

- **The pen's button erases.** In tablet mode, hold the pen's button (or use the eraser end of a pen that has one) and draw over blocks and links: they turn red, and are deleted together when you lift the pen, in one undo step. A block takes its links with it, as with the Delete key; frames are never erased this way. The button no longer opens the context menu; a long press still does.
- **Test your pen** in **Settings → Block Draw → Touch and pen** shows what your device reports for a pen, a finger or the mouse, so you can check that holding the button says “erases”.
- **A hand resting on the screen is ignored** while the pen draws, and for a moment after it lifts. If the hand touched down first and moved something, that is undone as soon as the pen touches the screen.
- **One finger: draws or moves the drawing.** A new setting for tablet mode. **Draws** works as before. **Moves the drawing** lets a finger drag pan the drawing, so you draw with the pen; taps and double taps work as before.
- **Hide the properties panel.** In tablet mode the toolbar has a button that hides the panel, which otherwise opens with every selection, and shows it again.
- **Eraser tool (E)**, on every device: drag over blocks and links with the mouse, a finger or a pen to erase them. Frames stay, and Esc during a stroke keeps everything.

## 0.6.2

- **Tablet mode: drawing with a finger or pen no longer opens Obsidian's menus.** On a phone or tablet, Obsidian opens the left sidebar when a finger moves quickly to the right, the right sidebar when it moves to the left, and the quick switcher when it moves down. Inside a drawing that movement is drawing, so moving a block or drawing a frame kept opening them, with a finger and with a pen. Tablet mode keeps these gestures out of the drawing; swipe in from the very edge of the screen to open a sidebar. It is a new setting under **Settings → Block Draw → Touch and pen**: **Automatic** (the default) turns it on for phones and tablets and leaves computers as they were, and **On** and **Off** choose for yourself. Long-press menus, double-tap and pinch to zoom work as before.

## 0.6.1

- **The show/hide eyes are visible on dark themes again.** With a dark accent color on a dark theme, or a dark theme whose secondary text is very dim, the eyes next to Description and Comment in the side panel could not be seen (light themes were fine). The same went for the active tool, the selected option in a row of options, and the shortcut keys in the help panel. On dark themes these now use a lightened accent, and the hidden eye follows the theme's normal text color. Light themes look as before.

## 0.6.0

- **Bend a link.** Select a link and drag one of the small dots on it: the link now passes through the point where you drop it. Add as many bends as you need, drag a filled dot to move a bend, double-click it to remove it, or press **Reset route** (in the panel or the right-click menu) to let the line find its own way again. Elbow links keep their right angles, curved links stay smooth, and the bends move and copy together with the blocks. Each change is one undo step. Double-clicking the middle of a link still edits its label.
- **Bring to front and Send to back work across blocks and links.** They used to reorder blocks only among blocks and links only among links, and every link stayed above every block, so a label block sitting on a line could not be brought in front of it, and a link could not be sent behind a block. Now **Bring to front** puts a block above the links, and **Send to back** puts a link behind the blocks (and the other way round). Nothing changes in drawings that do not use them: links are still above blocks, so a container block never hides the links inside it.
- The new bends and layers are saved in the drawing file (`waypoints` on links, `behind` on links, `inFront` on blocks; see [docs/FORMAT.md](docs/FORMAT.md)) and are drawn in PNG and SVG exports, embedded drawings and presentations. They are written only when used, so drawings that do not use them are saved exactly as before, and older versions of Block Draw open the new files (without the bends and layers). Excel and Google Sheets exports lay links out on a grid and ignore them.

## 0.5.0

What you may notice:

- **Secrets stay on your device.** The Apps Script secret and the OAuth client secret are no longer saved in the plugin's settings file (`data.json`), which syncs with your vault. On the first start of 0.5.0 they move into Obsidian's secret storage on that device (this vault's local storage before Obsidian 1.11.4), where the Google sign-in already was. On your other devices, enter them once in **Settings → Block Draw → Google Sheets**; a device that still finds them in its copy of `data.json` moves them the same way.
- **Links open safely.** A block's link to a web page or an email address opens as before. An `obsidian://` link now asks first and shows where it goes, and other kinds of links (such as `file://`) are no longer opened, because a drawing can come from someone else. Links are kept in the file as written.
- **A checked Apps Script address.** The web app address must start with `https://`, and an address outside `script.google.com` is used only after you confirm it.
- **The settings file keeps only what you changed**, so a default that improves in a later release reaches you even if you saved your settings before.
- **Ctrl/Cmd+Enter follows the selected block's link.** It was meant to, but never worked.
- The keyboard shortcuts list (press **?**) is grouped by task and lists every shortcut.
- The structured JSON export is much faster on large drawings: it slowed down sharply beyond a few thousand blocks.
- The description of **Blocks outside frames** says the tab is called Unframed.

Inside (drawings and exports are unchanged):

- The file format and every export are locked by golden files, and [docs/FORMAT.md](docs/FORMAT.md) lists every field with the release that added it.
- Shapes, keyboard shortcuts, settings and exports are each one table with one row per item. Menus, the help panel, the settings tab, tooltips and the docs are built from the rows.
- Every network request goes through one gateway that allows only https, and only to the hosts the features declare (a setting's hosts only while it is on).
- The editor's largest file is split by concern, from 1401 to 727 lines.
- `npm run lint` also checks which folders may import which, and size budgets. CI pins its actions to commits, limits its token and audits the runtime dependency, and Dependabot proposes updates. See [SECURITY.md](SECURITY.md) and the decision records in [docs/adr](docs/adr/README.md).

## 0.4.6

- The JSON, Excel and Google Sheets exports leave out what is not about the diagram. JSON (format version 2): no colors or other styles, no positions or sizes, no line routing or anchor sides, no shown/hidden flags, and no drawing name or timestamp. Excel and Google Sheets: the Blocks table no longer has Fill and Size columns, the Connections table no longer has a Line column, and the Index sheet no longer starts with the drawing's name and an export-date line. The sheet for blocks that are not in a frame is now called **Unframed** instead of Canvas. The raw JSON format is unchanged: it is still the drawing file.
- Tags are in every table: a Tag column next to the title in each frame's text table (and the tag above the title in the drawn block), and next to Block in the Blocks table. They were already in the JSON.
- A more compact side panel. The wide Hidden / Shown buttons for a block's description and comment are now a small eye button in the label row (the field is dimmed while hidden). Short option rows (palette, depth, text size and alignment, line type, arrowheads and so on) are one joined control, the section labels and dividers are tidier, and color swatches wrap into even rows so the custom color picker no longer sits alone.

## 0.4.5

- No change in how Block Draw works. This release tidies what the community directory's automated review looks at: the message shown when the web fonts cannot be downloaded no longer starts with the plugin name, the web font loader uses async/await, and the project's lint now also runs the directory's stylesheet checks (no `!important`, no CSS that Obsidian 1.5 does not support).

## 0.4.4

- Text alignment: a block's text can now sit at the **top**, **middle** or **bottom** of the block (a new row under **Text** in the properties panel), as well as left, center or right. Existing drawings keep their text in the middle.
- Blocks inside another block: the links between them are now drawn above the container, so they stay visible, and they can be selected. A link never takes clicks away from the two blocks it connects.
- Web fonts are now opt-in. Block Draw used to load Inter, Roboto, Open Sans, Montserrat and Lato from Google Fonts whenever Obsidian started, and again for every note embed. It now contacts Google for fonts only if you turn on **Load web fonts from Google Fonts** in **Settings → Block Draw** (off by default). Without it the fonts installed on your device are used, and the font picker says so. SVG exports import the fonts only when the setting is on, and text is measured and wrapped again once the fonts have arrived.
- Fixes for the Obsidian plugin review: no `!important` in the stylesheet, Obsidian's `createEl` instead of `document.createElement`, scrollbars styled without `scrollbar-width` and `scrollbar-color` (Obsidian 1.4 only partly supports them), and no `moment` call.
- Docs: a shorter README that lists the current features, with the detail in `docs/DESIGN.md`.

## 0.4.3

- Presentation mode: clicking a comment badge now shows or hides that comment. It only changes what is on screen, so the drawing file is never modified, and the saved open/closed state is back when you leave the presentation.
- Block descriptions can be shown or hidden, like comments: a **Hidden / Shown** switch above the Description field in the properties panel, and **Hide description** / **Show description** in a block's right-click menu. A hidden description is not drawn (canvas, embeds, SVG and PNG exports, or the Excel and Google Sheets grid) and does not count towards the block's height, but the text is kept: it is still in the JSON export (`descriptionOpen`), the Blocks tab and each frame's text table.
- Animated **Flow** on a link with arrowheads at both ends now runs both ways: the link is drawn as two parallel lanes whose dashes move in opposite directions (also while a dependency trace animates it). A link with an arrowhead only at its start now flows toward that arrowhead instead of away from it.

## 0.4.2

- Added the **10 most used fonts in the world for business presentations** (Inter, Segoe UI, Roboto, Arial / Helvetica, Calibri, Aptos, Open Sans, Montserrat, Lato, Georgia) with cross-platform fallback stacks.
- Typography styling applies to block **Titles**, **Descriptions**, **Tags**, and **Links**.
- Added a Font Family dropdown in the properties panel under the **Text** section with font names and business role descriptions.
- Dynamic font-aware text measurement and auto-fit block heights.
- Live typography preview in the in-place text editor while editing.
- Embedded font stylesheet in standalone SVG exports.
- Maintained 100% backward compatibility with existing drawings defaulting safely to Inter.

## 0.4.1

- Renamed the **Executive 3D** theme to **3D** across themes, context menus, and documentation while maintaining backward-compatible "executive" aliases.
- Added a matching **3D** color palette for quick color picking.
- Calibrated 3D block shadows: tightened extrusion projection, capped max depth, and significantly reduced drop shadow spread and blur footprint.
- Presentation mode: added a real-time floating spotlight legend displaying the root focus block, upstream dependencies (amber badge), downstream dependencies (emerald badge), and a clear button.
- Presentation mode: added an on-screen Presentation Guide & shortcut cheat sheet (`?` key or bottom bar button).
- Softened trace glows and drop shadow filters in CSS to eliminate visual noise.
- Preserved scroll position in the properties panel when editing properties or switching themes/palettes.
- Documented keyboard shortcuts (`G`, `R`, `C`, `?`) in the help dialog.

## 0.4.0

- Themes: one-click **Executive 3D**, **Minimal**, **Futuristic** and **Classic** looks for the whole drawing or the selection (right-click the canvas, the properties panel's Quick theme buttons, or the command palette). Color-coded groups stay grouped, and it is one undo step.
- Palettes: the properties panel's swatches can switch between Classic, Minimal and Futuristic colors.
- 3D effect for blocks (raised tiles with a top-lit face and soft shadow; neon sides and glow on dark fills) and for links (shadow and sheen). Toggle it in the properties panel, the right-click menu, or with the *Toggle 3D effect* command. Shown in embeds and SVG/PNG exports.
- Presentation mode (P): full screen, an overview slide then one slide per frame, laser pointer, light or dark stage, click a block to spotlight it. Read-only, and the view is restored afterwards.
- Dependency tracing (T): highlights everything upstream and downstream of the selected block and fades the rest.
- Animated flow on connectors, to show the direction data moves.
- Tags: a technology or role shown above a block's title, exported in JSON (`tag`) and as a Tag column on the workbook's Blocks tab.

## 0.3.1

- Google Sheets export: when the Apps Script web app replies with something other than JSON — most often because its deployment's "Who has access" isn't set to "Anyone", or the web app address is the editor's `/dev` test link instead of the deployed `/exec` one — the error now says exactly what's wrong and how to fix it, instead of just "did not return JSON (HTTP 200)".

## 0.3.0

- The Excel and Google Sheets exports no longer show internal element ids anywhere (the "ID" column on the Blocks and Connections tabs is gone).
- Each frame's sheet now has a plain-text table beside its grid listing its blocks — Block Title, LinkTo, LinkFrom, Block Description and Notes — so the frame's content reads without the diagram. The Canvas tab (unframed blocks) gets the same table.

## 0.2.0

- Comments: add a note to any block or connector from the properties panel. A badge on the canvas shows it exists; click the badge, the panel's Shown/Hidden toggle, or the right-click menu's Show/Hide comment to expand or collapse it. The open/closed state is saved with the drawing, so an expanded comment stays visible in read-only embeds and in SVG/PNG exports.
- Comments are included in the JSON export (`comment`/`commentOpen` on blocks and connections), as a "Comment" column in the Excel and Google Sheets exports, and as part of the hover note on a frame's grid sheet.

## 0.1.1

- Releases now ship exactly `main.js`, `manifest.json` and `styles.css`, signed with GitHub artifact attestations, and nothing else.
- Removed two unnecessary `!important` rules in the stylesheet.
- No functional changes to the plugin itself.

## 0.1.0

First release.

- Canvas editor for block diagrams: titled blocks in eight shapes, connections (elbow, straight or curved, with labels and arrowheads), frames, grid and snapping, undo/redo, copy/paste, align and distribute, keyboard shortcuts, touch and pinch-zoom.
- Links between frames: link a block to a frame, a frame in another drawing, a note or a URL. Ctrl/Cmd+click follows the link and Alt+← goes back. `[[Drawing.blockdraw#Frame]]` opens a drawing at a frame.
- Google Sheets export: one tab per frame with clickable links between tabs, plus index, blocks and connections tabs. Exporting again updates the same spreadsheet. Works through an Apps Script web app you deploy (desktop and mobile) or by signing in with a Google account (desktop).
- Excel (.xlsx), JSON, SVG and PNG exports of the whole drawing or the selected frame.
- `blockdraw` code blocks show a live preview of a drawing, or of one frame, inside a note.
- Follows the light and dark themes. Requires Obsidian 1.5 or later.
