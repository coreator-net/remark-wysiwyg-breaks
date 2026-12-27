/**
 * @coreator/remark-wysiwyg-breaks
 *
 * A remark plugin that preserves line breaks and empty lines as users intended.
 * - Non-Markdown syntax lines: adds two trailing spaces (hard break)
 * - Consecutive empty lines: converts to <br> tags
 * - Block rules in the parser (syntax.ts): HTML blocks of types 6 and 7 end at
 *   their own line, indented code only with a Tab (2.0.0)
 */

import type { Html, Nodes, Parents, Root } from 'mdast'
import type { Plugin, Processor } from 'unified'
import { fromMarkdown } from 'mdast-util-from-markdown'
import type { Extension as MicromarkExtension } from 'micromark-util-types'
import type { Extension as FromMarkdownExtension } from 'mdast-util-from-markdown'
import { htmlLineKind, wysiwygSyntax } from './syntax'

export { htmlLineKind, wysiwygSyntax }

export interface RemarkWysiwygBreaksOptions {
  /**
   * Whether to preserve frontmatter without processing.
   *
   * Only a strict frontmatter block counts (see {@link isStrictFrontmatter}):
   * a leading `---` / `+++` block whose lines all look like YAML / TOML
   * settings. Anything else — e.g. user text wrapped in `---` — is treated as
   * ordinary content and shielded from downstream frontmatter parsers.
   * @default true
   */
  preserveFrontmatter?: boolean
  /**
   * Plugin only: whether the plugin runs {@link preprocessMarkdown} on the
   * source before parsing. Set to `false` to add only the block rules
   * ({@link wysiwygSyntax}) — for hosts that hand remark a body the host has
   * already preprocessed, e.g. Nuxt Content / `@nuxtjs/mdc`, which strips the
   * frontmatter before remark sees the file, so the line-break pass must run on
   * the whole file earlier (`content:file:beforeParse`).
   * @default true
   */
  preprocess?: boolean
}

/** A leading `---` (YAML) or `+++` (TOML) block, closed by the same fence. */
const FRONTMATTER_RE = /^(---|\+\+\+)[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*(?:\r?\n|$)/

/** A body that starts with a fence line a frontmatter parser would pick up. */
const LEADING_FENCE_RE = /^(---|\+\+\+)[ \t]*(?:\n|$)/

/**
 * Check whether the inside of a leading fenced block is real frontmatter.
 *
 * remark-frontmatter hides *any* leading `---` … `---` block. For user-written
 * content that silently swallows text: `---\nChapter title\n---` vanishes from
 * the preview while the editor shows it. So a block only counts when:
 *
 * - its first non-blank, non-comment line is a setting (YAML `key: value` /
 *   `key:`; TOML `key = value` or `[table]`) — a block of only comments or
 *   nothing at all does not count;
 * - every other non-blank line is a setting, a comment (`#`), an indented
 *   continuation, or (YAML) a `- item` list entry.
 *
 * Keys are ASCII identifiers (`title`, `og:image` is not, `og_image` is), so
 * prose such as `標題：文字` or `Hello, world` never qualifies.
 */
function isStrictFrontmatter(fence: string, inner: string): boolean {
  const lines = inner.split(/\r?\n/).filter(l => l.trim() !== '')
  if (lines.length === 0) return false

  const comment = /^\s*#/
  const indented = /^[ \t]+\S/
  const setting =
    fence === '---'
      ? /^[A-Za-z_][\w.-]*[ \t]*:(?:[ \t]|$)/
      : /^(?:[A-Za-z_][\w.-]*[ \t]*=[ \t]*\S|\[\[?[A-Za-z_][\w.-]*\]\]?[ \t]*$)/
  const listItem = fence === '---' ? /^-[ \t]+\S/ : /(?!)/

  // Comments may come first (generated files often open with a banner)
  const first = lines.find(l => !comment.test(l))
  if (first === undefined || !setting.test(first)) return false
  return lines.every(
    l => setting.test(l) || comment.test(l) || indented.test(l) || listItem.test(l)
  )
}

/**
 * Check if a line is a Markdown syntax line
 */
function isMdSyntaxLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return false // Empty line is not a syntax line

  // Heading
  if (/^#{1,6}\s/.test(trimmed)) return true
  // Unordered list
  if (/^[\*\-\+]\s/.test(trimmed)) return true
  // Ordered list
  if (/^\d+\.\s/.test(trimmed)) return true
  // Blockquote
  if (/^>\s?/.test(trimmed)) return true
  // Table
  if (/^\|/.test(trimmed)) return true
  // Horizontal rule
  if (/^(---|\*\*\*|___)/.test(trimmed)) return true
  // Code block start/end
  if (/^```/.test(trimmed)) return true

  return false
}

/**
 * Check if a line opens a container block that swallows the following line.
 *
 * Lists, blockquotes and GFM tables all continue into the next non-blank line
 * (lazy continuation / extra table row). A <br> line emitted directly after
 * one of them is absorbed into the container instead of standing on its own —
 * for tables it even becomes a row of empty cells. Such containers must be
 * closed with a blank line before the <br> run is emitted.
 *
 * Paragraphs are deliberately excluded: letting the <br> run join the
 * preceding paragraph is this package's intended behaviour.
 */
function isContainerLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return false

  // Unordered list
  if (/^[*\-+]\s/.test(trimmed)) return true
  // Ordered list — CommonMark allows both `1.` and `1)`
  if (/^\d+[.)]\s/.test(trimmed)) return true
  // Blockquote
  if (/^>\s?/.test(trimmed)) return true
  // Table row with a leading pipe
  if (/^\|/.test(trimmed)) return true

  return false
}

/**
 * Return the marker kind of a list item line, or null if it is not one.
 *
 * Bullet items are keyed by their character (`-`, `*`, `+`), ordered items by
 * their delimiter (`.` or `)`). CommonMark starts a new list whenever the kind
 * changes, so two items of the same kind separated by a single empty line form
 * one (loose) list, while different kinds form two lists.
 */
function listMarkerKind(line: string): string | null {
  const trimmed = line.trim()
  const bullet = trimmed.match(/^([*\-+])\s/)
  if (bullet) return bullet[1]
  const ordered = trimmed.match(/^\d+([.)])\s/)
  if (ordered) return ordered[1]
  return null
}

/**
 * Check if a line is a GFM table delimiter row, e.g. `|---|---|` or `--|--`.
 *
 * GFM allows tables without leading or trailing pipes, so the delimiter row is
 * the only reliable marker that a table has started. It must consist solely of
 * dashes, colons, pipes and whitespace, and carry at least one pipe and dash.
 */
function isTableDelimiterRow(line: string): boolean {
  const trimmed = line.trim()
  return /^[\s|:-]+$/.test(trimmed) && trimmed.includes('|') && trimmed.includes('-')
}

/** Width of a leading space / Tab run, with Tab stops every 4 columns. */
function indentColumns(lead: string): number {
  let col = 0
  for (const ch of lead) col = ch === '\t' ? col + 4 - (col % 4) : col + 1
  return col
}

/**
 * Column where a list item's text starts (CommonMark): marker indentation +
 * marker width + 1–4 following spaces (more than 4 count as 1).
 */
function itemContentColumn(line: string): number {
  const m = line.match(/^([ \t]*)([*\-+]|\d{1,9}[.)])([ \t]*)/)!
  const gap = m[3].length
  return indentColumns(m[1]) + m[2].length + (gap >= 1 && gap <= 4 ? gap : 1)
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
])

/**
 * Whether every non-void tag opened on the line is also closed on it.
 */
function isBalancedHtml(line: string): boolean {
  let depth = 0
  for (const m of line.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/g)) {
    if (VOID_TAGS.has(m[2].toLowerCase()) || m[3] === '/') continue
    depth += m[1] ? -1 : 1
    if (depth < 0) return false
  }
  return depth === 0
}

/**
 * Whether the line is an inline element that CommonMark would nonetheless turn
 * into an HTML block: a complete `<iframe>…</iframe>` (type 6) or a lone void
 * `<img>` / `<input>` / `<wbr>` tag (type 7).
 *
 * An HTML block runs until the next blank line, so the line directly below is
 * swallowed as raw HTML: no Markdown, and it sits on the same visual line as
 * the iframe. Prefixing an empty `<span></span>` keeps the element inline in a
 * paragraph instead, where the ordinary line-break rules apply — exactly how
 * `<video>` / `<audio>` already behave.
 */
function isInlineHtmlBlockLine(line: string): boolean {
  if (/^ {0,3}<iframe[\s>]/i.test(line)) {
    return /<\/iframe>/i.test(line) && isBalancedHtml(line)
  }
  return /^ {0,3}<(?:img|input|wbr)\b[^<>]*\/?>[ \t]*$/i.test(line)
}

/**
 * Pre-process lines to handle standalone HTML inline opening tags.
 *
 * Single-paragraph (no blank lines between opening and closing tag):
 *   merge opening tag with next line to prevent CommonMark Type 7 HTML block.
 *
 * Multi-paragraph (blank lines exist between opening and closing tag):
 *   remove the standalone opening tag line and distribute <tag>…</tag> to
 *   the first/last line of every paragraph — producing valid
 *   <p><tag>…</tag></p> for each paragraph.
 */
function distributeInlineHtmlTags(lines: string[]): string[] {
  const isBlank = (line: string) =>
    line.replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, '').trim() === ''

  const result: string[] = []
  let i = 0

  while (i < lines.length) {
    const trimmed = lines[i].trim()
    const openTagMatch = trimmed.match(/^<([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*)?>$/)
    // Only inline tags (CommonMark type 7). A block-level tag line (type 6) is
    // an HTML block of its own line already (see syntax.ts), and `<pre>` &co.
    // are protected raw HTML. A line starting with a Tab or indented 4+
    // columns may be indented code.
    const lead = lines[i].match(/^[ \t]*/)![0]
    const inlineTag =
      openTagMatch !== null && htmlLineKind(trimmed) === 'tag' &&
      !lead.startsWith('\t') && indentColumns(lead) < 4

    if (!inlineTag) {
      result.push(lines[i])
      i++
      continue
    }

    const tagName = openTagMatch![1]
    const fullOpenTag = trimmed
    const closeTagRe = new RegExp(`</${tagName}>`, 'i')

    // Scan ahead to find the line containing the closing tag
    let closeIdx = -1
    let hasBlankBetween = false
    for (let j = i + 1; j < lines.length; j++) {
      if (closeTagRe.test(lines[j])) {
        closeIdx = j
        break
      }
      if (isBlank(lines[j])) hasBlankBetween = true
    }

    if (closeIdx === -1) {
      // No closing tag found — leave as-is
      result.push(lines[i])
      i++
      continue
    }

    if (!hasBlankBetween) {
      // Single paragraph: merge opening tag with the immediately following
      // non-empty line so it doesn't trigger a Type 7 HTML block.
      if (i + 1 < lines.length && !isBlank(lines[i + 1])) {
        result.push(fullOpenTag + lines[i + 1])
        i += 2
      } else {
        result.push(lines[i])
        i++
      }
      continue
    }

    // Multi-paragraph: distribute tags to each paragraph boundary
    const blockLines = lines.slice(i + 1, closeIdx + 1)

    // If closing tag is on its own line, merge it into the preceding content line
    if (blockLines[blockLines.length - 1].trim() === `</${tagName}>`) {
      let prevIdx = blockLines.length - 2
      while (prevIdx >= 0 && isBlank(blockLines[prevIdx])) prevIdx--
      if (prevIdx >= 0) {
        blockLines[prevIdx] += blockLines[blockLines.length - 1]
        blockLines.pop()
      }
    }

    // Find index of last non-empty line in block
    let lastNonEmptyIdx = -1
    for (let j = blockLines.length - 1; j >= 0; j--) {
      if (!isBlank(blockLines[j])) { lastNonEmptyIdx = j; break }
    }

    let firstInParagraph = true
    for (let j = 0; j < blockLines.length; j++) {
      const line = blockLines[j]
      if (isBlank(line)) {
        firstInParagraph = true
        result.push(line)
        continue
      }

      let processed = line
      if (firstInParagraph) {
        processed = fullOpenTag + processed
        firstInParagraph = false
      }

      // Append closing tag to last line of each paragraph (unless already present)
      const isLastInPara =
        j === lastNonEmptyIdx ||
        (j < blockLines.length - 1 && isBlank(blockLines[j + 1]))
      if (isLastInPara && !closeTagRe.test(processed)) {
        processed += `</${tagName}>`
      }

      result.push(processed)
    }

    i = closeIdx + 1
  }

  return result
}

/**
 * Preprocess Markdown content to preserve WYSIWYG line breaks
 */
export function preprocessMarkdown(
  content: string,
  options: RemarkWysiwygBreaksOptions = {}
): string {
  const { preserveFrontmatter = true } = options

  // Extract frontmatter
  let frontmatter = ''
  let body = content

  if (preserveFrontmatter) {
    const frontmatterMatch = content.match(FRONTMATTER_RE)
    if (frontmatterMatch && isStrictFrontmatter(frontmatterMatch[1], frontmatterMatch[2])) {
      frontmatter = frontmatterMatch[0]
      body = content.slice(frontmatter.length)
      // Nothing after the frontmatter: there is no content to process, and an
      // empty body would otherwise become a <br> glued to the closing fence.
      if (body === '') return frontmatter
    }
  }

  // Normalize line endings to \n (handles \r\n and \r from pasted content)
  body = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n')

  // Protect raw blocks: fenced code and raw HTML (types 1–5), found by the
  // parser itself (2.0.0) — ``` and ~~~ fences, fences inside lists and
  // blockquotes, unclosed fences and `<pre>` … `</pre>` with empty lines.
  // Their content is kept as typed: no hard breaks, no <br> for empty lines.
  const codeBlocks: string[] = []
  for (const { start, end } of rawBlocks(body).reverse()) {
    codeBlocks.unshift(body.slice(start, end))
    body = body.slice(0, start) + '\u0000' + body.slice(end)
  }
  let placeholder = 0
  body = body.replace(/\u0000/g, () => `<<<CODEBLOCK_${placeholder++}>>>`)

  // Process each line
  // Pre-process: handle standalone HTML inline tag lines before main loop
  const lines = distributeInlineHtmlTags(body.split('\n'))

  const result: string[] = []
  let emptyLineCount = 0
  // Whether we are inside a container block (list / blockquote / table) that
  // would otherwise swallow the <br> run emitted for the empty lines.
  let inContainer = false
  // Tracks a GFM table that was opened by a delimiter row; such a table has no
  // leading pipe requirement, so membership is decided by the pipe character.
  let inTable = false
  // Whether we are inside a list, and the marker kind of its last top-level
  // (unindented) item. Used to recognise a single empty line that the parser
  // keeps inside the list (loose list / indented continuation).
  let inList = false
  let listKind: string | null = null
  // Text columns of the open list items, outermost first. A line below empty
  // lines stays in the list only when indented to at least the first one.
  let itemCols: number[] = []
  // Whether the previous non-empty line was a blockquote line.
  let inQuote = false
  // Whether the previous non-empty line was plain paragraph text (outside any
  // list, blockquote or table) — the only place a setext underline applies.
  let prevWasParagraph = false
  // Whether we are inside indented code (it starts with a Tab, see syntax.ts):
  // its lines and the empty lines between them are left untouched.
  let inTabCode = false

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]

    // Empty line: accumulate count
    // Also treat lines containing only zero-width / invisible Unicode characters as empty
    // (e.g. U+200B zero-width space, U+FEFF BOM, U+200C/200D/2060)
    const stripped = line.replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, '')
    if (stripped.trim() === '') {
      emptyLineCount++
      continue
    }

    const isCodePlaceholder = line.includes('<<<CODEBLOCK_')

    // Leading half-width indentation outside a list (1.2.0). The editor keeps
    // it as typed and never makes an indented code block; CommonMark drops it
    // (1–3 spaces) or turns the line into code (4+). Indentation below a list
    // item belongs to that item and is left to the parser.
    const leadCols = indentColumns(line.match(/^[ \t]*/)![0])
    // Adjacent indented lines join the item above (lazy continuation); after
    // empty lines the line must reach the item's text column.
    const inListContext =
      inList && (emptyLineCount === 0 || leadCols >= (itemCols[0] ?? Infinity))

    // Indented code (2.0.0): outside a list, a line starting with a Tab at the
    // start of a block — not right below paragraph text, which it cannot
    // interrupt — and the lines indented 4+ columns that follow it. Below a
    // blockquote or table the line starts a block of its own (no lazy
    // continuation, see below), so it is code there too.
    if (inTabCode) {
      if (leadCols >= 4) {
        for (let k = 0; k < emptyLineCount; k++) result.push('')
        emptyLineCount = 0
        result.push(line)
        continue
      }
      inTabCode = false
    }
    if (
      !inListContext && !isCodePlaceholder && line.startsWith('\t') &&
      (result.length === 0 || emptyLineCount > 0 || !prevWasParagraph)
    ) {
      if (emptyLineCount > 0) {
        if (inContainer) result.push('')
        result.push('<br>'.repeat(emptyLineCount))
        result.push('')
        emptyLineCount = 0
      } else if (result.length > 0 && (inQuote || inTable)) {
        result.push('')
      }
      result.push(line)
      inTabCode = true
      inList = false
      itemCols = []
      inContainer = false
      inTable = false
      inQuote = false
      prevWasParagraph = false
      continue
    }

    if (isInlineHtmlBlockLine(line)) {
      line = '<span></span>' + line.replace(/^ +/, '')
    }

    let paragraphIndent = ''
    if (!isCodePlaceholder && !inListContext && /^[ \t]/.test(line)) {
      const lead = line.match(/^[ \t]+/)![0]
      const rest = line.slice(lead.length)
      if (isMdSyntaxLine(rest) || htmlLineKind(rest) !== null || isInlineHtmlBlockLine(rest)) {
        // Syntax (list item, quote, heading, table, HTML block …) whatever the
        // indentation, as in the editor: only 4+ columns would change that.
        if (indentColumns(lead) >= 4) line = rest
      } else {
        paragraphIndent = ' '.repeat(indentColumns(lead))
        line = rest
      }
    }

    // Right below paragraph text, a lone inline tag (type 7) continues the
    // paragraph: it cannot interrupt one (CommonMark).
    const continuesParagraph: boolean = prevWasParagraph && emptyLineCount === 0 && result.length > 0
    const isCurrentSyntax = isMdSyntaxLine(line) || isCodePlaceholder
    const isIndented = /^[ \t]/.test(line)
    const isQuote = /^ {0,3}>/.test(line)
    const kind = listMarkerKind(line)
    let setextDash = false
    // An HTML block line (`<div …>`, `</div>`, a lone `<span>` …): the block is
    // only this line (2.0.0, see syntax.ts), so the next line is not swallowed.
    const htmlKind = htmlLineKind(line.trimStart())
    const htmlBlockStart: boolean = htmlKind === 'block' || (htmlKind === 'tag' && !continuesParagraph)

    // Non-empty line: process accumulated empty lines first
    // Empty lines followed by a line indented into a list item's text (1.2.0):
    // the line belongs to that item, as in the editor. A <br> run on its own
    // line would split the list, so put it inside the item instead — one line
    // at the item's text column, with no blank line, continuing its paragraph.
    const intoItem =
      emptyLineCount > 0 && inList && kind === null && !isCodePlaceholder &&
      leadCols >= (itemCols[0] ?? Infinity)
    if (intoItem) {
      const col = itemCols.filter(c => c <= leadCols).pop()!
      // Back to an outer item: a blank line keeps the run out of the nested one.
      if (col < itemCols[itemCols.length - 1]) result.push('')
      itemCols = itemCols.filter(c => c <= col)
      result.push(' '.repeat(col) + '<br>'.repeat(emptyLineCount))
      emptyLineCount = 0
    } else if (emptyLineCount > 0) {
      // A single empty line followed by a same-kind item, a nested item or a
      // code block inside the item stays inside the list. Injecting <br> there
      // would split the list, so it is left to the parser (not shown).
      const continuesList =
        inList &&
        ((kind !== null && (isIndented || kind === listKind)) ||
          (isCodePlaceholder && leadCols >= (itemCols[0] ?? Infinity)))
      // N empty lines → N <br>, whatever the neighbouring blocks are, so the
      // preview shows exactly the empty lines the editor shows.
      if (emptyLineCount >= 2 || !continuesList) {
        const brs = Array(emptyLineCount).fill('<br>').join('')
        if (inContainer) result.push('')
        result.push(brs)
        // The <br> run closes any list (two or more empty lines split it).
        inList = false
      }
      result.push('')
      emptyLineCount = 0
      inContainer = false
      inTable = false
    } else if (result.length > 0) {
      // Directly below the previous line (no empty line between). The editor
      // shows it as a line of its own, so it must not be pulled into the block
      // above: close that block with a bare paragraph break, which adds no
      // height. Cases:
      //   > q / P      lazy continuation into the blockquote
      //   - a / P      lazy continuation into the list item
      //   table / P    an extra table row
      //   A / ---      setext heading (also `===` and a lone `-`)
      const leavesQuote = inQuote && !isQuote
      const leavesList = inList && !isIndented && kind === null
      const leavesTable = inTable && !line.includes('|')
      const setext = prevWasParagraph && /^ {0,3}(=+|-+)[ \t]*$/.test(line)
      setextDash = setext && /^ {0,3}-[ \t]*$/.test(line)
      if (leavesQuote || leavesList || leavesTable || setext) {
        result.push('')
        inContainer = false
        inTable = false
        if (leavesList) inList = false
      }
    }

    // Process current line. Content lines, blockquote lines and list items get
    // two trailing spaces (hard break) so the next line starts a new visual
    // line, as it does in the editor; at the end of a block they are ignored.
    // Other syntax lines (heading, table row, rule, code fence) are kept as is.
    const hardBreak =
      (!isCurrentSyntax && !htmlBlockStart) || ((isQuote || kind !== null) && !isCodePlaceholder)
    // A lone `-` that was a setext underline would, once the paragraph above is
    // closed, become an empty list item (a bare bullet). Escape it to plain text.
    const out = paragraphIndent + (setextDash ? line.replace('-', '\\-') : line)
    result.push(hardBreak ? out + '  ' : out)

    // List membership: an item opens (or continues) the list; content lines
    // stay in it (lazy / indented continuation); an unindented non-list syntax
    // line (heading, quote, table, rule, code fence) closes it.
    if (kind !== null) {
      if (!inList || !isIndented) listKind = kind
      if (!inList) itemCols = []
      itemCols = itemCols.filter(c => c <= leadCols)
      itemCols.push(itemContentColumn(line))
      inList = true
    } else if (isCurrentSyntax && !isIndented) {
      inList = false
    }
    if (!inList) itemCols = []

    // Content lines keep an open container open (lazy continuation); a
    // non-container syntax line (heading, rule, code fence) closes it.
    const trimmedLine = line.trim()
    if (isTableDelimiterRow(trimmedLine)) {
      inTable = true
      inContainer = true
    } else if (inTable) {
      // Still inside the table for as long as rows keep carrying pipes.
      inTable = trimmedLine.includes('|')
      inContainer = inTable
    } else if (isContainerLine(line)) {
      inContainer = true
    } else if (isCurrentSyntax) {
      inContainer = false
    }

    inQuote = isQuote
    prevWasParagraph = !isCurrentSyntax && !inList && !inQuote && !inTable && !htmlBlockStart
  }

  // Handle trailing empty lines
  if (emptyLineCount > 0) {
    const brs = Array(emptyLineCount).fill('<br>').join('')
    if (inContainer) result.push('')
    result.push(brs)
  }

  body = result.join('\n')

  // Restore code blocks
  body = body.replace(/<<<CODEBLOCK_(\d+)>>>/g, (_: string, index: string) => {
    return codeBlocks[parseInt(index)]
  })

  // A leading `---` / `+++` that is not (strict) frontmatter is content. Shield
  // it from a downstream frontmatter parser (remark-frontmatter only looks at
  // the very first line) with a leading blank line, which renders as nothing.
  if (!frontmatter && LEADING_FENCE_RE.test(body)) body = '\n' + body

  return frontmatter + body
}

/** Flow-level containers: their `html` children are HTML blocks, not inline HTML. */
const FLOW_PARENTS = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition'])

/**
 * Source ranges of the blocks whose content is raw: fenced code and HTML
 * blocks of types 1–5 (one-line HTML blocks of types 6 and 7 are ordinary
 * lines). Indented code is found while processing the lines, since whether a
 * Tab line starts code depends on the line above as this package separates it.
 */
function rawBlocks(body: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = []
  const visit = (node: Nodes, parent: Parents | null) => {
    const { start, end } = node.position ?? {}
    if (start?.offset !== undefined && end?.offset !== undefined) {
      const source = body.slice(start.offset, end.offset)
      const fenced = node.type === 'code' && /^(`{3,}|~{3,})/.test(source)
      const rawHtml =
        node.type === 'html' && parent !== null && FLOW_PARENTS.has(parent.type) &&
        htmlLineKind((node as Html).value) === null
      if (fenced || rawHtml) {
        ranges.push({ start: start.offset, end: end.offset })
        return
      }
    }
    if ('children' in node) for (const child of node.children) visit(child as Nodes, node)
  }
  visit(fromMarkdown(body, { extensions: [wysiwygSyntax()] }) as Root, null)
  return ranges
}

/**
 * Remark plugin: the whole WYSIWYG dialect (2.0.0).
 *
 * Adds the block-structure rules to the parser ({@link wysiwygSyntax}: HTML
 * blocks of types 6 and 7 end at their own line, indented code only with a
 * Tab) and runs {@link preprocessMarkdown} on the source before parsing.
 * Use it after remark-parse (it wraps that parser) or instead of it.
 * With `{ preprocess: false }` it adds only the block rules and leaves the
 * parser alone; call {@link preprocessMarkdown} on the source yourself.
 *
 * @example
 * ```ts
 * const html = unified()
 *   .use(remarkParse)
 *   .use(remarkWysiwygBreaks)
 *   .use(remarkGfm)
 *   .use(remarkRehype, { allowDangerousHtml: true })
 *   .use(rehypeRaw)
 *   .use(rehypeStringify)
 *   .processSync(markdown)
 * ```
 */
const remarkWysiwygBreaks: Plugin<[RemarkWysiwygBreaksOptions?], string, Root> = function (
  this: Processor,
  options = {}
) {
  const data = this.data() as Record<string, unknown> & { settings?: object }
  const micromarkExtensions = (data.micromarkExtensions ??= []) as MicromarkExtension[]
  micromarkExtensions.push(wysiwygSyntax())
  if (options.preprocess === false) return

  const parse = this.parser
  this.parser = parse
    ? (document, file) => parse(preprocessMarkdown(document, options), file)
    : document =>
        fromMarkdown(preprocessMarkdown(document, options), {
          ...data.settings,
          extensions: data.micromarkExtensions as MicromarkExtension[],
          mdastExtensions: (data.fromMarkdownExtensions ?? []) as FromMarkdownExtension[],
        } as Parameters<typeof fromMarkdown>[1]) as Root
}

export default remarkWysiwygBreaks

// Also export as named export for flexibility
export { remarkWysiwygBreaks }
