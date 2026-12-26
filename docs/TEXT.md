# Diagrams as text

A drawing can be written as text. The same text works in three places:

- **in a note**, inside a `blockdraw` code block, which shows the diagram;
- **beside a drawing**, in the text panel (**Shift+T**), where the text and the canvas follow each other;
- **on the clipboard**: *Copy as text for a note* in the export menu writes it, and pasting such a code block on a canvas draws it.

````markdown
```blockdraw
frame Placing an order
  Shop website [Next.js] -> Order service [Go]: checkout
  Order service -> Card payment [Stripe]: charge
  Order service -> Orders [PostgreSQL] (database)

frame After payment
  Order service ..> Paid orders [Queue]: paid
  Paid orders -> Warehouse, Confirmation email

Order service: owner = Orders team, link = [[Order API]]
Warehouse: color = green
```
````

## Links and blocks

| You write | You get |
| --- | --- |
| `A -> B` | two blocks and a link. Naming a block creates it. |
| `A -> B: checkout` | the same, with a label on the link |
| `A -> B -> C` | a chain |
| `A -> B, C` | a link from A to each of B and C |
| `A <- B` | a link from B to A |
| `A <-> B` | arrowheads at both ends |
| `A -- B` | no arrowhead |
| `A ..> B` | a dashed link (`..`, `<..>` and `<..` work too) |
| `A ~> B` | a link with moving dashes (`~~`, `<~>` and `<~` work too) |
| `A` | a block on its own |

Arrows with a head need no spaces around them. `--`, `..` and `~~` do, so names such as "sign-in" and "v1..2" stay whole. `-->` and `-.->` mean the same as `->` and `..>`.

Upper and lower case make no difference when a block is named again.

## Type and shape

Put the type in square brackets and the shape in round ones, after the name. Once is enough; other lines can use the name alone.

```
Orders [PostgreSQL] (database)
```

Shapes: `rounded` (what you get without one), `rectangle`, `ellipse`, `decision`, `hexagon`, `input`, `database`, `text`. Round brackets with anything else in them are part of the name.

## Frames

`frame` and a name start a frame. The indented lines below it belong in it, up to the next line that isn't indented. Text after a colon is the frame's description, which the presentation shows as notes.

```
frame Placing an order: From the website to the warehouse
  Shop website -> Order service
```

A block belongs to the frame where it is first named, or where it has a line of its own.

## Descriptions and properties

```
Orders: Keeps every order for seven years
Orders: owner = Data team, link = [[Orders database]], color = yellow
```

Text after the colon is the description. `name = value` pairs are the block's properties. A few names have a meaning of their own:

| Name | Value |
| --- | --- |
| `link` | `[[a note]]`, a web address, or `frame Name` for a frame in the same text |
| `color` | `blue`, `green`, `yellow`, `orange`, `red`, `pink`, `violet`, `grey`, `white`, `none` or `#rrggbb` |
| `comment` | a comment, shown behind the badge |
| `description` | the description, when there are properties too |
| `type`, `shape` | the same as the brackets after the name |

## The whole diagram

| You write | You get |
| --- | --- |
| `layout right`, `layout down` | everything arranged along the links in that direction. Without this line only new blocks are placed. |
| `theme minimal` | a theme: `classic`, `minimal`, `3d` or `futuristic` |
| `height: 320` | in a note: the largest height, in pixels |
| `# …` or `// …` | a remark, which is not drawn |

## Short names and odd names

`db = Order database` gives a block a short name that other lines can use. Two blocks with the same name are told apart this way.

A name that holds a comma, an arrow, `=`, square brackets or a colon followed by a space goes in quotes: `"Orders, returns" -> Billing`. Inside quotes, `\n` is a line break, and `\"` and `\\` are a quote and a backslash.

## What happens to the drawing when the text changes

- A block whose name is still in the text stays where it is, with its size, colors, picture, table and comment.
- A new block goes next to what it is linked to, in the nearest free place in its frame. A full frame grows, and what is in the way moves over.
- A block that moves to another frame, or whose text no longer fits, is placed the same way.
- Changing a name renames the block, when it is the only change and the block keeps a neighbour. Renaming several blocks at once replaces them.
- A block that is no longer in the text is deleted. Undo brings it back.
- Links get bends where they would run through a block.

The panel waits for a short pause in typing. If a line can't be read, it says which one, and the drawing waits until it is fixed. In a note, the lines that can be read are drawn, and the others are listed below.

The file still holds the drawing itself, not the text. Remarks, blank lines and your order of lines are kept while the panel is open and are gone when you open it again. Positions, sizes, fonts and line styles don't appear in the text.

## Mermaid

Paste a Mermaid flowchart (`flowchart` or `graph`) on a canvas to get blocks, or in the text panel to get text. Shapes, labels, subgraphs, fills (`style`, `classDef`) and web links are read. Other Mermaid diagrams, such as sequence diagrams, are not. A subgraph becomes a frame. Links to a whole subgraph are left out, and a message says so.
