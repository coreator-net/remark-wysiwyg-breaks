# Changelog

## [2.1.0] - 2026-12-27

### Features

#### `preprocess: false`: add only the block rules

`.use(remarkWysiwygBreaks, { preprocess: false })` adds the block rules to the parser
and leaves the parser alone; the caller runs `preprocessMarkdown` on the source.
For hosts whose remark sees a body without its frontmatter — Nuxt Content /
`@nuxtjs/mdc` strips it first, so the line-break pass has to run on the whole
file earlier (`content:file:beforeParse`) to keep protecting user text that only
looks like frontmatter. Replaces the hand-written "push `wysiwygSyntax()`" plugin
artia needed with 2.0.0; the output is identical (checked through mdc's
`parseMarkdown`).

### Bug Fixes

#### `micromark-factory-space` range too wide

`syntax.ts` uses `factorySpaceMinMax`, added in `micromark-factory-space` 2.1.0, but
the dependency was declared `^2.0.0`. An install that deduped to an existing 2.0.x
failed at import (`does not provide an export named 'factorySpaceMinMax'`). Now
`^2.1.0`. The consumers' lockfiles already resolved 2.1.0.

### Tests

Render tests for the option; the whole invariants corpus is also rendered through
`preprocess: false` + caller-side `preprocessMarkdown` and must equal the full plugin.

## [2.0.0] - 2026-12-27

### Breaking

#### Use the plugin, not `preprocessMarkdown` alone

The block rules below live in the parser (a micromark extension), so the source
rewrite alone no longer gives the full dialect. Add `.use(remarkWysiwygBreaks)`
after `remark-parse` and pass the source as is (README, "Migrating from 1.x").
The 1.x plugin rewrote `file.value` after parsing and had no effect; it now
wraps the parser.

### Behaviour Change

Premise: every empty line shows (one line of height), so no block may need an
empty line to end.

#### HTML blocks of types 6 and 7 end at their own line

**Problem:** In CommonMark, `<div …>` (or any block-level tag, or a lone tag
such as `<span>`) starts an HTML block that runs to the next empty line: the
content below is raw — no Markdown, line breaks collapsed, the line after
`</div>` swallowed. The usual workaround, empty lines inside the `<div>`, shows
those lines as `<br>` here. So no wrapper (for example to centre text) could
hold Markdown.

**Fix:** In the parser, such a block is only its own line; the lines below are
Markdown and the tags nest in the HTML output, also inside list items and
blockquotes. A block-level tag with empty lines between it and its end tag is
no longer distributed to every paragraph; only inline tags are. The bare
paragraph break inserted after a one-line HTML block is gone (the parser ends
the block), which also stops a one-line HTML block in a list item from making
the list loose.

#### Indented code only with a Tab

**Problem:** The editor (edios) makes a line starting with a Tab at the start
of a block an indented code block; 1.2.0 expanded that Tab to U+00A0 instead.

**Fix:** `codeIndented` is replaced by a construct that requires a leading Tab
(continuation lines may use spaces). Leading spaces stay U+00A0 indentation; a
Tab right below paragraph text continues the paragraph, as before.

#### Raw blocks are found by the parser

**Problem:** Only ```` ``` ```` … ```` ``` ```` was protected, by a regular
expression: `~~~` fences got trailing spaces, `<pre>` with an empty line inside
was split into two `<pre>` elements, comments got `<br>` inside, an unclosed
fence was processed, and an inline ```` ```x``` ```` was taken for a block.

**Fix:** Fenced code and HTML blocks of types 1–5 are located by parsing the
source with the same extension, and kept as typed.

### Tests

Render-level tests in `test/render.test.ts`; 19 new inputs in the
`test/invariants.test.ts` corpus; the test pipelines use the plugin.


## [1.2.0] - 2026-12-18

### Behaviour Change

#### Leading half-width spaces in a paragraph vanished or became a code block

**Problem:** The editor (edios) shows the spaces typed at the start of a line as typed and never creates an indented code block. The preview dropped 1–3 leading spaces, turned a line with 4 or more (or a leading Tab) after an empty line into `<pre><code>`, and stripped them on a paragraph's following lines.

**Root cause:** CommonMark: leading spaces of a paragraph line are not content, and 4+ columns at the start of a block open an indented code block.

**Fix:** Outside a list, a paragraph line's leading spaces / Tabs become the same number of U+00A0 (Tabs expanded to 4-column stops), which the parser keeps and the browser does not collapse. A list item, quote, heading, table row or HTML block indented 4+ columns loses its indentation, so it stays that syntax as in the editor. Indented lines below a list item still belong to that item and are left to the parser; fenced code and full-width spaces are untouched.

#### Empty lines before an indented line in a list item split the list, or vanished

**Problem:** In the editor, a line indented to a list item's text column belongs to that item however many empty lines precede it, and those empty lines show. The preview split the list with 2+ empty lines (the indented line became a separate paragraph, and a following `2.` started a new list), and hid a single empty line.

**Root cause:** The `<br>` run was emitted as a block of its own, which closes the list; for one empty line it was left out to keep the list together.

**Fix:** The `<br>` run is put inside the item: one line at the item's text column, with no blank line around it, so it continues the item's paragraph (`- a\n\n\n  more` → `<li>a<br><br><br>more</li>`). The item whose text column the line reaches is used, so returning to an outer item works. A line indented less than the text column ends the list, as in CommonMark. A single empty line between items or before a nested item / code block is unchanged.

### Tests

Render-level tests in `test/render.test.ts`; 12 new inputs in the `test/invariants.test.ts` corpus; the `<li>` invariant now only flags a `<br>` that ends a paragraph / item (an absorbed run), since a run followed by text is intentional. Verified end to end in arthub-frontend with the real `renderMarkdown`.

## [1.1.0] - 2026-12-08

### Behaviour Change

#### A single empty line next to a heading, blockquote, list or table now shows

**Problem:** With exactly one empty line, and a Markdown syntax line (heading, blockquote, list, table, horizontal rule, code block) on either side, no `<br>` was emitted. Only a paragraph break remained, and since the consuming Viewer sets paragraph margins to 0, that empty line vanished from the preview even though the editor shows it. Two or more empty lines, or one between two plain paragraphs, were rendered correctly.

```
## H              <h2>H</h2>           (editor: 2 lines apart,
                   <p>A</p>             preview: 1 line apart)
A
```

**Root cause:** Deliberate exclusion in the empty-line rule — `emptyLineCount >= 2 || bothContent` — meant to keep the conventional "blank line after a heading" from adding space. It contradicted the package's own rule (one empty line typed, one empty line shown).

**Fix:** Every empty line now becomes one `<br>`, whatever the neighbouring blocks are. The sole exception is a single empty line inside a list — followed by a same-kind item (`- a\n\n- b`) or an indented line (`- a\n\n  more`) — where a `<br>` would split the list; it is left to the parser as before.

```
## H              <h2>H</h2>
                   <br>
A                  <p>A</p>
```

Verified end to end in arthub-frontend (the real `renderMarkdown`, including `rehype-sanitize`, with the `Viewer.vue` styles in Chromium): every affected boundary moved from 1 to 2 lines apart; paragraph↔paragraph and 2+ empty lines are unchanged.

#### A line directly below a blockquote, list, table or paragraph is pulled into that block

**Problem:** The editor shows every line on its own, but several adjacent-line cases were merged or restructured in the preview:

| Source | Before | After |
|---|---|---|
| `> a\n> b` | `a b` on one line | `a` / `b` |
| `- a\n  b` | `a b` on one line | `a` / `b` |
| `> q\nP`, `- a\nP` (lazy continuation) | `P` joined the quote / list item, on the same line | `P` is its own paragraph |
| table, then `P` with no pipe | `P` became an extra table row | `P` is its own paragraph |
| `A\n---` (setext) | `A` became an `<h2>`, the rule vanished | `A`, then `<hr>` |
| `A\n===` / `A\n-` (setext) | `A` became a heading | `A`, then the literal `===` / `-` |

**Root cause:** Blockquote lines and list items are syntax lines, which never received the trailing-space hard break, so the following line became a soft break (rendered as a space). The other cases are CommonMark rules — lazy continuation, GFM table rows continuing until a blank line, setext underlines — that attach the next line to the block above.

**Fix:** Blockquote lines and list items now get the trailing-space hard break too (ignored at the end of a block, so nothing changes there; code-block placeholders are excluded). When the line directly below leaves a blockquote, a list (unindented, not a list item), a table (no pipe), or is a setext underline below a paragraph, a bare paragraph break is inserted first. A paragraph break adds no height, so the gap stays one line, as in the editor. A lone `-` underline is escaped to `\-` so it does not turn into an empty list item.

#### User text wrapped in `---` at the start vanished as "frontmatter"

**Problem:** Downstream `remark-frontmatter` hides any leading `---` … `---` (or `+++` … `+++`) block. A bio or comment that opens with `---\nChapter title\n---` disappeared from the preview, while the editor shows it and counts its characters.

**Root cause:** Frontmatter was recognised by its fences alone — by this package (`/^---\n…\n---\n/`) and by `remark-frontmatter`. Nothing checked whether the inside was actually settings.

**Fix:** Frontmatter parsing is kept, but a block only counts when it is strict frontmatter: its first non-blank, non-comment line is a setting, and every line is a setting, a `#` comment, an indented continuation or (YAML) a `- item`. Settings are YAML `key: value` / `key:` or TOML `key = value` / `[table]`, with ASCII-identifier keys, so prose (`標題文字`, `Hello, world`, `標題: 文字`) never qualifies. Any other leading `---` / `+++` is processed as content and prefixed with a blank line, which renders as nothing but stops `remark-frontmatter` (it only looks at the very first line) from hiding it. TOML (`+++`) blocks are now recognised as well, and a frontmatter block that ends the document no longer gets a `<br>` glued to its closing fence.

Checked against the 53 generated Nuxt Content files in artia (which call this with `preserveFrontmatter: true`): all still recognised as frontmatter.

#### A line directly below an `<iframe>`, a lone `<img>` or a one-line HTML block was swallowed

**Problem:** The editor turns a pasted YouTube URL into a line of `<iframe src="https://www.youtube.com/embed/…"></iframe>`. The line directly below it was rendered as raw HTML: no Markdown (`**bold**` stayed literal), and it sat on the same visual line as the iframe. The same happened below a lone `<img>` line after an empty line, and below a one-line block such as `<div align="center">…</div>` or `<hr>`. After an iframe, a single empty line also vanished (the `<br>` only ended the iframe's line).

**Root cause:** CommonMark HTML blocks run until the next blank line. `<iframe>` and `<div>` start a type-6 block (which can even interrupt a paragraph); a line holding only one complete tag, such as `<img …>`, starts a type-7 block. Everything up to the next blank line is passed through as raw HTML.

**Fix:**
- An `<iframe>…</iframe>` line (tags closed on the line) and a lone `<img>` / `<input>` / `<wbr>` line are prefixed with an empty `<span></span>`. The line no longer starts with a block tag, so it is an ordinary paragraph line with inline HTML — the same as `<video>` / `<audio>` — and hard breaks and empty lines apply as usual.
- After any other type-6 line that closes all its tags on the same line (`<div …>…</div>`, `<hr>`, `<p>…</p>` …), a bare paragraph break is inserted before the next line, and the `<br>` run for following empty lines is emitted outside the block.
- HTML blocks spanning several lines (`<div>` … `</div>`, `<details>` … `</details>`) are left untouched, as before.

If a downstream sanitizer removes the iframe (islas-shared allows embeds from its oEmbed provider list and turns other iframes into links), its line remains as an empty line, matching the editor.

**Note:** Existing content changes layout. Wherever a heading, blockquote, list, table, rule or code block sits one empty line away from its neighbour, the preview now shows one more line; multi-line blockquotes and list items now break where the source breaks. This is why the release is a minor version.

### Tests

Render-level suites for single empty lines next to every syntax block, the list exception (loose lists, ordered lists, indented continuation, nested lists, code blocks inside lists) every adjacent-line case above, and the HTML-block cases (iframe, lone img, one-line div / hr, multi-line blocks unchanged). 42 new inputs added to the invariants corpus. The `<li>` / `<blockquote>` invariants now target injected empty-line `<br>` runs (consecutive, or at the end of a paragraph) instead of any `<br>`, since hard breaks inside them are now expected.

---

## [1.0.5] - 2026-10-03

### Bug Fixes

#### Injected `<br>` absorbed by tables, lists and blockquotes

**Problem:** When two or more empty lines followed a table, list or blockquote, the injected `<br>` run was swallowed by that block instead of standing on its own. Tables were the most visible: the `<br>` line became an extra row of empty cells.

```
| a | b |        <table>…<tbody>
|---|---|          <tr><td>1</td><td>2</td></tr>
| 1 | 2 |   →      <tr><td><br><br></td><td></td></tr>   ← phantom row
                 </tbody></table>

+ A         →    <ul><li>A<br><br></li></ul>            ← breaks inside <li>
> q         →    <blockquote><p>q<br><br></p></blockquote>
```

**Root cause:** The empty lines are replaced by a `<br>` line emitted directly after the preceding line, with no blank line in between. Tables, lists and blockquotes all continue into the following non-blank line (extra table row / lazy continuation), so the `<br>` line was parsed as part of that block rather than as its own.

**Fix:** Track whether the preceding line belongs to a container block (list, blockquote, or a GFM table opened by a delimiter row) and emit a blank line before the `<br>` run to close it. Paragraphs are deliberately excluded — letting the `<br>` run join the preceding paragraph is the intended behaviour and is unchanged.

Container detection covers both ordered list delimiters (`1.` and `1)`) and GFM tables written without leading pipes.

**Note:** A list split by two or more empty lines now renders as separate `<ul>`/`<ol>` elements. Explicit numbering is preserved via `start` (`1.` … `2.` → `<ol>` + `<ol start="2">`), but a source that writes `1.` for every item will no longer be renumbered automatically.

### Tests

Added render-level test suites (`test/render.test.ts`, `test/invariants.test.ts`). The existing tests only asserted the string returned by `preprocessMarkdown`, which cannot reveal how a downstream parser re-attributes the injected `<br>` — the class of bug above was invisible to them. The new suites run a corpus of Markdown structures through the same unified pipeline as `islas-shared/markdown/Viewer.vue` and assert structural invariants on the rendered HTML.

---

## [1.0.4] - 2026-04-17

### Bug Fixes

#### Multi-paragraph `<i>` blocks rendered with inconsistent HTML structure

**Problem:** When an HTML inline tag (e.g. `<i>`) appears on its own line and spans multiple paragraphs (blank lines between opening and closing tag), only the first paragraph was wrapped correctly as `<p><i>…</i></p>`. Subsequent paragraphs were rendered as `<i><p>…</p></i>` — an invalid HTML5 structure (inline wrapping block).

**Root cause:** The 1.0.3 fix merged the standalone opening tag with the first content line only, which solved the Type 7 HTML block problem for the first paragraph but left later paragraphs untagged, causing renderers to wrap them inconsistently.

**Fix:** Extend the pre-processing step to detect multi-paragraph blocks (blank lines between `<i>` and `</i>`). For these blocks, instead of merging the opening tag with only the first line, the tag is distributed: `<tag>` is prepended to the first line of each paragraph and `</tag>` is appended to the last line of each paragraph. This produces `<p><tag>…</tag></p>` consistently for all paragraphs, while preserving Markdown syntax processing inside each paragraph (bold, inline code, etc.).

Single-paragraph blocks (no blank lines) continue to use the existing merge approach.

---

## [1.0.3] - 2026-04-17

### Bug Fixes

#### Standalone HTML inline tag lines causing content lines to merge (`<i>`, `<em>`, etc.)

**Problem:** When an HTML inline opening tag (e.g. `<i>`, `<em>`, `<b>`) appears on its own line immediately followed by content, the content lines merge into a single line with spaces between them.

**Root cause:** A lone `<tag>` on its own line satisfies CommonMark's Type 7 HTML block condition. Inside a Type 7 HTML block, content is treated as raw HTML — where line breaks are whitespace and collapse to spaces. The trailing-space hard break technique has no effect inside HTML blocks.

**Fix:** Pre-process lines before the main loop. If a line consists only of an HTML opening tag and the immediately following line is non-empty, merge the tag onto the front of the next line. This prevents the Type 7 HTML block from triggering and keeps subsequent lines in a normal Markdown paragraph where trailing-space hard breaks work correctly.

---

## [1.0.2] - 2026-04-17

### Bug Fixes

#### Zero-width space lines not treated as empty lines

**Problem:** Lines containing only zero-width Unicode characters (e.g. U+200B zero-width space, commonly inserted by rich-text editors or copy-paste from browsers) were not recognized as empty lines by `String.prototype.trim()`. This caused them to be treated as content lines, breaking expected paragraph separation — most visibly when such a line appeared between an `</i>` block and the next dialogue paragraph, making the spacing disappear.

**Fix:** Strip zero-width and invisible Unicode characters (`\u200B`, `\u200C`, `\u200D`, `\u2060`, `\uFEFF`) before checking if a line is empty.

---

## [1.0.1] - 2026-04-09

### Bug Fixes

#### Context-aware empty line handling (content↔content vs. involving syntax)

**Problem:** Single empty lines between content paragraphs should be preserved as `<br>`, but a single empty line between content and a Markdown syntax line (heading, list, etc.) is just a paragraph separator and should not produce `<br>`. Only 2+ empty lines before/after syntax indicate intentional spacing.

**Root cause:** The original logic did not track what type of line preceded the empty lines, so it applied the same rule regardless of context.

**Fix:** Track `prevWasSyntax` to apply different rules:
- content↔content: 1+ empty lines → `<br>`
- either side is syntax: 2+ empty lines → `<br>`
- Initial value is `false` (treated as content) so leading empty lines before the first content are preserved.

---

#### Empty lines before Markdown syntax lines (headings, etc.) were discarded

**Problem:** When multiple empty lines were followed by a Markdown syntax line (e.g. `### heading`), they were not converted to `<br>` and were silently dropped — losing intentional vertical spacing.

**Root cause:** The original logic distinguished between "empty lines followed by content line" (preserve `<br>`) and "empty lines followed by syntax line" (only emit one paragraph separator), discarding the `<br>` in the latter case.

**Fix:** Superseded by the context-aware fix above.

---

#### CRLF line endings caused paragraph lines to merge

**Problem:** Content pasted from external sources (text editors, Word, etc.) may carry Windows line endings (`\r\n`). After splitting on `\n`, each line retains a trailing `\r`, making `line + '  '` become `text\r  `. CommonMark parsers treat `\r` as a line ending, so the two trailing spaces are no longer at the end of the line — hard break fails and lines within a paragraph are merged into one (separated by spaces).

**Fix:** Normalize all `\r\n` and `\r` to `\n` before line processing.

---

## [1.0.0] - Initial release

- Adds two trailing spaces (hard break) to content lines
- Converts consecutive empty lines to `<br>` tags
- Protects code blocks from processing
- Preserves YAML frontmatter
