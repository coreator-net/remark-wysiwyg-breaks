# @coreator/remark-wysiwyg-breaks

A [remark](https://github.com/remarkjs/remark) plugin that preserves line breaks and empty lines exactly as users intended — achieving true WYSIWYG (What You See Is What You Get) behavior for Markdown.

## Problem

In standard Markdown:
- A single line break is ignored (treated as a space)
- Multiple empty lines are collapsed into one paragraph break

This plugin fixes that by:
1. Adding two trailing spaces (hard break) to content lines
2. Converting consecutive empty lines to `<br>` tags

Since every empty line is visible, no block may need an empty line to end.
So the plugin also changes two block rules in the parser (2.0.0):

3. An HTML block started by a block-level tag (`<div>`, `</div>`, `<p>` …) or by
   any other tag alone on its line ends at that line; the lines below stay Markdown
4. Indented code starts only with a Tab; leading spaces are indentation of the text

## Installation

```bash
npm install @coreator/remark-wysiwyg-breaks
```

## Usage

### With unified/remark

Use the plugin **after `remark-parse`** (it wraps that parser), or instead of it.
It adds the block rules to the parser and preprocesses the source before parsing,
so pass the source as is:

```ts
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeStringify from 'rehype-stringify'
import remarkWysiwygBreaks from '@coreator/remark-wysiwyg-breaks'

const html = unified()
  .use(remarkParse)
  .use(remarkWysiwygBreaks)
  .use(remarkGfm)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeStringify)
  .processSync(markdown)
```

### Migrating from 1.x

1.x was used by calling `preprocessMarkdown` on the source before the pipeline.
That only does the line-break part: the block rules (3, 4 above) live in the
parser and need the plugin.

```diff
 unified()
   .use(remarkParse)
+  .use(remarkWysiwygBreaks)
   .use(remarkGfm)
   …
-  .processSync(preprocessMarkdown(markdown))
+  .processSync(markdown)
```

### Lower-level exports

- `preprocessMarkdown(source, options)`: the source rewrite alone (line breaks, empty lines)
- `wysiwygSyntax()`: the micromark extension alone (block rules)

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `preserveFrontmatter` | `boolean` | `true` | Whether to preserve YAML / TOML frontmatter without processing (strict detection, see below) |
| `preprocess` | `boolean` | `true` | Plugin only. `false` adds only the block rules to the parser; run `preprocessMarkdown` on the source yourself (see below) |

### Block rules only (`preprocess: false`)

Some hosts parse a body that is no longer the whole file. Nuxt Content /
`@nuxtjs/mdc` strips the frontmatter before remark runs, so the plugin's
preprocessing would not see it and could not protect user text that merely looks
like frontmatter. Run the line-break pass on the whole file first and let the
plugin add only the block rules:

```ts
// before parsing, on the whole file (e.g. Nuxt Content `content:file:beforeParse`)
file.body = preprocessMarkdown(file.body, { preserveFrontmatter: true })

// remark plugins
unified().use(remarkParse).use(remarkWysiwygBreaks, { preprocess: false })
```

### Frontmatter detection

Only a strict frontmatter block is preserved: a leading `---` (YAML) or `+++`
(TOML) block whose first non-blank, non-comment line is a setting, and whose
every line is a setting (`key: value`, `key = value`, `[table]` — ASCII keys),
a `#` comment, an indented continuation or a YAML `- item`.

Any other leading `---` / `+++` block — e.g. user text such as
`---\nChapter title\n---` — is processed as ordinary content, and a blank line
is put in front of it so a downstream `remark-frontmatter` does not hide it.

```ts
unified()
  .use(remarkWysiwygBreaks, { preserveFrontmatter: false })
```

## How It Works

### Markdown Syntax Lines
The following are recognized as Markdown syntax:
- Headings (`# heading`)
- Lists (`- item`, `1. item`)
- Blockquotes (`> quote`)
- Tables (`| cell |`)
- Horizontal rules (`---`, `***`, `___`)
- Code blocks (` ``` `)

Headings, table rows, rules and code fences are left untouched. Blockquote lines
and list items receive the same hard break as content lines, so `> a\n> b` and
`- a\n  b` render on two lines, as in the editor.

### Content Lines
Non-syntax lines receive two trailing spaces to create hard breaks.

### Adjacent Lines
A line directly below another (no empty line between) always renders as a line
of its own. Where Markdown would pull it into the block above, a bare paragraph
break (no extra height) is inserted first:

| Source | Without the plugin | With the plugin |
|---|---|---|
| `> q\nP`, `- a\nP` | `P` joins the quote / list item (lazy continuation) | `P` is a paragraph |
| table, then `P` (no pipe) | `P` becomes a table row | `P` is a paragraph |
| `A\n---` | `A` becomes a heading (setext) | `A`, then a rule |
| `A\n===`, `A\n-` | `A` becomes a heading (setext) | `A`, then the literal text |

### Leading Indentation

The editor keeps the half-width spaces typed at the start of a line and never
turns them into an indented code block. Markdown drops 1–3 of them and makes a
code block of 4 or more. Outside a list the plugin therefore rewrites them:

| Line | Handling |
|---|---|
| line starting with a Tab at the start of a block | indented code (2.0.0), with the following lines indented 4+ columns and the empty lines between them; left untouched |
| paragraph line with leading spaces (or a Tab right below paragraph text, which continues it) | the same width in U+00A0 (Tab stops every 4 columns), so the indentation shows |
| list item, quote, heading, table row or HTML block indented 4+ columns | indentation removed, so it stays that syntax instead of becoming code |
| indented line below a list item | untouched — it belongs to that item, and the parser aligns it with the item text |
| inside a raw block (see below), or full-width spaces (U+3000) | untouched |


### Empty Lines

Every empty line becomes one `<br>`, whatever blocks it sits between — a
heading, blockquote, list, table, rule or code block included. With paragraph
margins set to 0, the rendered gap between two blocks is always *empty lines + 1*
lines, matching what the editor shows.

| Previous line | Next line | Empty line count | Result |
|---------------|-----------|------------------|--------|
| any | any | 1+ | `<br>` per empty line |
| list item | line indented to the item's text column | 1+ | `<br>` per empty line, **inside** the item (see below) |
| list item | same-kind or nested list item, or code block in the item | 1 | paragraph separator only (see below) |
| list item | same-kind or nested list item | 2+ | `<br>` per empty line (the list is split) |

**Empty lines inside a list item.** In `- a\n\n\n  more` the indented line
belongs to the item, as in the editor. The empty lines become one `<br>` line at
the item's text column with no blank line around it (`- a\n  <br><br>\n  more`),
so the list stays whole and the empty lines still show. A line indented less
than the item's text column (`1. a\n\n  P`: `P` needs 3 columns) ends the list.

**Exception — a single empty line between items.** In `- a\n\n- b`, the empty
line makes a loose list. Injecting `<br>` there would split the list in two, so
the line is left to the parser and does not show in the preview. Items with a different
marker (`-` then `*`, `1.` then `1)`) already start a new list, so they get the
`<br>` as usual.

### Raw Blocks

Fenced code (```` ``` ```` and `~~~`, also inside lists and blockquotes, also
unclosed) and HTML blocks with an end marker of their own (`<pre>`, `<script>`,
`<style>`, `<textarea>`, `<!-- -->`, `<?…?>`, `<!X…>`, CDATA) keep their content
as typed: no hard breaks, no `<br>` for empty lines. Their ranges come from the
parser (2.0.0); 1.x only recognised ```` ``` ```` pairs by text.

### Inline HTML Tags (`<i>`, `<em>`, `<b>`, etc.)

A standalone HTML inline tag on its own line (e.g. `<i>` with nothing else on the line) would normally trigger a CommonMark Type 7 HTML block, causing all line breaks inside to collapse. This plugin handles it automatically:

**Single-paragraph** — tag is merged onto the next line:

```markdown
<i>
content line
more content</i>
```

**Multi-paragraph** — tag is distributed to each paragraph's first and last line, producing valid `<p><i>…</i></p>` for every paragraph:

```markdown
<i>
First paragraph line 1
First paragraph line 2

Second paragraph.</i>
```

Renders as:

```html
<p><i>First paragraph line 1<br>First paragraph line 2</i></p>
<p><i>Second paragraph.</i></p>
```

Markdown syntax inside the block (bold, inline code, etc.) continues to work normally.

Only inline tags are merged or distributed. A block-level tag line is an HTML
block of its own line (below), and `<pre>` &co. are raw blocks.

### HTML Blocks (`<iframe>`, `<img>`, `<div>` …)

A CommonMark HTML block of type 6 (a block-level tag) or 7 (any other tag alone
on its line) runs until the next empty line, so the lines below it are raw HTML:
no Markdown, line breaks collapsed. Ending it would take an empty line, which
shows here. So in the parser (2.0.0) such a block is **only its own line**:

```markdown
<div style="text-align: center">
**centred and bold**
- a list works too
</div>
```

```html
<div style="text-align: center">
<p><strong>centred and bold</strong></p>
<ul>
<li>a list works too</li>
</ul>
</div>
```

The tags still nest in the HTML output (rehype-raw / the browser pair them),
also inside list items and blockquotes. Content after the tag on the same line
stays raw (`<p>**x**</p>` shows the asterisks), as in CommonMark. A lone tag
right below paragraph text continues the paragraph (type 7 cannot interrupt one).

| Source line | Handling |
|---|---|
| `<iframe …></iframe>` (closed on the line) | prefixed with `<span></span>`, so it is an inline element in a paragraph, like `<video>` |
| a lone `<img …>` / `<input …>` / `<wbr>` | prefixed with `<span></span>`, same as above |
| any other block-level tag line, or a lone tag | an HTML block of that line only |

## Changelog

See [CHANGELOG.md](./docs/CHANGELOG.md).

## License

MIT
