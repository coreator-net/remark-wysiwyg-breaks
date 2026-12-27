import { describe, it, expect } from 'vitest'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkFrontmatter from 'remark-frontmatter'
import remarkDirective from 'remark-directive'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeStringify from 'rehype-stringify'
import { preprocessMarkdown, remarkWysiwygBreaks } from '../src/index'

/**
 * 語料庫 × 不變量掃描。
 *
 * 本套件的風險集中在一件事：preprocessMarkdown 注入的 <br> 是「文字」，
 * 下游解析器可能把它重新歸屬到別的區塊裡 —— 表格會吃成一列空儲存格，
 * 清單與引用會吃進 <li>／<blockquote>。這類問題看 preprocessMarkdown 的
 * 字串輸出完全看不出來，必須渲染後才現形。
 *
 * 因此這裡用一組涵蓋各種 Markdown 結構的語料，對每一筆套用同一組結構性
 * 不變量。新增樣本只需在 corpus 加一行，所有不變量自動套用。
 *
 * 管線與 islas-shared/markdown/Viewer.vue 一致。
 */
const processor = unified()
  .use(remarkParse)
  .use(remarkWysiwygBreaks)
  .use(remarkGfm)
  .use(remarkFrontmatter, ['yaml', 'toml'])
  .use(remarkDirective)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeStringify, { allowDangerousHtml: true })

const render = async (src: string) =>
  String(await processor.process(src))

/** 只掛區塊規則（preprocess: false），前處理由呼叫端先做：artia（Nuxt Content／mdc）的接法。 */
const blockRulesOnly = unified()
  .use(remarkParse)
  .use(remarkWysiwygBreaks, { preprocess: false })
  .use(remarkGfm)
  .use(remarkFrontmatter, ['yaml', 'toml'])
  .use(remarkDirective)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeStringify, { allowDangerousHtml: true })

/** 涵蓋區塊種類、巢狀、邊界與非 ASCII 的語料。 */
const corpus: Record<string, string> = {
  // 基本
  '段落': 'One\n\n\nAfter',
  '兩行段落': 'One\nTwo\n\n\nThree',
  '標題': '# H1\n\n\nAfter',
  '多級標題': '### H3\n\n\nAfter',
  'Setext 標題': 'Title\n===\n\n\nAfter',
  '水平線': '---\n\n\nAfter',
  '圍欄碼塊': '```js\nconst a = 1\n```\n\n\nAfter',
  '縮排碼塊': '    code\n\n\nAfter',

  // 清單
  '無序清單': '+ A\n\n\nAfter',
  '星號清單': '* A\n\n\nAfter',
  '破折號清單': '- A\n\n\nAfter',
  '有序清單(點)': '1. A\n\n\nAfter',
  '有序清單(括號)': '1) A\n\n\nAfter',
  '有序清單保留編號': '1. A\n\n\n2. B',
  '清單項之間': '+ A\n\n\n+ B',
  '清單縮排延續': '+ A\n  more\n\n\nAfter',
  '清單惰性延續': '+ A\nlazy\n\n\nAfter',
  '巢狀清單': '+ A\n  + A1\n\n\nAfter',
  '深層巢狀清單': '+ A\n  + B\n    + C\n\n\nAfter',
  'Tab 縮排清單': '+ A\n\t+ B\n\n\nAfter',
  '待辦清單': '- [ ] task\n- [x] done\n\n\nAfter',
  '清單內含碼塊': '+ A\n\n  ```\n  x\n  ```\n\n\nAfter',
  '清單內含表格': '+ A\n\n  | a |\n  |---|\n\n\nAfter',

  // 引用
  '引用': '> q\n\n\nAfter',
  '多行引用': '> q\n> more\n\n\nAfter',
  '引用惰性延續': '> q\nlazy\n\n\nAfter',
  '巢狀引用': '> > deep\n\n\nAfter',
  '引用內清單': '> + A\n> + B\n\n\nAfter',
  '引用內表格': '> | a |\n> |---|\n\n\nAfter',
  '引用內空行': '> q1\n>\n>\n> q2\n\n\nAfter',

  // 表格
  '表格': '| a | b |\n|---|---|\n| 1 | 2 |\n\n\nAfter',
  '表格僅表頭': '| a |\n|---|\n\n\nAfter',
  '表格對齊列': '| a | b |\n|:--|--:|\n| 1 | 2 |\n\n\nAfter',
  '表格無前導管線': 'a | b\n--|--\n1 | 2\n\n\nAfter',
  '表格多列': '| a |\n|---|\n| 1 |\n| 2 |\n| 3 |\n\n\nAfter',
  '兩個表格': '| a |\n|---|\n| 1 |\n\n\n| b |\n|---|\n| 2 |',

  // 區塊之間的轉換
  '表格接清單': '| a |\n|---|\n\n\n+ B',
  '清單接表格': '+ A\n\n\n| a |\n|---|',
  '清單接引用': '+ A\n\n\n> q',
  '清單接標題': '+ A\n\n\n# H',
  '清單後標題後內容': '+ A\n# H\n\n\nAfter',
  '清單連續三段': '+ A\n\n\n+ B\n\n\n+ C',

  // 邊界
  '容器後單一空行': '+ A\n\nAfter',
  '清單結尾只有空行': '+ A\n\n\n',
  '引用結尾只有空行': '> q\n\n\n',
  '表格結尾只有空行': '| a |\n|---|\n| 1 |\n\n\n',
  '表格後直接 EOF': '| a |\n|---|\n| 1 |',
  '十個空行': 'A' + '\n'.repeat(11) + 'B',
  'CRLF 表格': '| a |\r\n|---|\r\n| 1 |\r\n\r\n\r\nAfter',
  '零寬字元當空行': '+ A\n\u200B\n\u200B\nAfter',
  'frontmatter 接表格': '---\ntitle: x\n---\n| a |\n|---|\n\n\nAfter',

  // 容易誤判
  '非表格的管線行': '| not a table\n\n\nAfter',
  '內文含管線字元': 'A | B\n\n\nAfter',
  '碼塊內含表格列': '```\n| a | b |\n|---|---|\n```\n\n\nAfter',
  '碼塊內含清單': '```\n+ A\n+ B\n```\n\n\nAfter',
  '清單標記但無空格': '+A\n\n\nAfter',
  '行內程式碼含管線': '| `a|b` | c |\n|---|---|\n| 1 | 2 |\n\n\nAfter',

  // 語法行旁的單一空行（1.1.0：補一個 <br>）
  '單空行：標題後': '## H\n\nA',
  '單空行：標題前': 'A\n\n## H',
  '單空行：引用前': 'A\n\n> q',
  '單空行：引用後': '> q\n\nA',
  '單空行：清單前': 'A\n\n- x',
  '單空行：清單後': '- x\n\nA',
  '單空行：表格前': 'A\n\n| a |\n|---|\n| 1 |',
  '單空行：表格後': '| a |\n|---|\n| 1 |\n\nA',
  '單空行：無前導管線表格後': 'a | b\n--|--\n1 | 2\n\nA',
  '單空行：水平線前後': 'A\n\n---\n\nB',
  '單空行：碼塊前後': 'A\n\n```\nx\n```\n\nB',
  '單空行：引用接清單': '> q\n\n- x',
  '單空行：清單接引用': '- x\n\n> q',
  '單空行：清單接表格': '- x\n\n| a |\n|---|',
  '單空行：清單惰性延續後': '- a\nlazy\n\nAfter',
  '單空行：鬆散清單': '- a\n\n- b',
  '單空行：鬆散有序清單': '1. a\n\n2. b',
  '單空行：清單縮排延續': '- a\n\n  more',
  '單空行：巢狀後回上層': '- a\n  * b\n\n- c',
  '單空行：清單內碼塊': '- a\n\n  ```\n  x\n  ```\n\n- b',
  '單空行：不同標記的清單': '- a\n\n* b',
  '單空行：完整範例': '## 第七章\n\n天還沒亮，霧就先到了。\n\n老周把煤油燈擱在窗台上。\n\n> 引言一句。\n\n我沒有回答。',

  // 緊鄰的下一行（1.1.0：不被吸進上面的區塊）
  '緊鄰：引用連續兩行': '> a\n> b',
  '緊鄰：清單項後接縮排行': '- a\n  b',
  '緊鄰：引用後接段落': '> q\nP',
  '緊鄰：清單後接段落': '- a\nP',
  '緊鄰：表格後接段落': '| a |\n|---|\n| 1 |\nP',
  '緊鄰：無前導管線表格後接段落': 'a | b\n--|--\n1 | 2\nP',
  '緊鄰：段落後接 ---': 'A\n---',
  '緊鄰：段落後接 ===': 'A\n===',
  '緊鄰：段落後接 -': 'A\n-',
  '緊鄰：引用內清單': '> q\n> - a\n> - b',
  '緊鄰：巢狀清單回上層': '- a\n  - b\n- c',
  '緊鄰：引用惰性後空兩行': '> q\nlazy\n\n\nAfter',

  // frontmatter（1.1.0：只認嚴格的設定區塊）
  'frontmatter：YAML': '---\ntitle: x\n---\n\n\n正文',
  'frontmatter：TOML': '+++\na = 1\n+++\n\n\n正文',
  'frontmatter：只有設定': '---\ntitle: x\n---',
  '非 frontmatter：一般文字': '---\n標題文字\n---\n\n\n正文',
  '非 frontmatter：空區塊': '---\n---\n正文',
  '非 frontmatter：TOML 圍欄': '+++\n文字\n+++\n正文',

  // HTML 區塊（1.1.0：不吃掉下一行）
  'HTML：iframe 後緊接文字': '前文\n<iframe src="https://www.youtube.com/embed/a"></iframe>\n後文',
  'HTML：iframe 前後空一行': '前文\n\n<iframe src="https://www.youtube.com/embed/a"></iframe>\n\n後文',
  'HTML：iframe 前後空兩行': '前文\n\n\n<iframe src="https://www.youtube.com/embed/a"></iframe>\n\n\n後文',
  'HTML：清單後接 iframe': '- a\n<iframe src="https://www.youtube.com/embed/a"></iframe>\n後文',
  'HTML：img 單行後緊接文字': '前文\n\n<img src="a.png">\n後文',
  'HTML：單行 div 後緊接文字': '<div align="center">置中</div>\n後文',
  'HTML：單行 div 後空兩行': '<div align="center">置中</div>\n\n\n後文',
  'HTML：多行 details': '<details>\n<summary>s</summary>\n內容\n</details>\n\n\n後文',

  // 段落後接非 1 開頭的有序項目（照 CommonMark 當段落文字）
  '有序清單：段落後接 2.': '1. 一\n補充\n2. 二\n\n\n後文',
  '有序清單：段落後接 5)': '文字\n5) 五',

  // 清單外段落開頭的半形空白（1.2.0）
  '開頭空白：兩格': '  縮兩格\n\n\n後文',
  '開頭空白：四格不成程式碼': '前文\n\n    縮四格\n      縮六格',
  '開頭空白：Tab': '\t縮排\n第二行',
  '開頭空白：引用後': '> q\n  P',
  '開頭空白：清單內 Tab': '1. 一\n\t補充\n2. 二',
  '開頭空白：四格清單': '    - x\n    - y\n\n\n後文',

  // 清單項目內的空行（1.2.0）
  '清單項內空行：空兩行縮排行': '- 一\n\n\n  補充\n- 二',
  '清單項內空行：有序': '1. 一\n\n\n   補充\n2. 二\n\n\n後文',
  '清單項內空行：回到外層': '- a\n  - b\n\n\n  補充',
  '清單項內空行：縮排不足': '1. a\n\n\n  P',

  // 單獨一行的 HTML 只到那一行（2.0.0）
  'HTML 行：div 包住 Markdown': '<div style="text-align: center">\n**置中**\n第二行\n</div>\n後文\n\n\n再後',
  'HTML 行：div 裡空兩行': '<div>\n一\n\n\n二\n</div>',
  'HTML 行：清單項目裡的 div': '- 項目\n  <div>\n  **x**\n  </div>\n- 二\n\n\n後文',
  'HTML 行：引用裡的 div': '> <div>\n> **x**\n> </div>\n\n\n後文',
  'HTML 行：巢狀 div': '<div>\n<div style="text-align: right">\nx\n</div>\n</div>\n\n\n後文',
  'HTML 行：section 中間空行': '<section>\na\n\n\nb\n</section>',
  'HTML 行：沒有結尾的 span': '<span style="color: red">\n**x**\n\n\n下一段',
  'HTML 行：文字下一行的標籤': '文字\n<span>\n接續\n\n\n後文',
  'HTML 行：清單項目裡一行寫完': '- a\n  <p>x</p>\n  b\n\n\n後文',

  // 內容原封不動的區塊（2.0.0）
  '原樣：pre 中間空行': '<pre>\na\n\nb\n</pre>\n\n\n後文',
  '原樣：註解中間空行': '<!--\na\n\nb\n-->\n後文',
  '原樣：~~~ 圍欄': '~~~\n<div>\n**x**\n~~~\n\n\n後文',
  '原樣：沒關閉的 ```': '前文\n\n```\ncode\n\nmore',
  '原樣：行內的 ```': '前 ```x``` 後\n下一行\n\n\n後文',

  // 縮排程式碼只認 Tab（2.0.0）
  'Tab 程式碼：接續行與空行': '\tcode\n    more\n\n\tlast\n\n\n後文',
  'Tab 程式碼：標題後': '# 標題\n\tcode\n\n\n後文',
  'Tab 程式碼：引用後': '> 引言\n\tcode\n\n\n後文',
  'Tab 程式碼：段落下一行是接續': '文字\n\t接續\n\n\n後文',
  'Tab 程式碼：清單項目裡': '- 項目\n\n\t內文\n\n\n後文',

  // 非 ASCII
  '中文內容': '第一行\n\n\n第二行',
  '全形空白開頭': '　　縮排\n\n\nAfter',
  '中文表格': '| 欄一 | 欄二 |\n|---|---|\n| 甲 | 乙 |\n\n\n之後',
}

const entries = Object.entries(corpus)

describe('結構不變量（全語料掃描）', () => {
  it.each(entries)('%s：表格不含 <br> 造成的幽靈儲存格', async (_name, src) => {
    const html = await render(src)
    expect(html).not.toMatch(/<td[^>]*><br>/)
    expect(html).not.toMatch(/<td[^>]*><\/td>/)
  })

  // 引用與清單項內的行與行之間本來就有硬換行（a<br>\nb，1.1.0 起），那是預期的；
  // 項目內縮排行前的空行也刻意以 <br> 放在項目裡、後面接著文字（1.2.0）。
  // 被吸進去的 <br> 的特徵是「後面沒有文字」：落在段尾或項目尾的 <br>。
  it.each(entries)('%s：空行的 <br> 不被吃進 <li>', async (_name, src) => {
    const html = await render(src)
    expect(html).not.toMatch(/<li[^>]*>(?:(?!<\/li>)[\s\S])*?<br>\s*(?:<\/p>|<\/li>)/)
  })

  it.each(entries)('%s：空行的 <br> 不被吃進 <blockquote>', async (_name, src) => {
    const html = await render(src)
    expect(html).not.toMatch(/<blockquote>(?:(?!<\/blockquote>)[\s\S])*?<br>\s*(?:<br>|<\/p>)/)
  })

  it.each(entries)('%s：不產生巢狀 <p>', async (_name, src) => {
    const html = await render(src)
    expect(html).not.toMatch(/<p[^>]*>\s*<p[^>]*>/)
  })

  it.each(entries)('%s：不殘留 code block 佔位符', async (_name, src) => {
    expect(await render(src)).not.toContain('CODEBLOCK_')
  })

  it.each(entries)('%s：連續空行數量完整保留', async (_name, src) => {
    // 來源若有 N(≥2) 個連續空行，輸出必須出現一段剛好 N 個連續的 <br>。
    // 空行的認定與實作一致：去掉零寬字元後為空白即算空行。
    const lines = src.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
    const gaps: number[] = []
    let run = 0
    for (const line of lines) {
      if (line.replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, '').trim() === '') {
        run++
      } else {
        if (run >= 2) gaps.push(run)
        run = 0
      }
    }
    if (run >= 2) gaps.push(run)
    if (gaps.length === 0) return

    const html = await render(src)
    const runs = (html.match(/(?:<br>)+/g) ?? []).map(r => r.split('<br>').length - 1)
    for (const gap of gaps) {
      expect(runs, `來源有 ${gap} 個連續空行，輸出的 <br> 連續段為 ${JSON.stringify(runs)}`)
        .toContain(gap)
    }
  })
})

describe('preprocess: false ＋ 呼叫端前處理 ＝ 整支外掛（全語料）', () => {
  it.each(entries)('%s', async (_name, src) => {
    const split = String(await blockRulesOnly.process(preprocessMarkdown(src)))
    expect(split).toBe(await render(src))
  })
})
