import { describe, it, expect } from 'vitest'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeStringify from 'rehype-stringify'
import { preprocessMarkdown, remarkWysiwygBreaks } from '../src/index'

/**
 * 渲染層測試。
 *
 * index.test.ts 只驗證 preprocessMarkdown 的字串輸出，看不出注入的 <br>
 * 被下游 Markdown 解析器如何歸屬。表格把 <br> 行吃成一列空儲存格、清單與
 * 引用把它吃進 <li>／<blockquote> 的問題，都是因此長期未被發現，
 * 故補上這組端到端測試。
 *
 * 管線與 islas-shared/markdown/Viewer.vue 一致。
 */
const processor = unified()
  .use(remarkParse)
  .use(remarkWysiwygBreaks)
  .use(remarkGfm)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeStringify, { allowDangerousHtml: true })

const N = (n: number) => '\u00A0'.repeat(n)

const render = async (src: string) =>
  String(await processor.process(src))

describe('表格後方的空行', () => {
  const table = '| a | b |\n|---|---|\n| 1 | 2 |\n\n\nAfter'

  it('不會被吃成多餘的一列', async () => {
    const html = await render(table)
    expect(html).not.toMatch(/<td><br>/)
    expect(html).not.toMatch(/<td><\/td>/)
  })

  it('<br> 落在表格之外，成為獨立段落', async () => {
    expect(await render(table)).toMatch(/<\/table>\s*<p><br><br><\/p>/)
  })

  it('表格內容本身不受影響', async () => {
    expect(await render(table)).toContain('<tbody><tr><td>1</td><td>2</td></tr></tbody>')
  })

  it('只有表頭的表格也正確', async () => {
    expect(await render('| a |\n|---|\n\n\nAfter')).not.toMatch(/<td>/)
  })

  it('兩個表格之間的空行不會污染任一方', async () => {
    const html = await render('| a |\n|---|\n| 1 |\n\n\n| b |\n|---|\n| 2 |')
    expect(html).not.toMatch(/<td><br>/)
    expect((html.match(/<table>/g) ?? []).length).eqls(2)
  })

  it('以表格結尾、後方只有空行時也不產生多餘的列', async () => {
    const html = await render('| a |\n|---|\n| 1 |\n\n\n')
    expect(html).not.toMatch(/<td><br>/)
    expect(html).toMatch(/<\/table>/)
  })
})

describe('清單後方的空行', () => {
  it('<br> 落在清單之外，不再被吃進 <li>', async () => {
    const html = await render('+ A\n\n\nAfter')
    expect(html).toMatch(/<\/ul>\s*<p><br><br><\/p>/)
    expect(html).not.toMatch(/<li>[^<]*<br>/)
  })

  it('縮排延續的項目也正確收尾', async () => {
    expect(await render('+ A\n  more\n\n\nAfter')).toMatch(/<\/ul>\s*<p><br><br><\/p>/)
  })

  it('惰性延續的行自成段落，不再併入清單（1.1.0）', async () => {
    const html = await render('+ A\nlazy\n\n\nAfter')
    expect(html).toMatch(/<li>A<\/li>\n<\/ul>\n<p>lazy<br>\n<br><br><\/p>/)
  })

  it('巢狀清單正確收尾', async () => {
    expect(await render('+ A\n  + A1\n\n\nAfter')).toMatch(/<\/ul>\s*<p><br><br><\/p>/)
  })

  it('有序清單被分段時保留編號（start 屬性）', async () => {
    expect(await render('1. A\n\n\n2. B')).toContain('<ol start="2">')
  })

  it('僅一個空行時維持單一清單，不插入 <br>', async () => {
    const html = await render('+ A\n\n+ B')
    expect(html).not.toContain('<br>')
    expect((html.match(/<ul>/g) ?? []).length).eqls(1)
  })
})

describe('引用後方的空行', () => {
  it('<br> 落在引用之外，不再被吃進 <blockquote>', async () => {
    expect(await render('> q\n\n\nAfter')).toMatch(/<\/blockquote>\s*<p><br><br><\/p>/)
  })

  it('多行引用也正確收尾', async () => {
    expect(await render('> q\n> more\n\n\nAfter')).toMatch(/<\/blockquote>\s*<p><br><br><\/p>/)
  })
})

describe('其他區塊的空行行為維持不變', () => {
  const sources: Record<string, string> = {
    // 段落：<br> 併入該段落，這是本套件的預期行為，不得更動
    '段落': 'One\n\n\nAfter',
    '標題': '# H1\n\n\nAfter',
    '程式碼區塊': '```js\nx\n```\n\n\nAfter',
    '水平線': '---\n\n\nAfter',
  }
  const patterns: Record<string, RegExp> = {
    '段落': /<p>One<br>\n<br><br><\/p>/,
    '標題': /<h1>H1<\/h1>\n<p><br><br><\/p>/,
    '程式碼區塊': /<\/code><\/pre>\n<p><br><br><\/p>/,
    '水平線': /<hr>\n<p><br><br><\/p>/,
  }

  for (const name of Object.keys(sources)) {
    it(name, async () => {
      expect(await render(sources[name])).toMatch(patterns[name])
    })
  }
})

/**
 * 語法行旁的單一空行（1.1.0）。
 *
 * 編輯器裡空一行就佔一行高度，Viewer 的段落邊距又是 0，所以每一個空行都必須
 * 變成一個 <br>，不論相鄰的是段落還是標題／引用／清單／表格。唯一的例外是
 * 清單內的空行：補 <br> 會把清單拆成兩個，故交給解析器處理。
 */
describe('語法行旁的單一空行補上一個 <br>', () => {
  const cases: Record<string, [string, RegExp]> = {
    '標題後': ['## H\n\nA', /<h2>H<\/h2>\n<br>\n<p>A<\/p>/],
    '標題前': ['A\n\n## H', /<p>A<br>\n<br><\/p>\n<h2>H<\/h2>/],
    '引用前': ['A\n\n> q', /<p>A<br>\n<br><\/p>\n<blockquote>/],
    '引用後': ['> q\n\nA', /<\/blockquote>\n<br>\n<p>A<\/p>/],
    '清單前': ['A\n\n- x', /<p>A<br>\n<br><\/p>\n<ul>/],
    '清單後': ['- x\n\nA', /<\/ul>\n<br>\n<p>A<\/p>/],
    '表格前': ['A\n\n| a |\n|---|\n| 1 |', /<p>A<br>\n<br><\/p>\s*<table>/],
    '表格後': ['| a |\n|---|\n| 1 |\n\nA', /<\/table>\n<br>\n<p>A<\/p>/],
    '水平線前後': ['A\n\n---\n\nB', /<p>A<br>\n<br><\/p>\n<hr>\n<br>\n<p>B<\/p>/],
    '程式碼區塊前後': ['A\n\n```\nx\n```\n\nB', /<p>A<br>\n<br><\/p>\n<pre><code>x\n<\/code><\/pre>\n<br>\n<p>B<\/p>/],
    '標題接標題': ['# A\n\n## B', /<h1>A<\/h1>\n<br>\n<h2>B<\/h2>/],
    '兩個引用之間': ['> a\n\n> b', /<\/blockquote>\n<br>\n<blockquote>/],
  }

  for (const [name, [src, pattern]] of Object.entries(cases)) {
    it(name, async () => {
      expect(await render(src)).toMatch(pattern)
    })
  }

  it('<br> 不被吃進引用或清單', async () => {
    for (const src of ['> q\n\nA', '- x\n\nA', '> q\n\n- x', '- x\n\n> q']) {
      const html = await render(src)
      expect(html).not.toMatch(/<blockquote>(?:(?!<\/blockquote>)[\s\S])*<br>/)
      expect(html).not.toMatch(/<li[^>]*>[^<]*<br>/)
    }
  })

  it('空兩行時維持 N 個 <br>，不退步', async () => {
    expect(await render('A\n\n\n> q')).toMatch(/<p>A<br>\n<br><br><\/p>\n<blockquote>/)
  })

  it('報告中的完整範例：每個空行都顯示', async () => {
    const html = await render(
      '## 第七章\n\n天還沒亮，霧就先到了。\n\n老周把煤油燈擱在窗台上。\n\n> 引言一句。\n\n我沒有回答。'
    )
    expect(html).toBe(
      '<h2>第七章</h2>\n<br>\n<p>天還沒亮，霧就先到了。<br>\n<br></p>\n' +
      '<p>老周把煤油燈擱在窗台上。<br>\n<br></p>\n' +
      '<blockquote>\n<p>引言一句。</p>\n</blockquote>\n<br>\n<p>我沒有回答。</p>'
    )
  })
})

describe('清單內的單一空行維持同一個清單', () => {
  const count = (html: string, tag: string) => (html.match(new RegExp(`<${tag}[ >]`, 'g')) ?? []).length

  it('同種項目之間（鬆散清單）', async () => {
    const html = await render('- a\n\n- b')
    expect(count(html, 'ul')).toBe(1)
    expect(html).not.toContain('<br>')
  })

  it('有序清單', async () => {
    const html = await render('1. a\n\n2. b')
    expect(count(html, 'ol')).toBe(1)
    expect(html).not.toContain('<br>')
  })

  it('縮排延續的段落留在項目內，空行以 <br> 顯示在項目裡（1.2.0）', async () => {
    expect(await render('- a\n\n  more')).toBe('<ul>\n<li>a<br>\n<br>\nmore</li>\n</ul>')
  })

  it('巢狀項目後回到上層項目', async () => {
    const html = await render('- a\n  * b\n\n- c')
    expect(count(html, 'ul')).toBe(2) // 外層 + 巢狀
    expect(html).not.toContain('<br>')
    expect(html).toMatch(/<\/ul>\s*<\/li>\s*<li>\s*<p>c<\/p>/)
  })

  it('清單內的程式碼區塊', async () => {
    const html = await render('- a\n\n  ```\n  x\n  ```\n\n- b')
    expect(count(html, 'ul')).toBe(1)
    expect(html).not.toContain('<br>')
  })

  it('不同標記本來就是兩個清單，空行照常補 <br>', async () => {
    const html = await render('- a\n\n* b')
    expect(html).toMatch(/<\/ul>\n<br>\n<ul>/)
  })

  it('清單結束後的未縮排段落照常補 <br>', async () => {
    expect(await render('- a\n\n- b\n\nAfter')).toMatch(/<\/ul>\n<br>\n<p>After<\/p>/)
  })
})

/**
 * 緊鄰的下一行不被吸進上面的區塊（1.1.0）。
 *
 * 編輯器裡每一行都獨立成行。引用行與清單項原本不補硬換行，下一行就併到同一行；
 * 惰性延續、表格多一列、setext 標題則是把下一行吸進上面的區塊。
 */
describe('緊鄰的下一行在預覽中也獨立成行', () => {
  const cases: Record<string, [string, string]> = {
    '引用連續兩行': ['> a\n> b', '<blockquote>\n<p>a<br>\nb</p>\n</blockquote>'],
    '清單項後接縮排行': ['- a\n  b', '<ul>\n<li>a<br>\nb</li>\n</ul>'],
    '引用後直接接段落': ['> q\nP', '<blockquote>\n<p>q</p>\n</blockquote>\n<p>P</p>'],
    '清單後直接接段落': ['- a\nP', '<ul>\n<li>a</li>\n</ul>\n<p>P</p>'],
    '有序清單後直接接段落': ['1. a\n2. b\nP', '<ol>\n<li>a</li>\n<li>b</li>\n</ol>\n<p>P</p>'],
    '段落後接 ---': ['A\n---', '<p>A</p>\n<hr>'],
    '段落後接 ===': ['A\n===', '<p>A</p>\n<p>===</p>'],
    '段落後接單獨的 -': ['A\n-', '<p>A</p>\n<p>-</p>'],
    '段落後接 --': ['A\n--', '<p>A</p>\n<p>--</p>'],
    // 非 1 開頭的有序項目照 CommonMark 不打斷段落，當段落文字（使用者決定，1.2.0）
    '段落後接 2. 當文字': ['補充\n2. 二', '<p>補充<br>\n2. 二</p>'],
    '清單、補充行、2.': ['1. 一\n補充\n2. 二', '<ol>\n<li>一</li>\n</ol>\n<p>補充<br>\n2. 二</p>'],
    '段落後接 1. 開清單': ['A\n1. a', '<p>A</p>\n<ol>\n<li>a</li>\n</ol>'],
  }

  for (const [name, [src, html]] of Object.entries(cases)) {
    it(name, async () => {
      expect(await render(src)).toBe(html)
    })
  }

  it('表格後直接接文字不會變成一列', async () => {
    for (const src of ['| a |\n|---|\n| 1 |\nP', 'a | b\n--|--\n1 | 2\nP']) {
      const html = await render(src)
      expect(html).toMatch(/<\/table>\n<p>P<\/p>$/)
      expect(html).not.toMatch(/<td>P<\/td>/)
    }
  })

  it('表格內的列不受影響', async () => {
    expect(await render('| a |\n|---|\n| 1 |\n| 2 |')).toContain('<tr><td>1</td></tr><tr><td>2</td></tr>')
  })

  it('緊鄰的清單項、巢狀清單、引用內的清單維持原結構', async () => {
    expect(await render('- a\n- b')).toBe('<ul>\n<li>a</li>\n<li>b</li>\n</ul>')
    expect(await render('- a\n  - b\n- c')).toBe(
      '<ul>\n<li>a\n<ul>\n<li>b</li>\n</ul>\n</li>\n<li>c</li>\n</ul>'
    )
    expect(await render('> q\n> - a\n> - b')).toBe(
      '<blockquote>\n<p>q</p>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n</blockquote>'
    )
  })

  it('引用內的空引用行仍是段落分隔', async () => {
    expect(await render('> a\n>\n> b')).toBe('<blockquote>\n<p>a</p>\n<p>b</p>\n</blockquote>')
  })

  it('清單與引用內的程式碼區塊不受硬換行影響', async () => {
    expect(await render('- a\n  ```\n  x\n  ```')).toContain('<pre><code>x\n</code></pre>')
    expect(await render('> ```\n> x\n> ```')).toContain('<pre><code>x\n</code></pre>')
  })

  it('空行隔開的 --- 仍是分隔線，frontmatter 不受影響', async () => {
    expect(await render('A\n\n---\n\nB')).toContain('<hr>')
    // 此檔的管線沒有 remark-frontmatter，故在前處理層確認 frontmatter 原樣保留
    expect(preprocessMarkdown('---\ntitle: x\n---\n正文')).toBe('---\ntitle: x\n---\n正文  ')
  })
})

/**
 * HTML 區塊不吃掉下一行（1.1.0）。
 *
 * CommonMark 的 HTML 區塊會一直延續到下一個空行。`<iframe>`（type 6）、單獨一行的
 * `<img>`（type 7）、一行就關閉的 `<div>…</div>` 後面緊接的那一行，原本會被當成原始
 * HTML 吃進去：Markdown 不解析，而且 iframe 後的文字跟它擠在同一行。
 * 編輯器把貼上的 YouTube 網址換成一行 `<iframe>`，這種寫法因此很常見。
 */
describe('HTML 區塊不吃掉下一行', () => {
  const Y = '<iframe src="https://www.youtube.com/embed/abc" allowfullscreen></iframe>'

  it('iframe 後緊接的文字換行顯示，Markdown 照常解析', async () => {
    expect(await render(`前文\n${Y}\n**後文**`)).toMatch(
      /^<p>前文<br>\n<span><\/span><iframe [^>]*><\/iframe><br>\n<strong>後文<\/strong><\/p>$/
    )
  })

  it('iframe 前後空一行與一般段落一樣各補一個 <br>', async () => {
    const html = await render(`前文\n\n${Y}\n\n後文`)
    expect(html).toMatch(/<p>前文<br>\n<br><\/p>/)
    expect(html).toMatch(/<\/iframe><br>\n<br><\/p>\n<p>後文<\/p>$/)
  })

  it('行內的 iframe 不受影響', async () => {
    expect(await render(`看 ${Y} 好`)).toMatch(/^<p>看 <iframe[^>]*><\/iframe> 好<\/p>$/)
  })

  it('沒關閉的 iframe 不改寫', async () => {
    expect(preprocessMarkdown('<iframe src="x">')).toBe('<iframe src="x">')
  })

  it('單獨一行的 img 後緊接的文字換行顯示', async () => {
    expect(await render('前文\n\n<img src="a.png">\n**後文**')).toMatch(
      /<p><span><\/span><img src="a.png"><br>\n<strong>後文<\/strong><\/p>$/
    )
  })

  it('一行就關閉的 div 後緊接的文字成為獨立段落', async () => {
    const html = await render('<div align="center">置中</div>\n**後文**')
    expect(html).toMatch(/<\/div>\s*<p><strong>後文<\/strong><\/p>$/)
  })

  it('<hr> 標籤後緊接的文字成為獨立段落', async () => {
    expect(await render('<hr>\n後文')).toMatch(/<hr>\s*<p>後文<\/p>$/)
  })

  it('單獨一行的區塊標籤只是那一行，中間照常是 Markdown（2.0.0）', async () => {
    expect(await render('<div>\n<p>x</p>\n內容\n</div>')).toBe('<div>\n<p>x</p>\n<p>內容</p>\n</div>')
    expect(await render('<details>\n<summary>s</summary>\n**內容**\n</details>')).toBe(
      '<details>\n<summary>s</summary>\n<p><strong>內容</strong></p>\n</details>'
    )
  })
})

/**
 * 嚴格的 frontmatter 判斷（1.1.0）。
 *
 * remark-frontmatter 會把開頭任何 `---` … `---` 區塊藏起來。使用者在簡介、留言
 * 開頭打一段 `---` 包起來的字，整段就從預覽消失，編輯器卻照樣顯示。所以只有每一行
 * 都像設定（YAML `key: value`、TOML `key = value`）的區塊才算 frontmatter；其餘當內文，
 * 並在前面補一個空行，讓 remark-frontmatter 認不出來。
 *
 * islas-shared 的 renderMarkdown 有掛 remark-frontmatter，這組用同樣的管線。
 */
describe('frontmatter 只認嚴格的設定區塊', async () => {
  const remarkFrontmatter = (await import('remark-frontmatter')).default
  const withFmOptions = (options = {}) => unified()
    .use(remarkParse)
    .use(remarkWysiwygBreaks, options)
    .use(remarkGfm)
    .use(remarkFrontmatter, ['yaml', 'toml'])
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeStringify, { allowDangerousHtml: true })
  const withFm = withFmOptions()
  const renderFm = async (src: string) => String(await withFm.process(src))

  describe('是 frontmatter：藏起來', () => {
    const cases: Record<string, string> = {
      'YAML': '---\ntitle: x\n---\n正文',
      'YAML 多種寫法': '---\ntitle: x\ntags:\n  - a\n- b\n# 註解\nempty:\n---\n正文',
      'TOML': '+++\na = 1\n[section]\nb = "x"\n+++\n正文',
      'CRLF': '---\r\ntitle: x\r\n---\r\n正文',
      // 後端產生的檔案（artia 的 Nuxt Content）以註解橫幅開頭
      '註解開頭': '---\n# ====== 系統欄位 ======\n_path: /a/b # 說明\n_draft: false\n\n# ====== 標準 ======\ntitle: "x"\n---\n正文',
    }
    for (const [name, src] of Object.entries(cases)) {
      it(name, async () => {
        expect(await renderFm(src)).toBe('<p>正文</p>')
      })
    }

    it('只有 frontmatter、沒有內文', async () => {
      expect(preprocessMarkdown('---\ntitle: x\n---')).toBe('---\ntitle: x\n---')
      expect(await renderFm('---\ntitle: x\n---')).toBe('')
    })

    it('preserveFrontmatter: false 時一律當內文', async () => {
      const html = String(await withFmOptions({ preserveFrontmatter: false }).process('---\ntitle: x\n---\n正文'))
      expect(html).toContain('title: x')
    })
  })

  describe('不是 frontmatter：照內文顯示', () => {
    const cases: Record<string, [string, string]> = {
      '一般文字': ['---\n標題文字\n---\n正文', '<hr>\n<p>標題文字</p>\n<hr>\n<p>正文</p>'],
      '英文句子': ['---\nHello, world\n---\n正文', '<hr>\n<p>Hello, world</p>\n<hr>\n<p>正文</p>'],
      '非 ASCII 的鍵': ['---\n標題: 文字\n---\n正文', '<hr>\n<p>標題: 文字</p>\n<hr>\n<p>正文</p>'],
      '設定混著一般文字': ['---\ntitle: x\n正文一句\n---\n正文', '<hr>\n<p>title: x<br>\n正文一句</p>\n<hr>\n<p>正文</p>'],
      '空區塊': ['---\n---\n正文', '<hr>\n<hr>\n<p>正文</p>'],
      '只有註解': ['---\n# 標題\n---\n正文', '<hr>\n<h1>標題</h1>\n<hr>\n<p>正文</p>'],
      'TOML 圍欄包一般文字': ['+++\n文字\n+++\n正文', '<p>+++<br>\n文字<br>\n+++<br>\n正文</p>'],
      '開頭只有一條分隔線': ['---\n\n正文', '<hr>\n<br>\n<p>正文</p>'],
    }
    for (const [name, [src, html]] of Object.entries(cases)) {
      it(name, async () => {
        expect(await renderFm(src)).toBe(html)
      })
    }
  })
})

/**
 * 清單外段落開頭的半形空白照原樣保留（1.2.0）。
 *
 * 編輯器保留使用者打的開頭空白，也從不產生縮排程式碼區塊；CommonMark 卻會吃掉
 * 1–3 個空白，4 個以上變成 <pre><code>。清單外的段落行改用等寬數量的 U+00A0
 * （Tab 照 4 欄 Tab stop 展開），清單底下的縮排行仍歸那一項，交給解析器。
 */
describe('段落開頭的半形空白照原樣保留', () => {
  // N：見檔案層級

  it('1–3 個空白保留', async () => {
    expect(await render('  縮兩格')).toBe(`<p>${N(2)}縮兩格</p>`)
  })

  it('4 個以上空白不變程式碼區塊', async () => {
    const html = await render('前文\n\n    縮四格\n      縮六格')
    expect(html).not.toContain('<pre>')
    expect(html).toMatch(new RegExp(`\\n<p>${N(4)}縮四格<br>\\n${N(6)}縮六格</p>$`))
  })

  it('文件開頭是 Tab 時是程式碼（2.0.0）；空白後面才接 Tab 的展開成 4 欄', async () => {
    expect(await render('\t縮排')).toBe('<pre><code>縮排\n</code></pre>')
    expect(await render('  \t縮排')).toBe(`<p>${N(4)}縮排</p>`)
  })

  it('段落第二行的開頭空白也保留', async () => {
    expect(await render('第一行\n   第二行')).toBe(`<p>第一行<br>\n${N(3)}第二行</p>`)
  })

  it('全形空白照舊', async () => {
    expect(await render('　　全形')).toBe('<p>　　全形</p>')
  })

  it('清單底下的縮排行仍併入該項，不另外保留空白', async () => {
    expect(await render('1. 一\n\t補充\n2. 二')).toBe('<ol>\n<li>一<br>\n補充</li>\n<li>二</li>\n</ol>')
    expect(await render('- a\n   b')).toBe('<ul>\n<li>a<br>\nb</li>\n</ul>')
  })

  it('引用後的縮排行獨立成段並保留空白', async () => {
    expect(await render('> q\n  P')).toBe(`<blockquote>\n<p>q</p>\n</blockquote>\n<p>${N(2)}P</p>`)
  })

  it('空行後縮排不到項目文字欄位的行離開清單並保留空白', async () => {
    expect(await render('- a\n\n\n P')).toMatch(new RegExp(`^<ul>\\n<li>a</li>\\n</ul>\\n<p><br><br></p>\\n<p>${N(1)}P</p>$`))
    expect(await render('1. a\n\n  P')).toMatch(new RegExp(`^<ol>\\n<li>a</li>\\n</ol>\\n<br>\\n<p>${N(2)}P</p>$`))
  })

  it('縮排 4 格以上的清單、引言、標題仍是該語法', async () => {
    expect(await render('    - x')).toBe('<ul>\n<li>x</li>\n</ul>')
    expect(await render('    1. x')).toBe('<ol>\n<li>x</li>\n</ol>')
    expect(await render('    > x')).toBe('<blockquote>\n<p>x</p>\n</blockquote>')
    expect(await render('    # x')).toBe('<h1>x</h1>')
  })

  it('清單內的巢狀縮排不受影響', async () => {
    expect(await render('- a\n    - b')).toBe('<ul>\n<li>a\n<ul>\n<li>b</li>\n</ul>\n</li>\n</ul>')
  })

  it('圍欄程式碼內的縮排不受影響', async () => {
    expect(await render('```\n    x\n```')).toBe('<pre><code>    x\n</code></pre>')
  })

  it('縮排的 HTML 區塊不變成段落文字', async () => {
    // 仍是原始 HTML 區塊（不包進 <p>），下一行照 1.1.0 規則獨立成段
    expect(await render('  <div>置中</div>\n後文')).toMatch(/^ *<div>置中<\/div> *\n<p>後文<\/p>$/)
  })
})

/**
 * 清單項目底下隔著空行的縮排行留在該項目，空行以 <br> 放進項目裡（1.2.0）。
 *
 * 編輯器把縮到項目文字欄位的行算在那一項，空行也照樣顯示。原本兩個以上空行會補
 * 一段獨立的 <br> 而把清單切開，一個空行則不顯示。
 */
describe('清單項目內的空行', () => {
  it('空兩行：留在同一項，顯示兩行空行', async () => {
    expect(await render('- 一\n\n\n  補充')).toBe('<ul>\n<li>一<br>\n<br><br>\n補充</li>\n</ul>')
  })

  it('有序清單：後面的項目仍在同一個 <ol>', async () => {
    expect(await render('1. 一\n\n\n   補充\n2. 二')).toBe(
      '<ol>\n<li>一<br>\n<br><br>\n補充</li>\n<li>二</li>\n</ol>'
    )
  })

  it('Tab 縮排也算在項目內', async () => {
    expect(await render('- 一\n\n\n\t補充')).toBe('<ul>\n<li>一<br>\n<br><br>\n補充</li>\n</ul>')
  })

  it('巢狀項目後回到外層項目的文字欄位', async () => {
    const html = await render('- a\n  - b\n\n\n  補充')
    expect(html).toMatch(/<li>b<\/li>\n<\/ul>\n<p><br><br>\n補充<\/p>\n<\/li>\n<\/ul>$/)
  })

  it('縮到巢狀項目的文字欄位就留在巢狀項目', async () => {
    expect(await render('- a\n  - b\n\n\n    補充')).toMatch(/<li>b<br>\n<br><br>\n補充<\/li>/)
  })

  it('空行後的同類項目、巢狀項目、程式碼區塊維持原行為', async () => {
    expect(await render('- a\n\n- b')).not.toContain('<br>')
    expect(await render('- a\n\n  - b')).not.toContain('<br>')
    expect(await render('- a\n\n  ```\n  x\n  ```')).not.toContain('<br>')
  })
})

/**
 * 2.0.0：每個空行都佔一行高度，所以任何區塊都不能靠空行結束。
 *
 * - CommonMark 第 6、7 種 HTML 區塊（區塊標籤、單獨一行的標籤）一直延續到空行；這裡只到那一行，
 *   下面的行照常是 Markdown，標籤照樣在 HTML 裡配對成巢狀。
 * - 有自己結尾的區塊（圍欄、<pre>、註解…）裡面原封不動：由解析器找範圍，不再只認 ```。
 * - 縮排程式碼只認 Tab。
 */
describe('單獨一行的 HTML 只到那一行（2.0.0）', () => {
  it('div 包住的內容照常是 Markdown，換行照打的顯示；</div> 的下一行另起一段', async () => {
    expect(await render('<div style="text-align: center">\n**置中**\n第二行\n- 項目\n</div>\n後文')).toBe(
      '<div style="text-align: center">\n<p><strong>置中</strong><br>\n第二行</p>\n<ul>\n<li>項目</li>\n</ul>\n</div>\n<p>後文</p>'
    )
  })

  it('清單項目裡的 div 不切斷清單', async () => {
    expect(await render('- 項目\n  <div style="text-align: center">\n  **x**\n  </div>\n- 二')).toBe(
      '<ul>\n<li>項目\n<div style="text-align: center">\n<strong>x</strong>\n</div>\n</li>\n<li>二</li>\n</ul>'
    )
  })

  it('引用裡的 div', async () => {
    expect(await render('> <div>\n> **x**\n> </div>')).toMatch(
      /^<blockquote>\n<div>\s*\n<p><strong>x<\/strong><\/p>\n<\/div>\s*\n<\/blockquote>$/
    )
  })

  it('巢狀的 div', async () => {
    expect(await render('<div>\n<div style="text-align: right">\n**x**\n</div>\n</div>')).toBe(
      '<div>\n<div style="text-align: right">\n<p><strong>x</strong></p>\n</div>\n</div>'
    )
  })

  it('區塊標籤中間有空行：只有一個區塊，空行照常是 <br>', async () => {
    expect(await render('<section>\na\n\nb\n</section>')).toBe('<section>\n<p>a<br>\n<br></p>\n<p>b</p>\n</section>')
    expect(await render('<div>\n\n內容\n\n</div>')).toBe('<div>\n<br>\n<p>內容<br>\n<br></p>\n</div>')
  })

  it('沒有結尾的標籤：下面的行照常是 Markdown', async () => {
    expect(await render('<span style="color: red">\n**x**\n下一行')).toBe(
      '<span style="color: red">\n<p><strong>x</strong><br>\n下一行</p></span>'
    )
  })

  it('文字下一行的單獨標籤不打斷段落（照 CommonMark）', async () => {
    expect(await render('文字\n<span>\n接續')).toBe('<p>文字<br>\n<span><br>\n接續</span></p>')
  })

  it('清單項目裡一行寫完的 HTML 不讓清單變寬鬆', async () => {
    expect(await render('- a\n  <p>x</p>\n  b')).toBe('<ul>\n<li>a\n<p>x</p>\nb</li>\n</ul>')
  })
})

describe('有自己結尾的區塊裡面原封不動（2.0.0）', () => {
  it('<pre> 中間有空行：還是同一個 <pre>，內容不變', async () => {
    expect(await render('<pre>\na  b\n\nc\n</pre>\n後文')).toBe('<pre>a  b\n\nc\n</pre>\n<p>後文</p>')
  })

  it('單獨的 </pre> 也只到那一行，下一行照常', async () => {
    expect(await render('</pre>\n**x**')).toBe('\n<p><strong>x</strong></p>')
  })

  it('註解裡不補 <br>', async () => {
    expect(await render('<!--\na\n\nb\n-->\n後文')).toBe('<!--\na\n\nb\n-->\n<p>後文</p>')
  })

  it('~~~ 圍欄：內容不變（行尾不補空白，裡面的 <div> 不處理）', async () => {
    expect(await render('~~~\n<div>\n**x**\n~~~\n後文')).toBe('<pre><code>&#x3C;div>\n**x**\n</code></pre>\n<p>後文</p>')
  })

  it('沒關閉的 ```：照 CommonMark 到文件結尾都是程式碼', async () => {
    expect(await render('```\ncode\n\nmore')).toBe('<pre><code>code\n\nmore\n</code></pre>')
  })

  it('行內的 ``` 不是程式碼區塊，換行照常', async () => {
    expect(await render('前 ```x``` 後\n下一行')).toBe('<p>前 <code>x</code> 後<br>\n下一行</p>')
  })
})

describe('縮排程式碼只認 Tab（2.0.0）', () => {
  it('Tab 開頭是程式碼；接下來縮 4 欄以上的行（空白或 Tab）與中間的空行都在裡面', async () => {
    expect(await render('\tcode\n    more\n\n\tlast\n後文')).toBe(
      '<pre><code>code\nmore\n\nlast\n</code></pre>\n<p>後文</p>'
    )
  })

  it('標題、引用後面緊接的 Tab 行也是程式碼（各行獨立）', async () => {
    expect(await render('# 標題\n\tcode')).toBe('<h1>標題</h1>\n<pre><code>code\n</code></pre>')
    expect(await render('> 引言\n\tcode')).toBe('<blockquote>\n<p>引言</p>\n</blockquote>\n<pre><code>code\n</code></pre>')
  })

  it('文字下一行的 Tab 行是段落的接續（程式碼不打斷段落），Tab 展開成 4 欄', async () => {
    expect(await render('文字\n\t接續')).toBe(`<p>文字<br>\n${N(4)}接續</p>`)
  })

  it('半形空白不管幾個都不是程式碼', async () => {
    expect(await render('    不是程式碼')).toBe(`<p>${N(4)}不是程式碼</p>`)
  })
})

/**
 * 只掛區塊規則的選項（2.1.0）。Nuxt Content／mdc 在交給 remark 前就拆掉 front matter，
 * 換行前處理得在那之前對整份檔案做，外掛只負責區塊規則。
 */
describe('preprocess: false 只掛區塊規則', () => {
  const blockRulesOnly = unified()
    .use(remarkParse)
    .use(remarkWysiwygBreaks, { preprocess: false })
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeStringify, { allowDangerousHtml: true })
  const renderRules = async (src: string) => String(await blockRulesOnly.process(src))

  it('不做換行前處理', async () => {
    expect(await renderRules('a\nb')).toBe('<p>a\nb</p>')
    expect(await renderRules('a\n\n\nb')).toBe('<p>a</p>\n<p>b</p>')
  })

  it('區塊規則照樣生效', async () => {
    expect(await renderRules('    x')).toBe('<p>x</p>')
    expect(await renderRules('\tx')).toBe('<pre><code>x\n</code></pre>')
    expect(await renderRules('<div>a</div>\n**b**')).toBe('<div>a</div>\n<p><strong>b</strong></p>')
  })

  it('呼叫端先前處理，結果跟整支外掛一樣', async () => {
    for (const src of ['第一行\n第二行\n\n\n第三行', '- 一\n\n\n  補充', '  縮排\n<iframe src="x"></iframe>\n後文']) {
      expect(await renderRules(preprocessMarkdown(src))).toBe(await render(src))
    }
  })
})
