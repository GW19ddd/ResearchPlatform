/**
 * 论文审查引擎：稿件解析、本地查重、引用核验、审稿意见与维度评分。
 *
 * 原则：
 * - 只对真实输入计算：正文来自用户导入/编辑器，比对范围来自用户的比对库与工作区其他稿件；
 * - 每条结论都能回溯到原文句子或 BibTeX 字段，不生成无法核对的内容；
 * - 查重是本地文本比对，不联网检索公开数据库，也不冒充期刊正式查重。
 */

export type AuditLevel = 'ok' | 'info' | 'warn' | 'risk'

export type CorpusKind = 'library' | 'workspace' | 'literature' | 'feed'

export type CorpusDoc = {
  name: string
  kind: CorpusKind
  text: string
  meta?: { authors?: string; year?: string; venue?: string }
}

export type SimilarityMatch = {
  section: string
  text: string
  source: string
  kind: CorpusKind
  percent: number
  sourceText: string
}

export type SimilaritySource = {
  name: string
  kind: CorpusKind
  matches: number
  chars: number
  percent: number
  topPercent: number
  excerpt: string
}

/** 文档级相似（winnowing 指纹），用于「最相似的库内文献」排序。 */
export type SimilarDoc = { name: string; kind: CorpusKind; percent: number; meta?: CorpusDoc['meta'] }

export type LibraryCoverage = {
  total: number
  matched: number
  matchedTitles: string[]
  missingTitles: string[]
}

export type SelfRepeat = { text: string; count: number; section: string }

export type AuditDimension = {
  key: string
  label: string
  score: number | null
  note: string
  detail: string
}

export type CitationIssue = {
  level: AuditLevel
  code: string
  title: string
  detail: string
  items?: string[]
}

export type ReviewComment = {
  area: string
  level: 'major' | 'minor' | 'positive'
  text: string
  suggestion?: string
}

export type BibEntry = {
  key: string
  type: string
  source: 'bib' | 'bibitem'
  title: string
  author: string
  year: string
  doi: string
  url: string
  venue: string
}

export type PaperAudit = {
  file: string
  source: string
  fingerprint: string
  generatedAt: string
  threshold: number
  words: number
  stats: {
    sections: string[]
    paragraphs: number
    citationCount: number
    uniqueCites: number
    bibCount: number
    figures: number
    tables: number
    equations: number
    doiCount: number
  }
  score: {
    overall: number
    grade: 'A' | 'B' | 'C' | 'D'
    verdict: string
    integrity: AuditLevel
    integrityNote: string
    dimensions: AuditDimension[]
    weights: string[]
  }
  similarity: {
    available: boolean
    percent: number | null
    threshold: number
    corpusCount: number
    corpusChars: number
    sources: SimilaritySource[]
    matches: SimilarityMatch[]
    similarDocs: SimilarDoc[]
    selfRepeats: SelfRepeat[]
    algorithm: string
    note: string
  }
  citations: {
    issues: CitationIssue[]
    cited: string[]
    missing: string[]
    unused: string[]
    entries: BibEntry[]
    library?: LibraryCoverage
    numericCites?: number
    nociteAll: boolean
  }
  review: {
    summary: string
    strengths: string[]
    comments: ReviewComment[]
    recommendation: string
  }
  rubric: { key: string; label: string; criteria: string; standard: string }[]
  recommendations: string[]
  scope: string
}

export type AuditInput = {
  file: string
  source?: string
  tex: string
  bib?: string
  corpus?: CorpusDoc[]
  libraryRefs?: { title: string; doi?: string }[]
  threshold?: number
  now?: Date
}

const DEFAULT_THRESHOLD = 15
const REQUIRED_SECTIONS = [
  { re: /引言|绪论|背景|introduction|background/i, label: '引言' },
  { re: /方法|办法|模型|method|methodology|approach/i, label: '方法' },
  { re: /实验|结果|评估|experiment|result|evaluation/i, label: '结果' },
  { re: /结论|讨论|总结|conclusion|discussion/i, label: '结论' },
]

export const AUDIT_SCOPE =
  '本地分析：正文与参考文献只在本浏览器内解析；查重覆盖你导入的比对文献、工作区文件，以及工作台文献库与论文流中的摘要/笔记（可在比对范围中开关），不联网检索公开数据库，也不替代期刊正式查重。'

/** 评分口径：每个维度对应哪些可核对的检查项与参考规范。 */
export const AUDIT_RUBRIC: { key: string; label: string; criteria: string; standard: string }[] = [
  {
    key: 'originality',
    label: '原创性',
    criteria: '逐句与比对材料重合度（6 字中文 / 4 词英文 shingle 包含度，阈值可调）+ 全文内部重复',
    standard: '文本相似度检测（shingling / winnowing 指纹，MOSS 类开源查重同款思路）',
  },
  {
    key: 'citation',
    label: '引用规范',
    criteria: '引用键↔条目对应、重复键、字段完整（作者/年份/标题）、DOI 格式、未引用条目、近五年占比',
    standard: 'GB/T 7714 与 DOI 规范（10.xxxx/ 前缀）的机器可核验部分',
  },
  {
    key: 'rigor',
    label: '论证质量',
    criteria: 'IMRaD 结构覆盖、图/表/公式证据、引用密度、强断言是否绑定数字或引用',
    standard: '同行评审常见意见清单（结构完整性 / 证据充分性）',
  },
  {
    key: 'writing',
    label: '写作规范',
    criteria: '标题、摘要长度、关键词、篇幅、超长句、空泛强调词',
    standard: '期刊投稿规范中的可自动检查项',
  },
  {
    key: 'reproducibility',
    label: '可复现性',
    criteria: '随机种子、重复次数、实验环境、复现说明、数据/代码可用性声明',
    standard: 'ACM Artifact Review 与 TOP Guidelines 的可复现信号清单',
  },
]

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const pct1 = (v: number) => Math.round(v * 10) / 10
const uniq = (arr: string[]) => Array.from(new Set(arr))

/** 去掉 LaTeX 标记，保留可读正文（换行保留，供分句与段落统计）。 */
export function stripTex(src: string): string {
  let s = String(src || '')
  s = s.replace(/\\%/g, '\u0001')
  s = s.replace(/(^|[^\\])%.*$/gm, '$1 ')
  s = s.replace(/\u0001/g, '%')
  s = s.replace(
    /\\begin\{(equation\*?|align\*?|eqnarray\*?|gather\*?|multline\*?|figure\*?|table\*?|tabular\*?|verbatim\*?|lstlisting|thebibliography|algorithm\*?|algorithmic)\}[\s\S]*?\\end\{\1\}/g,
    ' ',
  )
  s = s.replace(/\\(?:cite[a-zA-Z]*|nocite|ref|eqref|autoref|cref|Cref|label|includegraphics)[*]?\s*(?:\[[^\]]*\]\s*){0,2}(?:\{[^}]*\})?/g, ' ')
  s = s.replace(/\\(?:bibliographystyle|bibliography|addbibresource|printbibliography)\*?\s*(?:\[[^\]]*\]\s*)?(?:\{[^}]*\})?/g, ' ')
  s = s.replace(/\\href\s*\{[^}]*\}\s*\{([^{}]*)\}/g, ' $1 ')
  s = s.replace(/\\url\s*\{[^}]*\}/g, ' ')
  s = s.replace(
    /\\(?:textbf|textit|emph|underline|text|textrm|textsf|texttt|mbox|hbox|section|subsection|subsubsection|paragraph|title|author|caption|keywords)\*?\s*\{([^{}]*)\}/g,
    ' $1 ',
  )
  s = s.replace(/\\item\s*(?:\[[^\]]*\])?/g, '\n')
  s = s.replace(/\$\$[\s\S]*?\$\$/g, ' ')
  s = s.replace(/\$[^$]*\$/g, ' ')
  s = s.replace(/\\[a-zA-Z@]+\*?(\[[^\]]*\])?/g, ' ')
  s = s.replace(/[{}\\]/g, ' ')
  s = s.replace(/[~^_&]/g, ' ')
  s = s.replace(/[ \t]+/g, ' ')
  s = s.replace(/\n{3,}/g, '\n\n')
  return s.trim()
}

const looksLikeTex = (text: string) => /\\[a-zA-Z]{2,}/.test(text) || /\\begin\{/.test(text)

export function countWords(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fa5]/g) || []).length
  const en = (text.match(/[A-Za-z]+/g) || []).length
  return cjk + en
}

export function textFingerprint(text: string): string {
  const t = String(text || '')
  let h = 5381
  for (let i = 0; i < t.length; i += 1) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0
  return `${t.length.toString(36)}-${h.toString(36)}`
}

const PLAIN_HEADINGS: { re: RegExp; label: string }[] = [
  { re: /^(?:\d+(?:\.\d+)*\.?\s*)?(abstract|摘要)\s*[:：]?$/i, label: '摘要' },
  { re: /^(?:\d+(?:\.\d+)*\.?\s*)?(introduction|引言|绪论)\s*[:：]?$/i, label: '引言' },
  { re: /^(?:\d+(?:\.\d+)*\.?\s*)?(related work|related works|background|相关工作|研究背景)\s*[:：]?$/i, label: '相关工作' },
  { re: /^(?:\d+(?:\.\d+)*\.?\s*)?(methods?|methodology|approach|方法|模型)\s*[:：]?$/i, label: '方法' },
  { re: /^(?:\d+(?:\.\d+)*\.?\s*)?(experiments?|experimental setup|实验|实验设置)\s*[:：]?$/i, label: '实验' },
  { re: /^(?:\d+(?:\.\d+)*\.?\s*)?(results?|evaluation|结果|结果与分析)\s*[:：]?$/i, label: '结果' },
  { re: /^(?:\d+(?:\.\d+)*\.?\s*)?(discussion|讨论)\s*[:：]?$/i, label: '讨论' },
  { re: /^(?:\d+(?:\.\d+)*\.?\s*)?(conclusions?|concluding remarks|结论|总结)\s*[:：]?$/i, label: '结论' },
  { re: /^(?:\d+(?:\.\d+)*\.?\s*)?(references|bibliography|参考文献)\s*[:：]?$/i, label: '参考文献' },
]
const PLAIN_KEYWORDS = /^(?:key\s*words?|关键词)\s*[:：]\s*(.+)$/i

function normalizePlain(src: string): string {
  return String(src || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 纯文本（PDF/Word 抽取结果）按常见标题行切小节；没有标题行时整篇作为「正文」。 */
function splitPlainSections(text: string): { name: string; text: string }[] {
  const lines = text.split('\n')
  const sections: { name: string; text: string[] }[] = []
  let current: { name: string; text: string[] } | null = null
  let headingCount = 0
  for (const raw of lines) {
    const line = raw.trim()
    const kw = PLAIN_KEYWORDS.exec(line)
    if (kw) {
      headingCount += 1
      sections.push({ name: '关键词', text: [kw[1]] })
      current = null
      continue
    }
    const head = PLAIN_HEADINGS.find((h) => h.re.test(line))
    if (head) {
      headingCount += 1
      current = { name: head.label, text: [] }
      sections.push(current)
      continue
    }
    if (current) current.text.push(line)
  }
  if (!headingCount) return []
  return sections
    .map((s) => ({ name: s.name, text: s.text.join('\n').trim() }))
    .filter((s) => s.name === '关键词' || s.text)
}

/** 按 \section / \subsection 切分正文；摘要、关键词单独作为小节返回。纯文本按标题行切分。 */
export function parseSections(tex: string): { name: string; text: string }[] {
  const raw = String(tex || '')
  if (!looksLikeTex(raw)) {
    const plain = normalizePlain(raw)
    const secs = splitPlainSections(plain)
    return secs.length ? secs : [{ name: '正文', text: plain }]
  }
  const clean = raw
    .replace(/\\%/g, '\u0001')
    .replace(/(^|[^\\])%.*$/gm, '$1 ')
    .replace(/\u0001/g, '%')
  const out: { name: string; text: string }[] = []
  const abs = clean.match(/\\begin\{abstract\}([\s\S]*?)\\end\{abstract\}/)
  if (abs) out.push({ name: '摘要', text: stripTex(abs[1]) })
  const kw =
    clean.match(/\\keywords\s*\{([^{}]*)\}/) ||
    clean.match(/\\begin\{keywords\}([\s\S]*?)\\end\{keywords\}/)
  if (kw) out.push({ name: '关键词', text: stripTex(kw[1]) })

  const re = /\\(?:sub)?section\*?\s*\{([^{}]*)\}/g
  const marks: { name: string; index: number; bodyStart: number }[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(clean))) {
    marks.push({ name: m[1].trim() || '未命名小节', index: m.index, bodyStart: m.index + m[0].length })
  }
  if (!marks.length) {
    const body = clean.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/)
    out.push({ name: '正文', text: stripTex(body ? body[1] : clean) })
    return out
  }
  marks.forEach((mk, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].index : clean.length
    out.push({ name: mk.name, text: stripTex(clean.slice(mk.bodyStart, end)) })
  })
  return out
}

function splitSentences(text: string): string[] {
  return String(text || '')
    .split(/(?<=[。！？!?；;])\s*|\n+|(?<=[A-Za-z0-9%)\]])\.\s+(?=[A-Z0-9\u4e00-\u9fa5])/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function sentencesOf(sections: { name: string; text: string }[]): { section: string; text: string }[] {
  const out: { section: string; text: string }[] = []
  sections.forEach((sec) => {
    if (sec.name === '关键词' || sec.name === '参考文献') return
    splitSentences(sec.text).forEach((t) => {
      const cjk = (t.match(/[\u4e00-\u9fa5]/g) || []).length
      const en = (t.match(/[A-Za-z]+/g) || []).length
      if (cjk >= 10 || en >= 6) out.push({ section: sec.name, text: t })
    })
  })
  return out
}

function shingles(text: string): Set<string> {
  const norm = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  const set = new Set<string>()
  ;(norm.match(/[\u4e00-\u9fa5]+/g) || []).forEach((seg) => {
    for (let i = 0; i + 6 <= seg.length; i += 1) set.add(`c:${seg.slice(i, i + 6)}`)
  })
  const words = norm.match(/[a-z0-9]+/g) || []
  for (let i = 0; i + 4 <= words.length; i += 1) set.add(`w:${words.slice(i, i + 4).join(' ')}`)
  return set
}

function containment(a: Set<string>, b: Set<string>): number {
  if (!a.size) return 0
  let hit = 0
  a.forEach((s) => {
    if (b.has(s)) hit += 1
  })
  return hit / a.size
}

/** 中文按字、英文数字按词切成 token，供 winnowing 指纹使用。 */
function winnowTokens(text: string): string[] {
  const s = String(text || '').toLowerCase()
  const tokens: string[] = []
  let word = ''
  for (const ch of s) {
    if (/[a-z0-9]/.test(ch)) {
      word += ch
      continue
    }
    if (word) {
      tokens.push(`w:${word}`)
      word = ''
    }
    if (/[\u4e00-\u9fa5]/.test(ch)) tokens.push(`c:${ch}`)
  }
  if (word) tokens.push(`w:${word}`)
  return tokens
}

function fnv1a(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}

/**
 * Winnowing 指纹（Schleimer 等，2003）：k-gram 哈希后在窗口 w 内取最小值。
 * 任意长度 ≥ k + w − 1 个 token 的公共片段，两侧至少有一个相同指纹。
 */
export function winnowFingerprint(text: string, k = 5, w = 4): Set<number> {
  const tokens = winnowTokens(text)
  const out = new Set<number>()
  if (tokens.length < k) return out
  const grams: number[] = []
  for (let i = 0; i + k <= tokens.length; i += 1) grams.push(fnv1a(tokens.slice(i, i + k).join('\u0001')))
  for (let i = 0; i + w <= grams.length; i += 1) {
    let min = grams[i]
    for (let j = i + 1; j < i + w; j += 1) if (grams[j] < min) min = grams[j]
    out.add(min)
  }
  if (!out.size) out.add(Math.min(...grams))
  return out
}

function fingerprintOverlap(a: Set<number>, b: Set<number>): number {
  if (!a.size || !b.size) return 0
  let hit = 0
  a.forEach((h) => {
    if (b.has(h)) hit += 1
  })
  return hit / Math.min(a.size, b.size)
}

function normalizeSentence(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s，。！？；：、,.!?;:'"“”‘’()（）[\]【】<>《》]/g, '')
}

function cleanFieldValue(v: string): string {
  return String(v || '')
    .replace(/\\[a-zA-Z]+\s*/g, ' ')
    .replace(/\\+/g, ' ')
    .replace(/[{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseBibFields(body: string): Record<string, string> {
  const out: Record<string, string> = {}
  let i = 0
  while (i < body.length) {
    while (i < body.length && /[\s,]/.test(body[i])) i += 1
    if (i >= body.length) break
    const nameMatch = /^[A-Za-z][A-Za-z0-9_-]*/.exec(body.slice(i))
    if (!nameMatch) {
      i += 1
      continue
    }
    const name = nameMatch[0].toLowerCase()
    i += nameMatch[0].length
    while (i < body.length && /\s/.test(body[i])) i += 1
    if (body[i] !== '=') {
      while (i < body.length && body[i] !== ',') i += 1
      continue
    }
    i += 1
    while (i < body.length && /\s/.test(body[i])) i += 1
    let value = ''
    if (body[i] === '{') {
      const start = i
      let depth = 0
      for (; i < body.length; i += 1) {
        if (body[i] === '{') depth += 1
        else if (body[i] === '}') {
          depth -= 1
          if (depth === 0) {
            i += 1
            break
          }
        }
      }
      value = body.slice(start + 1, i - 1)
    } else if (body[i] === '"') {
      i += 1
      const start = i
      while (i < body.length && body[i] !== '"') i += 1
      value = body.slice(start, i)
      i += 1
    } else {
      const start = i
      while (i < body.length && body[i] !== ',' && body[i] !== '\n') i += 1
      value = body.slice(start, i)
    }
    out[name] = cleanFieldValue(value)
  }
  return out
}

/** 解析 .bib：按花括号/圆括号配平逐条读取，字段值支持嵌套花括号。 */
export function parseBib(srcRaw: string): BibEntry[] {
  const src = String(srcRaw || '')
  const out: BibEntry[] = []
  let i = 0
  while (i < src.length) {
    const at = src.indexOf('@', i)
    if (at < 0) break
    let j = at + 1
    while (j < src.length && /[A-Za-z]/.test(src[j])) j += 1
    const type = src.slice(at + 1, j).toLowerCase()
    while (j < src.length && /\s/.test(src[j])) j += 1
    const open = src[j]
    if (open !== '{' && open !== '(') {
      i = j + 1
      continue
    }
    const closeCh = open === '{' ? '}' : ')'
    let depth = 0
    let k = j
    for (; k < src.length; k += 1) {
      if (src[k] === open) depth += 1
      else if (src[k] === closeCh) {
        depth -= 1
        if (depth === 0) break
      }
    }
    if (k >= src.length) break
    const body = src.slice(j + 1, k)
    i = k + 1
    if (!type || type === 'comment' || type === 'string' || type === 'preamble') continue
    const comma = body.indexOf(',')
    if (comma < 0) continue
    const key = body.slice(0, comma).trim()
    if (!key) continue
    const fields = parseBibFields(body.slice(comma + 1))
    const year = (fields.year || '').match(/(?:19|20)\d{2}/)?.[0] || ''
    out.push({
      key,
      type,
      source: 'bib',
      title: fields.title || '',
      author: fields.author || fields.editor || '',
      year,
      doi: fields.doi || '',
      url: fields.url || fields.howpublished || '',
      venue: fields.journal || fields.booktitle || fields.publisher || fields.school || fields.institution || '',
    })
  }
  return out
}

/** 解析 thebibliography 里的 \bibitem（没有 .bib 文件时也能做条目核验）。 */
export function parseBibitems(texRaw: string): BibEntry[] {
  const tex = String(texRaw || '')
  const envMatch = /\\begin\{thebibliography\}([\s\S]*?)\\end\{thebibliography\}/.exec(tex)
  if (!envMatch) return []
  const body = envMatch[1]
  const out: BibEntry[] = []
  const re = /\\bibitem\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}([\s\S]*?)(?=\\bibitem|$)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(body))) {
    const key = m[1].trim()
    if (!key) continue
    const raw = m[2]
    const text = stripTex(raw)
    out.push({
      key,
      type: 'bibitem',
      source: 'bibitem',
      title: text.slice(0, 200),
      author: '',
      year: (text.match(/\((?:19|20)\d{2}\)|(?:19|20)\d{2}/)?.[0] || '').replace(/[()]/g, ''),
      doi: (raw.match(/10\.\d{4,9}\/[^\s{}]+/i)?.[0] || '').replace(/[.,;]+$/, ''),
      url: (raw.match(/https?:\/\/[^\s{}]+/)?.[0] || '').replace(/[.,;]+$/, ''),
      venue: '',
    })
  }
  return out
}

export function extractCites(texRaw: string): { keys: string[]; occurrences: number; nociteAll: boolean } {
  const tex = String(texRaw || '')
  const keys: string[] = []
  let occurrences = 0
  let nociteAll = false
  const re = /\\(?:cite[a-zA-Z]*|nocite)\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(tex))) {
    const isNocite = /^\\nocite/.test(m[0])
    m[1].split(',').forEach((rawKey) => {
      const key = rawKey.trim()
      if (!key) return
      if (key === '*') {
        if (isNocite) nociteAll = true
        return
      }
      occurrences += 1
      if (keys.indexOf(key) < 0) keys.push(key)
    })
  }
  return { keys, occurrences, nociteAll }
}

const normalizeDoi = (doi: string) => String(doi || '').replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').trim()
const DOI_RE = /^10\.\d{4,9}\/\S+$/

function gradeOf(overall: number): 'A' | 'B' | 'C' | 'D' {
  if (overall >= 85) return 'A'
  if (overall >= 72) return 'B'
  if (overall >= 60) return 'C'
  return 'D'
}

function verdictOf(overall: number): string {
  if (overall >= 85) return '结构、引用与证据链完整，可按小修意见打磨后投稿'
  if (overall >= 72) return '需要一轮大修：优先处理引用完整性与证据缺口'
  if (overall >= 60) return '存在明显缺口，按问题清单逐项修复后再审'
  return '尚不具备送审条件，先补齐正文结构、引用与证据'
}

type PreparedDoc = {
  name: string
  kind: CorpusKind
  meta?: CorpusDoc['meta']
  sh: Set<string>
  fp: Set<number>
  sentences: { text: string; sh: Set<string> }[]
}

export function auditPaper(input: AuditInput): PaperAudit {
  const now = input.now || new Date()
  const threshold = typeof input.threshold === 'number' && input.threshold > 0 ? input.threshold : DEFAULT_THRESHOLD
  const tex = String(input.tex || '')
  const sections = parseSections(tex)
  const sentences = sentencesOf(sections)
  const words = sections.reduce((acc, s) => acc + countWords(s.text), 0)
  const paragraphs = stripTex(tex)
    .split(/\n\s*\n/)
    .filter((p) => countWords(p) >= 10).length

  const bibParsed = parseBib(input.bib || '')
  const bibitems = parseBibitems(tex)
  const entries = [...bibParsed, ...bibitems]
  const citedInfo = extractCites(tex)
  const cited = citedInfo.keys
  const keys = new Set(entries.map((e) => e.key))
  const missing = cited.filter((k) => !keys.has(k))
  const unused = citedInfo.nociteAll ? [] : entries.filter((e) => cited.indexOf(e.key) < 0).map((e) => e.key)
  const uniqueCites = cited.length
  const citeOccurrences = citedInfo.occurrences

  // ---------- 本地查重（倒排索引 + winnowing 指纹） ----------
  const prepared: PreparedDoc[] = []
  let corpusChars = 0
  ;(input.corpus || []).forEach((doc) => {
    const raw = String(doc.text || '')
    if (!raw.trim()) return
    if (raw.trim() === tex.trim()) return
    const plain = (looksLikeTex(raw) ? stripTex(raw) : normalizePlain(raw)).slice(0, 60000)
    if (!plain.trim()) return
    corpusChars += countWords(plain)
    prepared.push({
      name: doc.name,
      kind: doc.kind,
      meta: doc.meta,
      sh: shingles(plain),
      fp: winnowFingerprint(plain),
      sentences: splitSentences(plain)
        .filter((t) => countWords(t) >= 6)
        .map((t) => ({ text: t, sh: shingles(t) })),
    })
  })
  // 倒排索引：shingle → 文档编号，避免逐句 × 逐文档的平方级扫描
  const gramIndex = new Map<string, number[]>()
  prepared.forEach((doc, idx) => {
    doc.sh.forEach((g) => {
      const arr = gramIndex.get(g)
      if (arr) arr.push(idx)
      else gramIndex.set(g, [idx])
    })
  })

  const simAvailable = prepared.length > 0 && sentences.length > 0
  const matches: SimilarityMatch[] = []
  const sourceAgg = new Map<string, SimilaritySource>()
  let matchedChars = 0
  let totalChars = 0

  if (simAvailable) {
    sentences.forEach((s) => {
      totalChars += s.text.length
      const sh = shingles(s.text)
      if (sh.size < 8) return
      const hits = new Map<number, number>()
      sh.forEach((g) => {
        const docs = gramIndex.get(g)
        if (!docs) return
        for (const idx of docs) hits.set(idx, (hits.get(idx) || 0) + 1)
      })
      let best = 0
      let bestIdx = -1
      hits.forEach((h, idx) => {
        const c = h / sh.size
        if (c > best) {
          best = c
          bestIdx = idx
        }
      })
      if (best < 0.32 || bestIdx < 0) return
      matchedChars += s.text.length
      const doc = prepared[bestIdx]
      let sourceText = ''
      let sourceScore = 0
      doc.sentences.forEach((ss) => {
        const c = containment(sh, ss.sh)
        if (c > sourceScore) {
          sourceScore = c
          sourceText = ss.text
        }
      })
      const percent = Math.round(best * 100)
      matches.push({
        section: s.section,
        text: s.text,
        source: doc.name,
        kind: doc.kind,
        percent,
        sourceText: sourceScore >= 0.3 ? sourceText : '',
      })
      const agg =
        sourceAgg.get(doc.name) ||
        ({
          name: doc.name,
          kind: doc.kind,
          matches: 0,
          chars: 0,
          percent: 0,
          topPercent: 0,
          excerpt: '',
        } as SimilaritySource)
      agg.matches += 1
      agg.chars += s.text.length
      agg.topPercent = Math.max(agg.topPercent, percent)
      if (sourceScore >= 0.3 && countWords(sourceText) > countWords(agg.excerpt)) agg.excerpt = sourceText
      sourceAgg.set(doc.name, agg)
    })
  }

  // 文档级排序：winnowing 指纹重合度（用于「最相似的库内文献」）
  const manuscriptPlain = sentences.map((s) => s.text).join('\n')
  const manuscriptFp = winnowFingerprint(manuscriptPlain)
  const similarDocs: SimilarDoc[] = simAvailable
    ? prepared
        .map((doc) => ({
          name: doc.name,
          kind: doc.kind,
          meta: doc.meta,
          percent: pct1(fingerprintOverlap(manuscriptFp, doc.fp) * 100),
        }))
        .filter((d) => d.percent > 0)
        .sort((a, b) => b.percent - a.percent)
        .slice(0, 8)
    : []

  const simPercent = simAvailable && totalChars ? pct1((matchedChars / totalChars) * 100) : null
  const sources = Array.from(sourceAgg.values())
    .map((s) => ({ ...s, percent: totalChars ? pct1((s.chars / totalChars) * 100) : 0 }))
    .sort((a, b) => b.chars - a.chars)
  matches.sort((a, b) => b.percent - a.percent)

  // 全文内部重复句
  const seen = new Map<string, { count: number; text: string; section: string }>()
  sentences.forEach((s) => {
    const key = normalizeSentence(s.text)
    if (key.length < 12) return
    const row = seen.get(key)
    if (row) row.count += 1
    else seen.set(key, { count: 1, text: s.text, section: s.section })
  })
  const selfRepeats: SelfRepeat[] = Array.from(seen.values())
    .filter((r) => r.count > 1)
    .map((r) => ({ text: r.text, count: r.count, section: r.section }))
  const repeatExtra = selfRepeats.reduce((acc, r) => acc + r.count - 1, 0)

  // ---------- 引用与学术诚信 ----------
  const issues: CitationIssue[] = []
  const duplicates: string[] = []
  const keyCount = new Map<string, number>()
  entries.forEach((e) => keyCount.set(e.key, (keyCount.get(e.key) || 0) + 1))
  keyCount.forEach((n, k) => {
    if (n > 1) duplicates.push(k)
  })

  const titleSeen = new Map<string, number>()
  entries.forEach((e) => {
    const t = normalizeSentence(e.title).slice(0, 60)
    if (t.length < 12) return
    titleSeen.set(t, (titleSeen.get(t) || 0) + 1)
  })
  const duplicateTitles = entries
    .filter((e) => {
      const t = normalizeSentence(e.title).slice(0, 60)
      return t.length >= 12 && (titleSeen.get(t) || 0) > 1
    })
    .map((e) => e.key)

  const noDoi = entries.filter((e) => !normalizeDoi(e.doi) && !e.url)
  const invalidDoi = entries.filter((e) => normalizeDoi(e.doi) && !DOI_RE.test(normalizeDoi(e.doi)))
  const badMeta = entries
    .filter((e) => e.source === 'bib')
    .map((e) => {
      const lack: string[] = []
      if (!e.author) lack.push('作者')
      if (!e.year) lack.push('年份')
      if (!e.title) lack.push('标题')
      return lack.length ? { key: e.key, lack } : null
    })
    .filter((x): x is { key: string; lack: string[] } => !!x)
  const badYear = entries.filter((e) => e.year && !/^(19|20)\d{2}$/.test(e.year))
  const yearEntries = entries.filter((e) => /^(19|20)\d{2}$/.test(e.year))
  const recentCut = now.getFullYear() - 5
  const recentShare = yearEntries.length
    ? yearEntries.filter((e) => Number(e.year) >= recentCut).length / yearEntries.length
    : 0
  const hasBibEnv = /\\bibliography\{|\\addbibresource\{|\\begin\{thebibliography\}/.test(tex)
  const isLatex = looksLikeTex(tex)
  const numericCites = isLatex
    ? 0
    : (() => {
        const bodyText = sections
          .filter((s) => s.name !== '参考文献' && s.name !== '关键词')
          .map((s) => s.text)
          .join('\n')
        const ms = bodyText.match(/\[\d{1,3}(?:\s*[,–—\-]\s*\d{1,3})*\]/g)
        return ms ? ms.length : 0
      })()
  const effectiveCites = uniqueCites || (numericCites ? Math.min(60, numericCites) : 0)

  if (!entries.length && !hasBibEnv) {
    issues.push({
      level: cited.length ? 'risk' : 'warn',
      code: 'no-bib',
      title: '没有可核验的参考文献表',
      detail: cited.length
        ? '正文有引用命令，但没找到 .bib 文件或 thebibliography 环境，引用无法对应到条目。'
        : '正文没有引用，也没有参考文献表；相关工作和对比基线会显得缺失。',
    })
  }
  if (missing.length) {
    issues.push({
      level: 'risk',
      code: 'dangling',
      title: `悬空引用 ${missing.length} 个`,
      detail: '这些引用键在参考文献表里找不到对应条目，属于引用完整性问题。',
      items: missing,
    })
  } else if (uniqueCites) {
    issues.push({ level: 'ok', code: 'dangling-ok', title: '引用键与条目一一对应', detail: '每个 \\cite 都能在参考文献表中找到。' })
  }
  if (duplicates.length) {
    issues.push({ level: 'warn', code: 'dup-key', title: `重复的文献键 ${duplicates.length} 个`, detail: '同一键出现多条记录，编译时只会保留一条，容易引错文献。', items: duplicates })
  }
  if (duplicateTitles.length) {
    issues.push({ level: 'warn', code: 'dup-title', title: `疑似重复条目 ${duplicateTitles.length} 条`, detail: '多条文献的标题高度重复，检查是否重复收录。', items: uniq(duplicateTitles).slice(0, 6) })
  }
  if (invalidDoi.length) {
    issues.push({
      level: 'warn',
      code: 'bad-doi',
      title: `${invalidDoi.length} 条 DOI 格式不正确`,
      detail: 'DOI 应以 10.xxxx/ 开头；格式错误无法用于在线核验。',
      items: invalidDoi.slice(0, 6).map((e) => `${e.key}：${e.doi}`),
    })
  }
  if (badMeta.length) {
    issues.push({
      level: 'warn',
      code: 'no-meta',
      title: `${badMeta.length} 条文献字段不完整`,
      detail: '缺作者/年份/标题会降低参考文献可信度，也会让引用无法被检索到。',
      items: badMeta.slice(0, 8).map((b) => `${b.key}：缺 ${b.lack.join('、')}`),
    })
  }
  if (badYear.length) {
    issues.push({ level: 'warn', code: 'bad-year', title: `年份格式异常 ${badYear.length} 条`, detail: '出版年份应为四位数字。', items: badYear.slice(0, 6).map((e) => `${e.key}：${e.year}`) })
  }
  if (noDoi.length) {
    issues.push({
      level: 'info',
      code: 'no-doi',
      title: `${noDoi.length}/${entries.length} 条文献缺 DOI / URL`,
      detail: '本工具只校验格式，不联网验证真伪；建议逐条补 DOI 并到官方来源核对。',
      items: noDoi.slice(0, 6).map((e) => e.title || e.key),
    })
  }
  if (unused.length) {
    issues.push({ level: 'info', code: 'unused', title: `${unused.length} 条文献未被正文引用`, detail: '列在参考文献表里但正文从未引用；补引用或从表中移除。', items: unused.slice(0, 8) })
  }
  if (numericCites) {
    issues.push({
      level: 'info',
      code: 'numeric-cites',
      title: `检测到 ${numericCites} 处编号引用 [n]`,
      detail: 'PDF / 纯文本中的 [n] 无法与 BibTeX 条目逐条对应；导入 .bib 后可继续做悬空引用与未引用核验。',
    })
  }
  if (citedInfo.nociteAll) {
    issues.push({ level: 'info', code: 'nocite-all', title: '使用了 \\nocite{*}', detail: '所有条目都会进入参考文献表，未被点名引用的问题无法单独检查。' })
  }
  if (uniqueCites > 0 && uniqueCites < 5) {
    issues.push({ level: 'info', code: 'low-cites', title: `引用覆盖偏少（${uniqueCites} 个键）`, detail: '相关工作与对比基线可能覆盖不足；长文一般需要更多近五年文献。' })
  }
  if (yearEntries.length >= 5 && recentShare < 0.3) {
    issues.push({
      level: 'info',
      code: 'recency',
      title: `近五年文献占比 ${Math.round(recentShare * 100)}%`,
      detail: `${recentCut} 年以来的文献偏少，审稿人可能会质疑工作是否覆盖最新进展。`,
    })
  }
  if (simAvailable && simPercent !== null && simPercent >= threshold) {
    const top = sources[0]
    issues.push({
      level: simPercent >= 30 ? 'risk' : 'warn',
      code: 'similar',
      title: `与本地比对库重合 ${simPercent}%`,
      detail: top
        ? `最高来源「${top.name}」，单句最高 ${top.topPercent}%。请逐条核对是否已引用或需要改写。`
        : `超过阈值 ${threshold}%，请核对高亮句子。`,
    })
  }

  let library: LibraryCoverage | undefined
  if (input.libraryRefs?.length && entries.length) {
    const normTitle = (t: string) => normalizeSentence(t).replace(/[\d\s]/g, '').slice(0, 80)
    const matchedTitles: string[] = []
    const missingTitles: string[] = []
    entries.forEach((e) => {
      const rt = normTitle(e.title)
      const doi = normalizeDoi(e.doi)
      const hit = input.libraryRefs!.find((l) => {
        if (doi && l.doi && normalizeDoi(l.doi) === doi) return true
        const lt = normTitle(l.title)
        return rt.length >= 8 && lt.length >= 8 && (lt === rt || lt.includes(rt) || rt.includes(lt))
      })
      if (hit) matchedTitles.push(hit.title)
      else missingTitles.push(e.title || e.key)
    })
    library = {
      total: entries.length,
      matched: matchedTitles.length,
      matchedTitles: uniq(matchedTitles).slice(0, 10),
      missingTitles: missingTitles.slice(0, 10),
    }
    issues.push({
      level: 'info',
      code: 'library',
      title: `工作台文献库收录 ${library.matched}/${library.total} 条参考文献`,
      detail: library.matched
        ? '按标题/DOI 与文献库（含摘要与笔记）自动匹配；未收录的条目可到文献模块补录，方便检索与引用追踪。'
        : '参考文献均未在文献库中找到；可到文献模块补录，方便后续引用追踪与相关工作核对。',
      items: library.matched ? library.matchedTitles : library.missingTitles,
    })
  }

  const riskFlags: string[] = []
  if (missing.length) riskFlags.push(`悬空引用 ${missing.length} 个`)
  if (simAvailable && simPercent !== null && simPercent >= 30) riskFlags.push(`重合率 ${simPercent}%`)
  const warnFlags: string[] = []
  if (duplicates.length) warnFlags.push('重复文献键')
  if (invalidDoi.length) warnFlags.push('DOI 格式错误')
  if (badMeta.length) warnFlags.push('条目字段不全')
  if (simAvailable && simPercent !== null && simPercent >= threshold && simPercent < 30) warnFlags.push('存在较高的本地重合')
  if (noDoi.length >= Math.max(2, Math.ceil(entries.length / 2))) warnFlags.push('多数文献缺 DOI/URL')
  const integrity: AuditLevel = riskFlags.length ? 'risk' : warnFlags.length ? 'warn' : 'ok'
  const integrityNote = riskFlags.length
    ? riskFlags.join('；')
    : warnFlags.length
      ? warnFlags.join('；')
      : '未发现引用完整性问题'

  // ---------- 结构与审稿 ----------
  const requiredPresent = REQUIRED_SECTIONS.filter((r) => sections.some((s) => r.re.test(s.name)))
  const missingSections = REQUIRED_SECTIONS.filter((r) => requiredPresent.indexOf(r) < 0).map((r) => r.label)
  const sectionOrder = REQUIRED_SECTIONS.map((r) => sections.findIndex((s) => r.re.test(s.name))).filter((i) => i >= 0)
  const orderBroken = sectionOrder.some((v, i) => i > 0 && v < sectionOrder[i - 1])
  const abstract = sections.find((s) => s.name === '摘要')
  const absLen = abstract ? countWords(abstract.text) : 0
  const hasKeywords = sections.some((s) => s.name === '关键词')
  const hasTitle = isLatex
    ? /\\title\s*\{/.test(tex)
    : normalizePlain(tex)
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 4)
        .some((line) => line.length >= 8 && line.length <= 240 && !PLAIN_HEADINGS.some((h) => h.re.test(line)))
  const figureEnvs = (tex.match(/\\begin\{figure\*?\}/g) || []).length
  const imageCount = (tex.match(/\\includegraphics/g) || []).length
  const figures = Math.max(figureEnvs, imageCount)
  const tables = (tex.match(/\\begin\{table\*?\}/g) || []).length
  const equations = (tex.match(/\\begin\{(equation|align|eqnarray|gather|multline)\*?\}/g) || []).length
  const allSentences = sentencesOf(sections)
  const longest = allSentences.reduce((acc, s) => (s.text.length > acc.text.length ? s : acc), { section: '', text: '' })
  const overclaims = allSentences.filter(
    (s) => /显著|证明|首次|最优|state[- ]of[- ]the[- ]art|大幅|明显|突破|毫无疑问|completely|significantly|outperform/i.test(s.text) && !/\d/.test(s.text),
  )
  const fillers = allSentences.filter((s) => /众所周知|显而易见|不言而喻|毫无疑问|显然/i.test(s.text) || /\b(obviously|clearly|it is well known)\b/i.test(s.text))
  const reproducibilitySignals = [
    { re: /随机种子|seed/i, label: '随机种子' },
    { re: /重复\s*(\d+|[一二三四五六七八九十]+)\s*次|独立运行\s*(\d+|[一二三四五六七八九十]+)\s*次|重复实验|repeats?/i, label: '重复次数' },
    { re: /实验环境|环境配置|硬件|GPU|版本|超参数|hyperparameter/i, label: '实验环境' },
    { re: /复现|reproduce|replication/i, label: '复现说明' },
  ].filter((s) => s.re.test(tex))
  const hasAvailability = /数据(集)?(与|和|及)?代码|代码(与|和|及)?数据|data availability|code availability|开源|公开数据|可用性声明/i.test(tex)
  const citationDensity = words > 0 ? Math.round((citeOccurrences / words) * 1000) : 0

  const comments: ReviewComment[] = []
  if (missingSections.length) {
    comments.push({ area: '结构', level: 'major', text: `缺少关键部分：${missingSections.join('、')}。`, suggestion: '按「引言—方法—结果—结论」补齐后再送审。' })
  } else {
    comments.push({ area: '结构', level: 'positive', text: '引言、方法、结果、结论四段式齐全。' })
  }
  if (orderBroken) {
    comments.push({ area: '结构', level: 'minor', text: '章节顺序与常见阅读顺序不一致。', suggestion: '按 引言 → 方法 → 结果 → 结论 排列，便于审稿人定位。' })
  }
  if (!hasTitle) comments.push({ area: '写作规范', level: 'minor', text: '缺少 \\title。', suggestion: '补标题，并在摘要里写清问题、方法、结果与结论。' })
  if (!abstract) {
    comments.push({ area: '写作规范', level: 'minor', text: '没有独立摘要。', suggestion: '补 150–300 字摘要：一句问题、一句方法、一到两句带数字的结果。' })
  } else if (absLen < 80 || absLen > 400) {
    comments.push({ area: '写作规范', level: 'minor', text: `摘要约 ${absLen} 字，偏离常见长度。`, suggestion: '压缩到 150–300 字，先给结果再给意义。' })
  } else {
    comments.push({ area: '写作规范', level: 'positive', text: `摘要长度合适（约 ${absLen} 字）。` })
  }
  if (!hasKeywords) comments.push({ area: '写作规范', level: 'minor', text: '没有关键词。', suggestion: '补 3–5 个关键词，覆盖方法与问题域。' })
  if (!figures && !tables) {
    comments.push({ area: '证据', level: 'minor', text: '全文没有图或表。', suggestion: '至少补一张主结果表或对比图，并写清数据来源与统计口径。' })
  } else {
    comments.push({ area: '证据', level: 'positive', text: `含 ${figures} 图、${tables} 表${equations ? `、${equations} 个公式环境` : ''}。` })
  }
  if (overclaims.length) {
    comments.push({
      area: '论证',
      level: overclaims.length >= 3 ? 'major' : 'minor',
      text: `有 ${overclaims.length} 处强断言没有绑定数字或引用，例如「${overclaims[0].text.slice(0, 40)}」。`,
      suggestion: '把「显著 / 首次 / 最优」落到具体指标、对比基线与统计检验上。',
    })
  }
  if (longest.text.length > 120) {
    comments.push({
      area: '写作规范',
      level: 'minor',
      text: `存在 ${longest.text.length} 字的长句（位于「${longest.section}」）。`,
      suggestion: `拆成两句；原句：「${longest.text.slice(0, 60)}…」`,
    })
  }
  if (fillers.length) {
    comments.push({ area: '写作规范', level: 'minor', text: `有 ${fillers.length} 处空泛强调（如「${fillers[0].text.slice(0, 28)}…」）。`, suggestion: '删掉「众所周知 / 显然」这类铺垫，直接给事实或数据。' })
  }
  if (!reproducibilitySignals.length) {
    comments.push({
      area: '可复现性',
      level: 'major',
      text: '未发现随机种子、重复次数、实验环境或复现说明。',
      suggestion: '新增实验设置小节：模型/软件版本、重复次数、随机种子、失败判定标准。',
    })
  } else {
    comments.push({ area: '可复现性', level: 'positive', text: `可复现信号：${reproducibilitySignals.map((s) => s.label).join('、')}。` })
  }
  if (!hasAvailability) {
    comments.push({ area: '可复现性', level: 'minor', text: '没有数据/代码可用性声明。', suggestion: '补一句数据与代码的获取方式（可附匿名仓库或补充材料说明）。' })
  }
  if (missing.length) {
    comments.push({ area: '引用与诚信', level: 'major', text: `有 ${missing.length} 个引用键没有对应条目。`, suggestion: `补齐 BibTeX 或删除对应 \\cite：${missing.slice(0, 3).join('、')}。` })
  } else if (!effectiveCites) {
    comments.push({ area: '引用与诚信', level: 'major', text: '正文没有引用任何文献。', suggestion: '在引言与相关工作补近三年代表性工作，并说明与本文差异。' })
  } else if (effectiveCites < 5) {
    comments.push({ area: '引用与诚信', level: 'minor', text: `只检测到 ${effectiveCites} 处引用，相关工作覆盖偏薄。`, suggestion: '补 3–5 篇近五年同方向论文，并逐篇说明差异。' })
  }
  if (badMeta.length || invalidDoi.length || duplicates.length) {
    comments.push({
      area: '引用与诚信',
      level: 'minor',
      text: `参考文献有 ${badMeta.length + invalidDoi.length + duplicates.length} 处可修复的字段问题。`,
      suggestion: '按「引用与学术诚信」卡片里的条目逐条补齐与修正。',
    })
  }

  const strengths: string[] = []
  if (!missingSections.length) strengths.push('四段式结构完整')
  if (abstract && absLen >= 80 && absLen <= 400) strengths.push('摘要长度合适')
  if (hasKeywords) strengths.push('含关键词')
  if (figures && tables) strengths.push('图表证据齐全')
  if (equations) strengths.push('含形式化定义')
  if (uniqueCites && !missing.length) strengths.push('引用键与条目对应')
  if (reproducibilitySignals.length >= 2) strengths.push('可复现信息较完整')
  if (entries.length && noDoi.length === 0) strengths.push('文献均带 DOI/URL')
  if (yearEntries.length >= 5 && recentShare >= 0.4) strengths.push('近五年文献占比高')
  if (simAvailable && simPercent !== null && simPercent < threshold) strengths.push('本地查重低于阈值')

  // ---------- 维度评分（每项扣分在 detail 中列出） ----------
  const originality =
    simAvailable && simPercent !== null
      ? clamp(Math.round(100 - simPercent * 1.2 - repeatExtra * 2), 20, 100)
      : null

  const danglingPenalty = Math.min(45, missing.length * 18)
  const unusedPenalty = Math.min(12, unused.length * 4)
  const dupPenalty = Math.min(12, duplicates.length * 6)
  const noDoiPenalty = Math.min(10, noDoi.length * 2)
  const badMetaPenalty = Math.min(16, badMeta.length * 4)
  const badDoiPenalty = Math.min(12, invalidDoi.length * 4)
  const lowCitePenalty = effectiveCites === 0 ? 30 : effectiveCites < 5 ? 8 : 0
  const recencyPenalty = yearEntries.length >= 5 && recentShare < 0.3 ? 6 : 0
  const citationScore = clamp(
    100 - danglingPenalty - unusedPenalty - dupPenalty - noDoiPenalty - badMetaPenalty - badDoiPenalty - lowCitePenalty - recencyPenalty,
    15,
    100,
  )
  const citationDetail = [
    '100 起评',
    missing.length ? `悬空引用 ${missing.length} × 18（封顶 45）−${danglingPenalty}` : '',
    unused.length ? `未引用条目 ${unused.length} × 4（封顶 12）−${unusedPenalty}` : '',
    duplicates.length ? `重复键 ${duplicates.length} × 6（封顶 12）−${dupPenalty}` : '',
    badMeta.length ? `字段不全 ${badMeta.length} × 4（封顶 16）−${badMetaPenalty}` : '',
    invalidDoi.length ? `DOI 格式错 ${invalidDoi.length} × 4（封顶 12）−${badDoiPenalty}` : '',
    noDoi.length ? `缺 DOI/URL ${noDoi.length} × 2（封顶 10）−${noDoiPenalty}` : '',
    lowCitePenalty ? `引用覆盖不足 −${lowCitePenalty}` : '',
    recencyPenalty ? `近五年占比 ${Math.round(recentShare * 100)}% −${recencyPenalty}` : '',
    missing.length || unused.length || duplicates.length || badMeta.length || invalidDoi.length || noDoi.length || lowCitePenalty || recencyPenalty
      ? ''
      : '未发现扣分项',
  ]
    .filter(Boolean)
    .join('；')

  const covBonus = Math.round((requiredPresent.length / REQUIRED_SECTIONS.length) * 22)
  const citeBonus = Math.round(Math.min(effectiveCites, 8) * 1.5)
  const overclaimPenalty = Math.min(12, overclaims.length * 3)
  const rigorScore = clamp(
    50 + covBonus + (figures ? 6 : 0) + (tables ? 6 : 0) + (equations ? 4 : 0) + citeBonus + (reproducibilitySignals.length ? 8 : 0) - overclaimPenalty,
    20,
    100,
  )
  const rigorDetail = [
    '50 起评',
    `结构覆盖 ${requiredPresent.length}/4 +${covBonus}`,
    figures ? '有图 +6' : '',
    tables ? '有表 +6' : '',
    equations ? '有公式 +4' : '',
    effectiveCites ? `引用 ${Math.min(effectiveCites, 8)} × 1.5 +${citeBonus}` : '',
    reproducibilitySignals.length ? '可复现信号 +8' : '',
    overclaims.length ? `强断言缺证据 ${overclaims.length} × 3 −${overclaimPenalty}` : '',
  ]
    .filter(Boolean)
    .join('；')

  const writingScore = clamp(
    Math.round(
      55 +
        (abstract ? 8 : 0) +
        (absLen >= 80 && absLen <= 400 ? 7 : 0) +
        (hasKeywords ? 5 : 0) +
        (hasTitle ? 3 : 0) +
        Math.min(10, Math.round((words / 800) * 10)) +
        (longest.text.length > 120 ? -6 : 4) +
        Math.min(4, fillers.length * 2) * -1,
    ),
    25,
    100,
  )
  const writingDetail = [
    '55 起评',
    abstract ? '有摘要 +8' : '',
    absLen >= 80 && absLen <= 400 ? '摘要长度合适 +7' : '',
    hasKeywords ? '有关键词 +5' : '',
    hasTitle ? '有标题 +3' : '',
    `篇幅 ${words} 字 +${Math.min(10, Math.round((words / 800) * 10))}`,
    longest.text.length > 120 ? '存在超长句 −6' : '句子长度正常 +4',
    fillers.length ? `空泛强调 ${fillers.length} 处 −${Math.min(4, fillers.length * 2)}` : '',
  ]
    .filter(Boolean)
    .join('；')

  const reproducibilityScore = clamp(
    Math.round((reproducibilitySignals.length / 4) * 70 + (hasAvailability ? 30 : 0)),
    20,
    100,
  )
  const reproducibilityDetail = `命中 ${reproducibilitySignals.length}/4 项信号（${reproducibilitySignals.map((s) => s.label).join('、') || '无'}）；${
    hasAvailability ? '有数据/代码可用性声明' : '缺可用性声明'
  }`

  const dims: AuditDimension[] = [
    {
      key: 'originality',
      label: '原创性',
      score: originality,
      note: originality === null ? '未运行本地查重' : `本地重合 ${simPercent}%`,
      detail:
        originality === null
          ? prepared.length
            ? '正文没有可参与比对的完整句子，原创性不参与评分。'
            : '未添加可比对的文献，原创性不参与评分。先在「比对库」导入历史稿/已发表论文，再重新审查。'
          : `100 − 重合 ${simPercent} × 1.2 − 内部重复 ${repeatExtra} × 2 = ${originality}（逐句 6 字/4 词 shingle 比对；文档级另用 winnowing 指纹排序）`,
    },
    {
      key: 'citation',
      label: '引用规范',
      score: citationScore,
      note: `${uniqueCites} 个引用键 · ${entries.length} 条文献`,
      detail: citationDetail,
    },
    {
      key: 'rigor',
      label: '论证质量',
      score: rigorScore,
      note: `结构 ${requiredPresent.length}/4 · 图 ${figures} · 表 ${tables}`,
      detail: rigorDetail,
    },
    {
      key: 'writing',
      label: '写作规范',
      score: writingScore,
      note: `${words} 字 · 摘要 ${absLen} 字`,
      detail: writingDetail,
    },
    {
      key: 'reproducibility',
      label: '可复现性',
      score: reproducibilityScore,
      note: `${reproducibilitySignals.length}/4 信号`,
      detail: reproducibilityDetail,
    },
  ]

  const weightMap: Record<string, number> = { originality: 0.25, citation: 0.25, rigor: 0.2, writing: 0.15, reproducibility: 0.15 }
  const activeDims = dims.filter((d): d is AuditDimension & { score: number } => d.score !== null)
  const activeWeight = activeDims.reduce((acc, d) => acc + weightMap[d.key], 0)
  const overall = activeWeight
    ? Math.round(activeDims.reduce((acc, d) => acc + d.score * weightMap[d.key], 0) / activeWeight)
    : 0
  const weights = [
    '原创性 25% · 引用规范 25% · 论证质量 20% · 写作规范 15% · 可复现性 15%',
    originality === null ? '未运行本地查重：原创性不计入，其余维度按权重归一化' : '',
    '等级：A ≥ 85 · B ≥ 72 · C ≥ 60 · D < 60',
  ].filter(Boolean)

  // ---------- 建议 ----------
  const recommendations: string[] = []
  if (!prepared.length) recommendations.push('先到「比对库」导入 1–3 篇自己的历史稿或已发表论文，再重新审查，原创性维度才有依据')
  else if (!simAvailable) recommendations.push('正文没有可分析的完整句子，检查正文是否为空或只有公式/符号')
  if (missing.length) recommendations.push(`补齐悬空引用条目或删除对应 \\cite：${missing.slice(0, 4).join('、')}`)
  if (duplicates.length) recommendations.push(`合并重复文献键：${duplicates.slice(0, 3).join('、')}`)
  if (simAvailable && simPercent !== null && simPercent >= threshold && sources[0]) {
    const m = matches[0]
    recommendations.push(
      `改写与「${sources[0].name}」重合的 ${sources[0].matches} 句（最高 ${sources[0].topPercent}%${m ? `，如「${m.section}」中的一句` : ''}）；若为本人旧稿需明确标注`,
    )
  }
  if (invalidDoi.length) recommendations.push(`修正 DOI 格式：${invalidDoi.slice(0, 3).map((e) => e.key).join('、')}（应以 10.xxxx/ 开头）`)
  if (badMeta.length) recommendations.push(`补齐文献字段：${badMeta.slice(0, 3).map((b) => `${b.key}（${b.lack.join('、')}）`).join('、')}`)
  if (noDoi.length) recommendations.push(`${noDoi.length} 条文献缺 DOI/URL，逐条补充并到官方来源核验真伪（本工具不联网核验）`)
  if (unused.length) recommendations.push(`处理未被引用的条目：${unused.slice(0, 3).join('、')}`)
  if (missingSections.length) recommendations.push(`补写缺失章节：${missingSections.join('、')}`)
  if (!reproducibilitySignals.length) recommendations.push('新增实验设置小节：模型/软件版本、重复次数、随机种子、失败判定标准')
  if (!hasAvailability) recommendations.push('补数据与代码可用性声明，注明获取方式')
  if (overclaims.length) recommendations.push(`把强断言改为可核对表述：「${overclaims[0].text.slice(0, 30)}…」附上数字或引用`)
  if (!figures && !tables) recommendations.push('补一张主结果表或对比图，图注写清数据来源与统计口径')
  if (!hasKeywords) recommendations.push('补 3–5 个关键词')
  if (longest.text.length > 120) recommendations.push(`拆分「${longest.section}」中的超长句（${longest.text.length} 字）`)
  if (effectiveCites && effectiveCites < 5) recommendations.push('补 3–5 篇近三年文献，逐篇说明与本文的差异')
  if (!recommendations.length) recommendations.push('未发现硬伤：按审稿意见润色语言，并复核图表与正文数字一致')

  const KIND_LABEL: Record<CorpusKind, string> = { library: '比对库', workspace: '工作区', literature: '文献库', feed: '论文流' }
  const kindCounts = (Object.keys(KIND_LABEL) as CorpusKind[])
    .map((k) => `${KIND_LABEL[k]} ${prepared.filter((d) => d.kind === k).length} 篇`)
    .filter((s) => !s.endsWith(' 0 篇'))
    .join('、')
  const simNote = simAvailable
    ? `已比对 ${prepared.length} 篇文献（${kindCounts}），共 ${corpusChars} 字。`
    : prepared.length
      ? '正文没有可参与比对的完整句子（可能过短，或主要由公式与符号组成），请检查稿件内容。'
      : '尚未添加比对文献：查重与原创性维度跳过。工作区里的其他 .tex 会自动参与比对，也可以在「比对库」导入历史稿或 PDF。'

  const riskCount = issues.filter((i) => i.level === 'risk').length
  const warnCount = issues.filter((i) => i.level === 'warn').length
  const recommendation =
    (integrity === 'risk' ? '先解释或修正诚信风险，再谈接收；' : '') +
    (overall >= 85
      ? '建议：小修后可送外审/接收'
      : overall >= 72
        ? '建议：大修后重审'
        : '建议：当前版本不宜送审，先按意见补齐结构、引用与证据')
  const summary =
    `正文约 ${words} 字、${sections.length} 个小节；引用 ${uniqueCites} 个键（${citeOccurrences} 处${
      numericCites ? `，另检测到 ${numericCites} 处 [n] 编号引用` : ''
    }），参考文献 ${entries.length} 条；` +
    `${simAvailable ? `本地比对 ${simPercent}%` : '未运行本地查重'}；` +
    `检查出 ${riskCount} 项风险、${warnCount} 项提醒。以下结论均来自文本规则与原文核对，不替代同行评审。`

  return {
    file: input.file || '未命名稿件',
    source: input.source || '工作区文件',
    fingerprint: textFingerprint(tex),
    generatedAt: now.toLocaleString('zh-CN', { hour12: false }),
    threshold,
    words,
    stats: {
      sections: sections.map((s) => s.name).filter((n) => n !== '参考文献'),
      paragraphs,
      citationCount: citeOccurrences,
      uniqueCites,
      bibCount: entries.length,
      figures,
      tables,
      equations,
      doiCount: entries.filter((e) => normalizeDoi(e.doi)).length,
    },
    score: { overall, grade: gradeOf(overall), verdict: verdictOf(overall), integrity, integrityNote, dimensions: dims, weights },
    similarity: {
      available: simAvailable,
      percent: simPercent,
      threshold,
      corpusCount: prepared.length,
      corpusChars,
      sources: sources.slice(0, 8),
      matches: matches.slice(0, 12),
      similarDocs,
      selfRepeats: selfRepeats.slice(0, 8),
      algorithm: '逐句：中文 6 字 / 英文 4 词 shingle 包含度（阈值 32%）；文档级：winnowing 指纹（k=5, w=4）重合度',
      note: simNote,
    },
    citations: {
      issues,
      cited,
      missing,
      unused,
      entries,
      library,
      numericCites: numericCites || 0,
      nociteAll: citedInfo.nociteAll,
    },
    review: { summary, strengths, comments, recommendation },
    rubric: AUDIT_RUBRIC,
    recommendations: recommendations.slice(0, 10),
    scope: AUDIT_SCOPE,
  }
}

/** 导出 Markdown 审查报告（用于存档、发给导师或合作者）。 */
export function auditMarkdown(a: PaperAudit): string {
  const quote = (s: string) => s.replace(/\n+/g, ' ').replace(/\|/g, '\\|')
  const lines: string[] = []
  lines.push(`# 论文审查报告：${a.file}`)
  lines.push('')
  lines.push(`- 稿源：${a.source}`)
  lines.push(`- 生成时间：${a.generatedAt}`)
  lines.push(`- 正文规模：约 ${a.words} 字，${a.stats.sections.length} 个小节，引用 ${a.stats.uniqueCites} 个键 / ${a.stats.citationCount} 处`)
  lines.push(`- 参考文献：${a.stats.bibCount} 条，其中带 DOI ${a.stats.doiCount} 条`)
  lines.push(`- 本地查重：${a.similarity.available ? `${a.similarity.percent}%（比对 ${a.similarity.corpusCount} 篇，阈值 ${a.similarity.threshold}%）` : '未运行（未添加比对文献）'}`)
  lines.push(`- 查重算法：${a.similarity.algorithm}`)
  lines.push('')
  lines.push(`## 总评：${a.score.overall}/100（${a.score.grade} 级）`)
  lines.push('')
  lines.push(a.score.verdict)
  lines.push('')
  lines.push(`**${a.review.recommendation}**`)
  lines.push('')
  lines.push('| 维度 | 分数 | 摘要 |')
  lines.push('| --- | --- | --- |')
  a.score.dimensions.forEach((d) => {
    lines.push(`| ${d.label} | ${d.score === null ? '—' : d.score} | ${quote(d.note)} |`)
  })
  lines.push('')
  lines.push('评分口径：')
  a.score.dimensions.forEach((d) => lines.push(`- ${d.label}：${d.detail}`))
  a.score.weights.forEach((w) => lines.push(`- ${w}`))
  lines.push('')
  lines.push('评分依据（检查项与参考规范）：')
  a.rubric.forEach((r) => lines.push(`- ${r.label}：${r.criteria}（参考：${r.standard}）`))
  lines.push('')
  lines.push('## 本地查重')
  lines.push('')
  lines.push(a.similarity.note)
  if (a.similarity.available) {
    const KIND: Record<string, string> = { library: '比对库', workspace: '工作区', literature: '文献库', feed: '论文流' }
    lines.push('')
    lines.push('| 比对来源 | 类型 | 命中句 | 占全文 | 单句最高 |')
    lines.push('| --- | --- | --- | --- | --- |')
    a.similarity.sources.forEach((s) => {
      lines.push(`| ${quote(s.name)} | ${KIND[s.kind] || s.kind} | ${s.matches} | ${s.percent}% | ${s.topPercent}% |`)
    })
    if (a.similarity.similarDocs.length) {
      lines.push('')
      lines.push('最相似的库内文献（winnowing 指纹重合度，仅作定位线索）：')
      a.similarity.similarDocs.forEach((d) => {
        const meta = [d.meta?.authors, d.meta?.year, d.meta?.venue].filter(Boolean).join(' · ')
        lines.push(`- ${d.percent}% · ${KIND[d.kind] || d.kind} · ${d.name}${meta ? `（${meta}）` : ''}`)
      })
    }
    lines.push('')
    if (a.similarity.matches.length) {
      lines.push('### 重合片段（按相似度排序）')
      a.similarity.matches.forEach((m, i) => {
        lines.push('')
        lines.push(`**${i + 1}. ${m.section} · ${m.percent}% · ${m.source}**`)
        lines.push('')
        lines.push(`> 本文：${quote(m.text)}`)
        if (m.sourceText) lines.push(`>`)
        if (m.sourceText) lines.push(`> 比对：${quote(m.sourceText)}`)
      })
      lines.push('')
    } else {
      lines.push('未发现超过 32% 的单句重合。')
      lines.push('')
    }
    if (a.similarity.selfRepeats.length) {
      lines.push('### 全文内部重复')
      a.similarity.selfRepeats.forEach((r) => lines.push(`- ${r.count} 次（${r.section}）：${quote(r.text.slice(0, 80))}`))
      lines.push('')
    }
  }
  lines.push('## 引用与学术诚信')
  lines.push('')
  if (a.citations.library) {
    const lb = a.citations.library
    lines.push(`文献库收录：${lb.matched}/${lb.total} 条参考文献可按标题/DOI 匹配到工作台文献库。`)
    lines.push('')
  }
  a.citations.issues.forEach((it) => {
    lines.push(`- [${it.level === 'risk' ? '风险' : it.level === 'warn' ? '提醒' : it.level === 'ok' ? '通过' : '提示'}] ${it.title}：${it.detail}`)
    if (it.items?.length) lines.push(`  - ${it.items.map(quote).join('；')}`)
  })
  lines.push('')
  lines.push('## 审稿意见')
  lines.push('')
  lines.push(`**${a.review.recommendation}**`)
  lines.push('')
  a.review.comments.forEach((c) => {
    const level = c.level === 'major' ? '大修' : c.level === 'minor' ? '小修' : '优点'
    lines.push(`- **${level} · ${c.area}**：${c.text}${c.suggestion ? ` 建议：${c.suggestion}` : ''}`)
  })
  if (a.review.strengths.length) {
    lines.push('')
    lines.push(`优点：${a.review.strengths.join('、')}`)
  }
  lines.push('')
  lines.push('## 下一步')
  lines.push('')
  a.recommendations.forEach((r, i) => lines.push(`${i + 1}. ${r}`))
  lines.push('')
  lines.push('---')
  lines.push('')
  lines.push(a.scope)
  lines.push('')
  return lines.join('\n')
}
