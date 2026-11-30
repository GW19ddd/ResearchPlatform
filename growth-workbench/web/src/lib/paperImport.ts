/**
 * 稿件导入：把用户真实的论文文件转成纯文本。
 * 支持 .tex / .bib / .txt / .md / .pdf（pdf.js 抽文本）/ .docx（解压 document.xml）。
 * 全部在浏览器内完成，文件不会离开本机。
 */
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type ImportedKind = 'tex' | 'bib' | 'text' | 'pdf' | 'docx'
export type ImportedFile = { name: string; kind: ImportedKind; text: string }

const MAX_SIZE = 30 * 1024 * 1024

const extOf = (name: string) => {
  const m = /\.([a-z0-9]+)$/i.exec(name)
  return m ? m[1].toLowerCase() : ''
}

export const isSupportedImport = (name: string) =>
  ['tex', 'bib', 'txt', 'md', 'markdown', 'pdf', 'docx'].includes(extOf(name))

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

async function pdfToText(file: File): Promise<string> {
  const data = await file.arrayBuffer()
  const task = pdfjs.getDocument({ data, isEvalSupported: false })
  const doc = await task.promise
  try {
    const pages: string[] = []
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      let buf = ''
      content.items.forEach((item: any) => {
        if (typeof item?.str !== 'string') return
        buf += item.str
        buf += item.hasEOL ? '\n' : ' '
      })
      pages.push(buf.replace(/[ \t]+\n/g, '\n').trim())
    }
    return pages.filter(Boolean).join('\n\n')
  } finally {
    await doc.destroy().catch(() => {})
  }
}

function readZipEntry(buf: Uint8Array, wanted: string): { method: number; data: Uint8Array } | null {
  const u16 = (o: number) => buf[o] | (buf[o + 1] << 8)
  const u32 = (o: number) => (buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16) | (buf[o + 3] << 24)) >>> 0
  let eocd = -1
  const min = Math.max(0, buf.length - 65558)
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (u32(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('不是有效的 .docx 文件')
  const count = u16(eocd + 10)
  let off = u32(eocd + 16)
  const dec = new TextDecoder()
  let steps = 0
  while (off + 46 <= buf.length && steps < 10000) {
    steps += 1
    if (u32(off) !== 0x02014b50) break
    const method = u16(off + 10)
    const compSize = u32(off + 20)
    const nameLen = u16(off + 28)
    const extraLen = u16(off + 30)
    const commentLen = u16(off + 32)
    const localOff = u32(off + 42)
    const name = dec.decode(buf.subarray(off + 46, off + 46 + nameLen))
    if (name === wanted) {
      const lNameLen = u16(localOff + 26)
      const lExtraLen = u16(localOff + 28)
      const start = localOff + 30 + lNameLen + lExtraLen
      return { method, data: buf.subarray(start, start + compSize) }
    }
    off += 46 + nameLen + extraLen + commentLen
    if (steps >= count) break
  }
  return null
}

async function docxToText(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer())
  const entry = readZipEntry(buf, 'word/document.xml')
  if (!entry) throw new Error('无法读取 Word 正文（文件可能已损坏或受密码保护）')
  let xml: string
  if (entry.method === 0) {
    xml = new TextDecoder('utf-8').decode(entry.data)
  } else if (entry.method === 8) {
    const DS: any = (globalThis as any).DecompressionStream
    if (!DS) throw new Error('当前浏览器不支持解压 .docx，请改用 PDF 或直接粘贴正文')
    const stream = new Blob([entry.data as BlobPart]).stream().pipeThrough(new DS('deflate-raw'))
    xml = new TextDecoder('utf-8').decode(await new Response(stream).arrayBuffer())
  } else {
    throw new Error('不支持的 .docx 压缩方式，请另存为 PDF 或粘贴正文')
  }
  const text = xml
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
  return decodeEntities(text).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

export async function extractFile(file: File): Promise<ImportedFile> {
  if (file.size > MAX_SIZE) throw new Error(`「${file.name}」超过 30MB，请拆分或粘贴正文`)
  const ext = extOf(file.name)
  if (ext === 'pdf') {
    const text = await pdfToText(file)
    if (!text.trim()) throw new Error(`「${file.name}」没有可提取的文字（可能是扫描件），请粘贴正文`)
    return { name: file.name, kind: 'pdf', text }
  }
  if (ext === 'docx') {
    const text = await docxToText(file)
    if (!text.trim()) throw new Error(`「${file.name}」没有可提取的文字`)
    return { name: file.name, kind: 'docx', text }
  }
  if (ext === 'doc') throw new Error('旧版 .doc 无法直接解析，请另存为 .docx 或 PDF')
  const text = (await file.text()).replace(/^\uFEFF/, '')
  if (!text.trim()) throw new Error(`「${file.name}」是空文件`)
  if (text.includes('\uFFFD')) {
    throw new Error(`「${file.name}」不是 UTF-8 编码，请另存为 UTF-8、PDF，或直接粘贴正文`)
  }
  const kind: ImportedKind = ext === 'bib' ? 'bib' : ext === 'tex' ? 'tex' : 'text'
  return { name: file.name, kind, text }
}
