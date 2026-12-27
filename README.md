# @coreator/remark-wysiwyg-breaks

A [remark](https://github.com/remarkjs/remark) plugin that preserves line breaks and empty lines exactly as users intended — achieving true WYSIWYG (What You See Is What You Get) behavior for Markdown.

## Problem

In standard Markdown:
- A single line break is ignored (treated as a space)
- Multiple empty lines are collapsed into one paragraph break

This plugin fixes that by:
1. Adding two trailing spaces (hard break) to content lines
2. Converting consecutive empty lines to `<br>` tags

## Installation

```bash
npm install @coreator/remark-wysiwyg-breaks
```

## Usage

### With unified/remark

```ts
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkWysiwygBreaks from '@coreator/remark-wysiwyg-breaks'
import remarkHtml from 'remark-html'

const markdown = `Line 1
Line 2

Line after one empty line


Line after two empty lines`

const result = await unified()
  .use(remarkWysiwygBreaks)
  .use(remarkParse)
  .use(remarkHtml)
  .process(markdown)

console.log(String(result))
```

### Standalone preprocessing

You can also use the preprocessing function directly:

```ts
import { preprocessMarkdown } from '@coreator/remark-wysiwyg-breaks'

const processed = preprocessMarkdown(markdown)
```

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `preserveFrontmatter` | `boolean` | `true` | Whether to preserve YAML / TOML frontmatter without processing (strict detection, see below) |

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
| paragraph line with leading spaces / Tabs | the same width in U+00A0 (Tab stops every 4 columns), so the indentation shows |
| list item, quote, heading, table row or HTML block indented 4+ columns | indentation removed, so it stays that syntax instead of becoming code |
| indented line below a list item | untouched — it belongs to that item, and the parser aligns it with the item text |
| inside a fenced code block, or full-width spaces (U+3000) | untouched |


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

### HTML Blocks (`<iframe>`, `<img>`, `<div>` …)

A CommonMark HTML block runs until the next blank line, so the line directly
below it is passed through as raw HTML (no Markdown, and after an `<iframe>` it
even stays on the same visual line). The plugin prevents that:

| Source line | Handling |
|---|---|
| `<iframe …></iframe>` (closed on the line) | prefixed with `<span></span>`, so it is an inline element in a paragraph, like `<video>` |
| a lone `<img …>` / `<input …>` / `<wbr>` | prefixed with `<span></span>`, same as above |
| a block tag closed on the same line, e.g. `<div align="center">x</div>`, `<hr>` | a bare paragraph break is inserted before the next line |
| `<div …>` and `</div>` each on a line of their own (1.3.0) | the content between them is processed as Markdown on its own (each line on its own line, empty lines as `<br>`); the tags become HTML blocks of their own, so `<div style="text-align: center">` centres Markdown, images included |
| any other HTML block spanning several lines (`<details>` …) | left untouched |

## Changelog

See [CHANGELOG.md](./docs/CHANGELOG.md).

## License

MIT
