/**
 * Block-structure rules of the WYSIWYG dialect, as a micromark extension (2.0.0).
 *
 * The dialect's premise is that every empty line is visible (it takes one line
 * of height). So no block may need an empty line to end: an empty line typed
 * only to close a block would show as an extra line. Two CommonMark rules rely
 * on exactly that and are replaced here, in the parser, where the container
 * context (list items, blockquotes, fences) is known:
 *
 * - HTML blocks of type 6 (a block-level tag such as `<div>`, `<p>`, `</div>`)
 *   and type 7 (any other complete tag alone on its line) end at the end of
 *   their first line instead of running to the next empty line. The lines
 *   below stay Markdown; the tags still nest in the HTML output (rehype-raw /
 *   the browser pair them up). Types 1–5 (`<pre>`, `<script>`, `<style>`,
 *   `<textarea>`, comments, `<?…?>`, `<!X…>`, CDATA) have an explicit end
 *   marker and are left to CommonMark.
 * - Indented code starts only with a Tab: leading spaces are indentation of
 *   the text, however many there are (as in the edios editor). Everything else
 *   follows CommonMark indented code (it cannot interrupt a paragraph; later
 *   lines indented 4+ columns with spaces or Tabs, and empty lines between
 *   them, continue it).
 */

import type {
  Code,
  Construct,
  Effects,
  Extension,
  State,
  TokenizeContext,
} from 'micromark-util-types'
import { factorySpaceMinMax } from 'micromark-factory-space'

const TAB = -2
const LESS_THAN = 60
const TAB_SIZE = 4

const isLineEnding = (code: Code) => code !== null && code < TAB
const isEnd = (code: Code) => code === null || isLineEnding(code)

/**
 * Type 1: raw text elements, closed by their end tag. A lone end tag of one
 * (`</pre>`) is a one-line block like any lone tag below (CommonMark would not
 * make it an HTML block; micromark makes it one that runs to the empty line).
 */
const RAW_TEXT_TAG = /^<(?:pre|script|style|textarea)(?:[\s>]|$)/i

/** Type 6: block-level tag names (CommonMark spec, 0.31). */
const BLOCK_TAG = new RegExp(
  '^</?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\\s>]|/>|$)',
  'i'
)

const ATTRIBUTE =
  `\\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\\s*=\\s*(?:[^\\s"'=<>\`]+|'[^']*'|"[^"]*"))?`

/** Type 7: one complete open or closing tag, then only whitespace. */
const LONE_TAG = new RegExp(
  `^(?:<[A-Za-z][A-Za-z0-9-]*(?:${ATTRIBUTE})*\\s*/?>|</[A-Za-z][A-Za-z0-9-]*\\s*>)\\s*$`
)

/** Which one-line HTML block the line starts, if any. */
export function htmlLineKind(line: string): 'block' | 'tag' | null {
  if (RAW_TEXT_TAG.test(line)) return null
  if (BLOCK_TAG.test(line)) return 'block'
  if (LONE_TAG.test(line)) return 'tag'
  return null
}

/**
 * An HTML block of type 6 or 7 that is only its own line. Tried before
 * CommonMark's htmlFlow; anything else (types 1–5) falls through to it.
 */
const htmlLine: Construct = {
  name: 'wysiwygHtmlLine',
  add: 'before',
  tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    const self = this
    let text = ''

    return start

    function start(code: Code): State | undefined {
      if (code !== LESS_THAN) return nok(code)
      effects.enter('htmlFlow')
      effects.enter('htmlFlowData')
      return inside(code)
    }

    function inside(code: Code): State | undefined {
      if (isEnd(code)) {
        const kind = htmlLineKind(text)
        // Type 7 cannot interrupt a paragraph (CommonMark).
        if (kind === null || (kind === 'tag' && self.interrupt)) return nok(code)
        effects.exit('htmlFlowData')
        effects.exit('htmlFlow')
        return ok(code)
      }
      text += code === TAB ? '\t' : code! < 0 ? ' ' : String.fromCodePoint(code!)
      effects.consume(code)
      return inside
    }
  },
}

/**
 * Indented code that starts with a Tab. Same as CommonMark's codeIndented
 * (micromark-core-commonmark), except for the first character of the first
 * line; continuation lines may be indented with spaces or Tabs.
 */
const codeTab: Construct = {
  name: 'wysiwygCodeTab',
  tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    return start

    function start(code: Code): State | undefined {
      if (code !== TAB) return nok(code)
      effects.enter('codeIndented')
      return factorySpaceMinMax(effects, atBreak, nok, 'linePrefix', TAB_SIZE, TAB_SIZE)(code)
    }

    function atBreak(code: Code): State | undefined {
      if (code === null) return after(code)
      if (isLineEnding(code)) return effects.attempt(furtherStart, atBreak, after)(code)
      effects.enter('codeFlowValue')
      return inside(code)
    }

    function inside(code: Code): State | undefined {
      if (isEnd(code)) {
        effects.exit('codeFlowValue')
        return atBreak(code)
      }
      effects.consume(code)
      return inside
    }

    function after(code: Code): State | undefined {
      effects.exit('codeIndented')
      return ok(code)
    }
  },
}

const furtherStart: Construct = {
  partial: true,
  tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    const self = this

    return further

    function further(code: Code): State | undefined {
      // A lazy line is never code.
      if (self.parser.lazy[self.now().line]) return nok(code)
      if (isLineEnding(code)) {
        effects.enter('lineEnding')
        effects.consume(code)
        effects.exit('lineEnding')
        return further
      }
      return factorySpaceMinMax(effects, ok, notEnoughPrefix, 'linePrefix', TAB_SIZE, TAB_SIZE)(code)
    }

    function notEnoughPrefix(code: Code): State | undefined {
      return isLineEnding(code) ? further(code) : nok(code)
    }
  },
}

/** The micromark extension: one-line HTML blocks and Tab-only indented code. */
export function wysiwygSyntax(): Extension {
  return {
    flow: { [LESS_THAN]: htmlLine },
    flowInitial: { [TAB]: codeTab },
    disable: { null: ['codeIndented'] },
  }
}
