/**
 * @coreator/remark-wysiwyg-breaks
 *
 * A remark plugin that preserves line breaks and empty lines as users intended.
 * - Non-Markdown syntax lines: adds two trailing spaces (hard break)
 * - Consecutive empty lines: converts to <br> tags
 */

import type { Plugin } from 'unified'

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

/** Tag names that start a CommonMark type-6 HTML block. */
const HTML_BLOCK_START_RE = new RegExp(
  '^ {0,3}</?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\\s/>]|$)',
  'i'
)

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

    if (!openTagMatch) {
      result.push(lines[i])
      i++
      continue
    }

    const tagName = openTagMatch[1]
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

/** A line holding only an opening `<div …>` tag (block wrapper, 1.3.0). */
const DIV_OPEN_RE = /^ {0,3}<div(?:\s[^<>]*)?>[ \t]*$/i
/** A line holding only `</div>`. */
const DIV_CLOSE_RE = /^ {0,3}<\/div>[ \t]*$/i

/**
 * Standalone `<div …>` / `</div>` lines wrapping Markdown content (1.3.0).
 *
 * In CommonMark the `<div …>` line starts an HTML block that runs to the next
 * blank line, so the content below it is raw HTML: no Markdown, line breaks
 * collapsed, and the line after `</div>` swallowed. The GitHub workaround —
 * blank lines inside the div — would show those blank lines as `<br>` here.
 *
 * So each such block is cut out (innermost pairing by depth), replaced by a
 * placeholder line, and its content is processed on its own like a document.
 * The placeholder then expands to the open tag, the processed content and the
 * close tag, separated by bare blank lines (paragraph breaks, no height): the
 * tags are HTML blocks of their own and the content stays Markdown, each line
 * on its own line, as in the editor.
 */
function extractDivBlocks(lines: string[]): { lines: string[]; blocks: string[][] } {
  const out: string[] = []
  const blocks: string[][] = []
  let i = 0
  while (i < lines.length) {
    if (!DIV_OPEN_RE.test(lines[i])) {
      out.push(lines[i])
      i++
      continue
    }
    let depth = 0
    let close = -1
    for (let j = i; j < lines.length; j++) {
      if (DIV_OPEN_RE.test(lines[j])) depth++
      else if (DIV_CLOSE_RE.test(lines[j]) && --depth === 0) {
        close = j
        break
      }
    }
    if (close === -1) {
      out.push(lines[i])
      i++
      continue
    }
    blocks.push(lines.slice(i, close + 1))
    out.push(`<<<DIVBLOCK_${blocks.length - 1}>>>`)
    i = close + 1
  }
  return { lines: out, blocks }
}

/** Process the lines of a document (or of a div block's content). */
function processLines(source: string[]): string[] {
  const { lines: unwrapped, blocks } = extractDivBlocks(source)
  // Pre-process: handle standalone HTML inline tag lines before main loop
  const lines = distributeInlineHtmlTags(unwrapped)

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
  // Whether we are inside an HTML block that spans several lines (left to the
  // parser untouched), and whether the previous line was a one-line HTML block
  // that closes all its tags (whose next line must not be swallowed).
  let inHtmlBlock = false
  let prevWasClosedHtmlBlock = false

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]
    if (!inHtmlBlock && isInlineHtmlBlockLine(line)) {
      line = '<span></span>' + line.replace(/^ +/, '')
    }

    // Empty line: accumulate count
    // Also treat lines containing only zero-width / invisible Unicode characters as empty
    // (e.g. U+200B zero-width space, U+FEFF BOM, U+200C/200D/2060)
    const stripped = line.replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, '')
    if (stripped.trim() === '') {
      emptyLineCount++
      inHtmlBlock = false
      continue
    }

    // A div block placeholder behaves like a code block: a syntax line of its own
    const isCodePlaceholder = line.includes('<<<CODEBLOCK_') || line.includes('<<<DIVBLOCK_')

    // Leading half-width indentation outside a list (1.2.0). The editor keeps
    // it as typed and never makes an indented code block; CommonMark drops it
    // (1–3 spaces) or turns the line into code (4+). Indentation below a list
    // item belongs to that item and is left to the parser.
    const leadCols = indentColumns(line.match(/^[ \t]*/)![0])
    // Adjacent indented lines join the item above (lazy continuation); after
    // empty lines the line must reach the item's text column.
    const inListContext =
      inList && (emptyLineCount === 0 || leadCols >= (itemCols[0] ?? Infinity))
    let paragraphIndent = ''
    if (!inHtmlBlock && !isCodePlaceholder && !inListContext && /^[ \t]/.test(line)) {
      const lead = line.match(/^[ \t]+/)![0]
      const rest = line.slice(lead.length)
      if (isMdSyntaxLine(rest) || HTML_BLOCK_START_RE.test(rest) || isInlineHtmlBlockLine(rest)) {
        // Syntax (list item, quote, heading, table, HTML block …) whatever the
        // indentation, as in the editor: only 4+ columns would change that.
        if (indentColumns(lead) >= 4) line = rest
      } else {
        paragraphIndent = ' '.repeat(indentColumns(lead))
        line = rest
      }
    }

    const isCurrentSyntax = isMdSyntaxLine(line) || isCodePlaceholder
    const isIndented = /^[ \t]/.test(line)
    const isQuote = /^ {0,3}>/.test(line)
    const kind = listMarkerKind(line)
    let setextDash = false
    // A type-6 HTML block line (`<div …>`, `<hr>`, `<details>` …) outside an
    // open HTML block. Closed on the same line it is a one-line block.
    const htmlBlockStart = !inHtmlBlock && HTML_BLOCK_START_RE.test(line)
    const closedHtmlBlock = htmlBlockStart && isBalancedHtml(line)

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
      //   <div>x</div> / P   raw text inside the HTML block
      const leavesHtml = prevWasClosedHtmlBlock
      const leavesQuote = inQuote && !isQuote
      const leavesList = inList && !isIndented && kind === null
      const leavesTable = inTable && !line.includes('|')
      const setext = prevWasParagraph && /^ {0,3}(=+|-+)[ \t]*$/.test(line)
      setextDash = setext && /^ {0,3}-[ \t]*$/.test(line)
      if (leavesHtml || leavesQuote || leavesList || leavesTable || setext) {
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
      !isCurrentSyntax || ((isQuote || kind !== null) && !isCodePlaceholder)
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

    // A one-line HTML block also swallows a <br> run emitted right below it.
    if (closedHtmlBlock) inContainer = true
    if (htmlBlockStart && !closedHtmlBlock) inHtmlBlock = true
    prevWasClosedHtmlBlock = closedHtmlBlock

    inQuote = isQuote
    prevWasParagraph =
      !isCurrentSyntax && !inList && !inQuote && !inTable && !htmlBlockStart && !inHtmlBlock
  }

  // Handle trailing empty lines
  if (emptyLineCount > 0) {
    const brs = Array(emptyLineCount).fill('<br>').join('')
    if (inContainer) result.push('')
    result.push(brs)
  }

  if (blocks.length === 0) return result
  return result.flatMap(line => {
    const match = /^<<<DIVBLOCK_(\d+)>>>$/.exec(line)
    if (!match) return [line]
    const block = blocks[parseInt(match[1])]
    const open = block[0].trim()
    const close = block[block.length - 1].trim()
    return ['', open, '', ...processLines(block.slice(1, -1)), '', close, '']
  })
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

  // Protect code blocks
  const codeBlocks: string[] = []
  body = body.replace(/```[\s\S]*?```/g, (match: string) => {
    codeBlocks.push(match)
    return `<<<CODEBLOCK_${codeBlocks.length - 1}>>>`
  })

  // Process each line (a standalone <div …> … </div> block is processed on
  // its own, see processLines)
  body = processLines(body.split('\n')).join('\n')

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

/**
 * Remark plugin that preserves WYSIWYG line breaks
 *
 * This plugin works as a preprocessor, modifying the Markdown source
 * before it's parsed into an AST.
 *
 * @example
 * ```ts
 * import { unified } from 'unified'
 * import remarkParse from 'remark-parse'
 * import remarkWysiwygBreaks from '@coreator/remark-wysiwyg-breaks'
 * import remarkHtml from 'remark-html'
 *
 * const result = await unified()
 *   .use(remarkWysiwygBreaks)
 *   .use(remarkParse)
 *   .use(remarkHtml)
 *   .process(markdown)
 * ```
 */
const remarkWysiwygBreaks: Plugin<[RemarkWysiwygBreaksOptions?]> = (
  options = {}
) => {
  return (_tree, file) => {
    // Get the original content and preprocess it
    const content = String(file)
    const processed = preprocessMarkdown(content, options)

    // Update the file value
    // Note: This modifies the source for subsequent plugins
    file.value = processed
  }
}

export default remarkWysiwygBreaks

// Also export as named export for flexibility
export { remarkWysiwygBreaks }
