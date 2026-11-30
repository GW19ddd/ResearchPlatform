/**
 * 论文审查面板（论文工作室右栏）。
 *
 * 与「演示式打分」不同，这里只对真实输入做计算：
 * - 正文可来自当前编辑器、上传的 .tex/.pdf/.docx/.txt，或直接粘贴；
 * - 比对范围 = 用户导入的比对库 + 工作区其他文本稿，逐句给出相似度与来源原文；
 * - 引用检查逐条解析 \cite 与 BibTeX/thebibliography，指出具体键与缺失字段；
 * - 报告可导出 Markdown，全部在浏览器本地完成，不上传文件。
 */
import { useEffect, useRef, useState } from 'react'
import { Btn, Details, IconBtn, Input, Modal, Pill, Progress, Select, StatusTag } from './ui'
import { Icon } from './Icon'
import { get, put } from '../lib/api'
import { toast } from './toast'
import { usePersist } from '../lib/state'
import {
  auditPaper,
  auditMarkdown,
  countWords,
  textFingerprint,
  type AuditLevel,
  type BibEntry,
  type CorpusKind,
  type PaperAudit,
} from '../lib/paperAudit'
import { extractFile, isSupportedImport } from '../lib/paperImport'
import {
  addLibraryDoc,
  getDraft,
  listLibrary,
  removeLibraryDoc,
  setDraft,
  type StoredDoc,
} from '../lib/localDocs'

type WorkspaceFile = { name: string; size: number; ext: string }

type ManuscriptOrigin = 'editor' | 'workspace' | 'upload' | 'paste' | 'saved'
type Manuscript = { name: string; text: string; origin: ManuscriptOrigin }
type BibOrigin = 'auto' | 'import' | 'saved'
type BibState = { name: string; text: string; origin: BibOrigin }

const ORIGIN_LABEL: Record<ManuscriptOrigin, string> = {
  editor: '编辑器当前稿',
  workspace: '工作区文件',
  upload: '上传文件',
  paste: '粘贴文本',
  saved: '上次导入',
}

const BIB_LABEL: Record<BibOrigin, string> = {
  auto: '工作区自动读取',
  import: '导入',
  saved: '上次导入',
}

const AUDIT_TONE: Record<AuditLevel, 'ok' | 'info' | 'warn' | 'danger'> = {
  ok: 'ok',
  info: 'info',
  warn: 'warn',
  risk: 'danger',
}
const AUDIT_LABEL: Record<AuditLevel, string> = { ok: '通过', info: '提示', warn: '提醒', risk: '风险' }
const GRADE_TONE: Record<string, string> = { A: 'green', B: 'indigo', C: 'amber', D: 'red' }
const GRADE_TEXT: Record<string, string> = {
  A: 'text-[color:var(--wb-ok)]',
  B: 'text-[color:var(--wb-accent)]',
  C: 'text-[color:var(--wb-warn)]',
  D: 'text-[color:var(--wb-danger)]',
}
const COMMENT_TONE: Record<'major' | 'minor' | 'positive', string> = { major: 'red', minor: 'amber', positive: 'green' }
const COMMENT_LABEL: Record<'major' | 'minor' | 'positive', string> = { major: '大修', minor: '小修', positive: '优点' }

const KIND_LABEL: Record<CorpusKind, string> = { library: '比对库', workspace: '工作区', literature: '文献库', feed: '论文流' }
const KIND_TONE: Record<CorpusKind, string> = { library: 'indigo', workspace: 'blue', literature: 'green', feed: 'slate' }

/** 文献库/论文流的摘要会拼成可比对语料；只取有正文文本的行 */
type WorkbenchDoc = { name: string; text: string; meta?: { authors?: string; year?: string; venue?: string } }

function buildLiteratureDocs(rows: any[]): WorkbenchDoc[] {
  const out: WorkbenchDoc[] = []
  for (const r of rows) {
    if (!r || typeof r.title !== 'string' || !r.title.trim()) continue
    const text = [r.title, r.authors, [r.venue, r.year].filter(Boolean).join(' '), r.abstract, r.notes]
      .map((s) => (typeof s === 'string' ? s.trim() : ''))
      .filter(Boolean)
      .join('\n\n')
    if (text.length < 60) continue
    out.push({
      name: `文献库：${r.title.trim().slice(0, 80)}`,
      text,
      meta: {
        authors: typeof r.authors === 'string' ? r.authors : undefined,
        year: r.year ? String(r.year) : undefined,
        venue: typeof r.venue === 'string' ? r.venue : undefined,
      },
    })
  }
  return out
}

function buildFeedDocs(rows: any[], limit = 120): WorkbenchDoc[] {
  const out: WorkbenchDoc[] = []
  for (const p of rows.slice(0, limit)) {
    if (!p || typeof p.title !== 'string' || !p.title.trim()) continue
    const zh = typeof p.abstract_zh === 'string' ? p.abstract_zh.trim() : ''
    const en = typeof p.abstract === 'string' ? p.abstract.trim() : ''
    const text = [p.title, p.title_zh, zh || en].filter((s) => typeof s === 'string' && s.trim()).join('\n\n')
    if (text.length < 60) continue
    out.push({
      name: `论文流：${(p.title_zh || p.title).trim().slice(0, 80)}`,
      text,
      meta: {
        authors: typeof p.authors === 'string' ? p.authors : undefined,
        year: typeof p.published === 'string' && p.published ? p.published.slice(0, 4) : undefined,
        venue: '论文速递',
      },
    })
  }
  return out
}

const isTextWorkspaceFile = (name: string) => /\.(tex|txt|md|markdown)$/i.test(name)
/** 本面板存入工作区的审查报告，重新审查时不再作为比对材料，避免自比自 */
const isAuditReportFile = (name: string) => /^review-\d{8}-\d{4}\.md$/i.test(name)
const baseName = (name: string) => name.replace(/\.[^.]+$/, '')

async function loadWorkspaceBib(tex: string): Promise<BibState | null> {
  const names: string[] = []
  const re = /\\bibliography\s*\{([^}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(tex))) {
    m[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((n) => names.push(/\.bib$/i.test(n) ? n : `${n}.bib`))
  }
  if (!names.length) names.push('refs.bib')
  const used: string[] = []
  const contents: string[] = []
  for (const name of Array.from(new Set(names)).slice(0, 3)) {
    try {
      const r: any = await get(`/workspace/file?kind=tex&name=${encodeURIComponent(name)}`)
      const content = String(r?.content || '')
      if (content.trim()) {
        used.push(name)
        contents.push(content)
      }
    } catch {
      // 引用的 .bib 不存在时继续，引用检查会给出悬空提示
    }
  }
  if (!contents.length) return null
  return {
    name: used.length === 1 ? `${used[0]}（工作区自动读取）` : `${used.join(' + ')}（工作区）`,
    text: contents.join('\n\n'),
    origin: 'auto',
  }
}

export default function PaperAuditPanel({
  editorName,
  editorText,
  editorDirty,
  workspaceFiles,
  onResult,
  onSaved,
}: {
  editorName: string
  editorText: string
  editorDirty: boolean
  workspaceFiles: WorkspaceFile[]
  onResult: (a: PaperAudit | null) => void
  onSaved?: () => void
}) {
  const [man, setMan] = useState<Manuscript>({ name: editorName, text: editorText, origin: 'editor' })
  const [bib, setBib] = useState<BibState | null>(null)
  const [lib, setLib] = useState<StoredDoc[]>([])
  const [audit, setAudit] = useState<PaperAudit | null>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [libDirty, setLibDirty] = useState(false)
  const [threshold, setThreshold] = usePersist<string>('studio.paper.auditThreshold', '15')

  // 工作台语料：文献库与论文流的摘要/笔记也参与比对与引用收录核对
  const [litDocs, setLitDocs] = useState<WorkbenchDoc[]>([])
  const [litRefs, setLitRefs] = useState<{ title: string; doi?: string }[]>([])
  const [feedDocs, setFeedDocs] = useState<WorkbenchDoc[]>([])
  const [useLit, setUseLit] = usePersist<boolean>('studio.paper.auditUseLit', true)
  const [useFeed, setUseFeed] = usePersist<boolean>('studio.paper.auditUseFeed', true)

  const [importOpen, setImportOpen] = useState(false)
  const [importTarget, setImportTarget] = useState<'manuscript' | 'bib'>('manuscript')
  const [importBusy, setImportBusy] = useState(false)
  const [pasteName, setPasteName] = useState('')
  const [pasteText, setPasteText] = useState('')
  const fileRef = useRef<HTMLInputElement | null>(null)

  const [libOpen, setLibOpen] = useState(false)
  const [libBusy, setLibBusy] = useState(false)
  const [libPasteName, setLibPasteName] = useState('')
  const [libPasteText, setLibPasteText] = useState('')
  const libFileRef = useRef<HTMLInputElement | null>(null)

  // 恢复上次导入的稿件与 BibTeX；没有就自动读取工作区 refs.bib
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [docs, savedMan, savedBib] = await Promise.all([listLibrary(), getDraft('manuscript'), getDraft('bib')])
        if (!alive) return
        setLib(docs)
        if (savedMan?.text?.trim()) setMan({ name: savedMan.name || '上次导入的稿件', text: savedMan.text, origin: 'saved' })
        if (savedBib?.text?.trim()) setBib({ name: savedBib.name || 'BibTeX', text: savedBib.text, origin: 'saved' })
        else {
          const found = await loadWorkspaceBib(savedMan?.text || editorText)
          if (alive && found) setBib(found)
        }
      } catch {
        // 本地存储不可用时保持空状态，不影响本次审查
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 拉取工作台文献库与论文流，作为审查语料与引用收录核对来源
  useEffect(() => {
    let alive = true
    ;(async () => {
      const [lits, feed] = await Promise.allSettled([
        get<any[]>('/literature'),
        get<any[]>('/paperfeed/papers?view=inbox'),
      ])
      if (!alive) return
      if (lits.status === 'fulfilled' && Array.isArray(lits.value)) {
        setLitDocs(buildLiteratureDocs(lits.value))
        setLitRefs(
          lits.value
            .filter((r) => r && typeof r.title === 'string' && r.title.trim())
            .map((r) => ({ title: String(r.title), doi: typeof r.doi === 'string' && r.doi ? r.doi : undefined })),
        )
      }
      if (feed.status === 'fulfilled' && Array.isArray(feed.value)) {
        setFeedDocs(buildFeedDocs(feed.value))
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  // 稿源跟随编辑器时，编辑器内容变化即时同步
  useEffect(() => {
    setMan((prev) => {
      if (prev.origin !== 'editor' || !editorName) return prev
      if (prev.name === editorName && prev.text === editorText) return prev
      return { name: editorName, text: editorText, origin: 'editor' }
    })
  }, [editorName, editorText])

  const resetResult = () => {
    setAudit(null)
    setError(null)
    onResult(null)
    setLibDirty(false)
  }

  const setManuscript = (next: Manuscript) => {
    setMan(next)
    resetResult()
    if (next.origin === 'upload' || next.origin === 'paste' || next.origin === 'saved') {
      void setDraft('manuscript', { name: next.name, text: next.text }).catch(() => {})
    }
  }

  const setBibliography = (next: BibState | null) => {
    setBib(next)
    resetResult()
    if (next && (next.origin === 'import' || next.origin === 'saved')) {
      void setDraft('bib', { name: next.name, text: next.text }).catch(() => {})
    }
  }

  const useEditorManuscript = () => {
    if (!editorName || !editorText.trim()) {
      toast('左侧当前没有可用的文本稿件', 'error')
      return
    }
    setManuscript({ name: editorName, text: editorText, origin: 'editor' })
    toast(`已切换为编辑器稿件「${editorName}」`, 'ok')
  }

  const openImport = (target: 'manuscript' | 'bib') => {
    setImportTarget(target)
    setPasteName('')
    setPasteText('')
    setImportOpen(true)
  }

  const handleFiles = async (fileList: FileList | null, target: 'manuscript' | 'bib') => {
    const files = fileList ? Array.from(fileList).slice(0, 6) : []
    if (!files.length) return
    setImportBusy(true)
    try {
      const loaded = []
      for (const f of files) loaded.push(await extractFile(f))
      const bibs = loaded.filter((f) => f.kind === 'bib')
      const mains = loaded.filter((f) => f.kind !== 'bib')

      if (target === 'bib') {
        const source = bibs.length ? bibs : loaded
        const merged = source.map((f) => f.text.trim()).filter(Boolean).join('\n\n')
        if (!merged) throw new Error('没有可用的参考文献文本')
        const name = source.length === 1 ? source[0].name : `${source.length} 份 BibTeX 合并`
        setBibliography({ name, text: merged, origin: 'import' })
        toast(`参考文献已导入：${name}`, 'ok')
        setImportOpen(false)
        return
      }

      if (bibs.length) {
        const merged = bibs.map((f) => f.text.trim()).filter(Boolean).join('\n\n')
        setBib({ name: bibs.length === 1 ? bibs[0].name : `${bibs.length} 份 BibTeX 合并`, text: merged, origin: 'import' })
        void setDraft('bib', { name: bibs.length === 1 ? bibs[0].name : `${bibs.length} 份 BibTeX 合并`, text: merged }).catch(() => {})
      }
      if (!mains.length) {
        if (bibs.length) {
          setAudit(null)
          onResult(null)
          toast('已导入参考文献；再选择一次正文文件即可开始审查', 'ok')
          setImportOpen(false)
        } else {
          toast('没有识别到正文文件', 'error')
        }
        return
      }
      const main = mains[0]
      setManuscript({ name: main.name, text: main.text, origin: 'upload' })
      if (mains.length > 1) toast(`已使用「${main.name}」作为正文，其余 ${mains.length - 1} 份未导入`, 'info')
      else toast(`正文已导入：${main.name}`, 'ok')
      setImportOpen(false)
    } catch (e: any) {
      toast(e?.message || '文件解析失败', 'error')
    } finally {
      setImportBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const applyPaste = () => {
    const text = pasteText.trim()
    if (!text) {
      toast('先粘贴内容', 'error')
      return
    }
    const name = pasteName.trim() || (importTarget === 'bib' ? '粘贴的 BibTeX' : '粘贴的正文')
    if (importTarget === 'bib') {
      setBibliography({ name, text, origin: 'import' })
      toast('参考文献已替换为粘贴内容', 'ok')
    } else {
      setManuscript({ name, text, origin: 'paste' })
      toast('已使用粘贴的正文', 'ok')
    }
    setPasteName('')
    setPasteText('')
    setImportOpen(false)
  }

  const pickWorkspace = async (name: string) => {
    setImportBusy(true)
    try {
      const r: any = await get(`/workspace/file?kind=tex&name=${encodeURIComponent(name)}`)
      const text = String(r?.content || '')
      if (!text.trim()) throw new Error('文件内容为空')
      if (importTarget === 'bib') {
        setBibliography({ name: `${name}（工作区文件）`, text, origin: 'import' })
        toast(`参考文献已读取：${name}`, 'ok')
      } else {
        setManuscript({ name, text, origin: 'workspace' })
        toast(`已选用工作区稿件「${name}」`, 'ok')
      }
      setImportOpen(false)
    } catch (e: any) {
      toast(e?.message || '读取失败', 'error')
    } finally {
      setImportBusy(false)
    }
  }

  const run = async (thresholdOverride?: number) => {
    const text = man.text
    if (!text.trim()) {
      toast('请先导入或粘贴正文', 'error')
      return
    }
    setBusy(true)
    setError(null)
    try {
      let activeBib = bib
      if (!activeBib || activeBib.origin === 'auto') {
        const found = await loadWorkspaceBib(text)
        if (found) {
          activeBib = found
          setBib(found)
        } else if (activeBib?.origin === 'auto') {
          activeBib = null
          setBib(null)
        }
      }

      const others: { name: string; text: string }[] = []
      const siblings = workspaceFiles
        .filter((f) => isTextWorkspaceFile(f.name) && f.name !== man.name && !isAuditReportFile(f.name))
        .slice(0, 8)
      for (const f of siblings) {
        try {
          const r: any = await get(`/workspace/file?kind=tex&name=${encodeURIComponent(f.name)}`)
          const content = String(r?.content || '')
          if (content.trim() && content.trim() !== text.trim()) others.push({ name: f.name, text: content })
        } catch {
          // 单个文件读失败不影响整体审查
        }
      }

      const corpus = [
        ...lib.map((d) => ({ name: d.name, kind: 'library' as const, text: d.text })),
        ...others.map((o) => ({ name: o.name, kind: 'workspace' as const, text: o.text })),
        ...(useLit
          ? litDocs.map((d) => ({ name: d.name, kind: 'literature' as const, text: d.text, meta: d.meta }))
          : []),
        ...(useFeed
          ? feedDocs.map((d) => ({ name: d.name, kind: 'feed' as const, text: d.text, meta: d.meta }))
          : []),
      ]
      const th = thresholdOverride ?? (Number(threshold) || 15)
      const result = auditPaper({
        file: man.name || '未命名稿件',
        source: ORIGIN_LABEL[man.origin],
        tex: text,
        bib: activeBib?.text || '',
        corpus,
        libraryRefs: litRefs,
        threshold: th,
      })
      setAudit(result)
      onResult(result)
      setLibDirty(false)
      if (man.origin === 'upload' || man.origin === 'paste' || man.origin === 'saved') {
        void setDraft('manuscript', { name: man.name, text: man.text }).catch(() => {})
      }
    } catch (e: any) {
      setError(e?.message || '审查失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const changeThreshold = (v: string) => {
    setThreshold(v)
    if (audit && !busy) void run(Number(v))
  }

  const addCurrentToLibrary = async () => {
    try {
      const stamp = new Date().toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      const doc = await addLibraryDoc({ name: `${baseName(man.name || '未命名稿件')}（自查基线 ${stamp}）`, text: man.text })
      setLib((prev) => [...prev, doc])
      setLibDirty(true)
      toast('已加入比对库：下次审查用它做基线，可检出自我重复', 'ok')
    } catch (e: any) {
      toast(e?.message || '加入失败', 'error')
    }
  }

  const addLibraryFiles = async (fileList: FileList | null) => {
    const files = fileList ? Array.from(fileList).slice(0, 5) : []
    if (!files.length) return
    setLibBusy(true)
    let added = 0
    try {
      for (const f of files) {
        if (!isSupportedImport(f.name)) {
          toast(`暂不支持「${f.name}」`, 'error')
          continue
        }
        const r = await extractFile(f)
        if (r.kind === 'bib') {
          toast(`「${f.name}」是 BibTeX，不含正文，已跳过`, 'info')
          continue
        }
        const doc = await addLibraryDoc({ name: r.name, text: r.text })
        setLib((prev) => [...prev, doc])
        added += 1
      }
      if (added) {
        setLibDirty(true)
        toast(`已加入 ${added} 篇比对文献`, 'ok')
      }
    } catch (e: any) {
      toast(e?.message || '加入失败', 'error')
    } finally {
      setLibBusy(false)
      if (libFileRef.current) libFileRef.current.value = ''
    }
  }

  const addLibraryPaste = async () => {
    const text = libPasteText.trim()
    if (!text) {
      toast('先粘贴要比对的文本', 'error')
      return
    }
    setLibBusy(true)
    try {
      const doc = await addLibraryDoc({ name: libPasteName.trim() || '粘贴的比对材料', text })
      setLib((prev) => [...prev, doc])
      setLibPasteName('')
      setLibPasteText('')
      setLibDirty(true)
      toast('已加入比对库', 'ok')
    } catch (e: any) {
      toast(e?.message || '加入失败', 'error')
    } finally {
      setLibBusy(false)
    }
  }

  const removeDoc = async (doc: StoredDoc) => {
    if (!window.confirm(`从比对库移除「${doc.name}」？`)) return
    try {
      await removeLibraryDoc(doc.id)
      setLib((prev) => prev.filter((d) => d.id !== doc.id))
      setLibDirty(true)
      toast('已从比对库移除', 'ok')
    } catch {
      toast('移除失败', 'error')
    }
  }

  const exportReport = () => {
    if (!audit) return
    const blob = new Blob([auditMarkdown(audit)], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const ts = new Date()
    const stamp = `${ts.getFullYear()}${String(ts.getMonth() + 1).padStart(2, '0')}${String(ts.getDate()).padStart(2, '0')}-${String(ts.getHours()).padStart(2, '0')}${String(ts.getMinutes()).padStart(2, '0')}`
    a.href = url
    a.download = `${baseName(audit.file) || '论文'}-审查报告-${stamp}.md`
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1200)
    toast('审查报告已导出', 'ok')
  }

  const saveReport = async () => {
    if (!audit || saving) return
    setSaving(true)
    try {
      const ts = new Date()
      const stamp = `${ts.getFullYear()}${String(ts.getMonth() + 1).padStart(2, '0')}${String(ts.getDate()).padStart(2, '0')}-${String(ts.getHours()).padStart(2, '0')}${String(ts.getMinutes()).padStart(2, '0')}`
      const name = `review-${stamp}.md`
      await put('/workspace/file', { kind: 'tex', name, content: auditMarkdown(audit) }, { ok: false })
      toast(`审查报告已存入工作区：${name}`, 'ok')
      onSaved?.()
    } catch (e: any) {
      toast(e?.message || '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const toggleSource = (kind: 'literature' | 'feed') => {
    if (kind === 'literature') setUseLit(!useLit)
    else setUseFeed(!useFeed)
    if (audit) setLibDirty(true)
  }

  const stale = !!audit && audit.fingerprint !== textFingerprint(man.text)
  const workspaceCompareCount = workspaceFiles.filter(
    (f) => isTextWorkspaceFile(f.name) && f.name !== man.name && !isAuditReportFile(f.name),
  ).length
  const libChars = lib.reduce((acc, d) => acc + d.chars, 0)

  // 文献条目上的快速标记
  const duplicateKeys = new Set<string>()
  if (audit) {
    const seen = new Set<string>()
    audit.citations.entries.forEach((e) => {
      if (seen.has(e.key)) duplicateKeys.add(e.key)
      seen.add(e.key)
    })
  }
  const entryFlags = (e: BibEntry): { text: string; tone: 'red' | 'amber' | 'gray' }[] => {
    const flags: { text: string; tone: 'red' | 'amber' | 'gray' }[] = []
    if (duplicateKeys.has(e.key)) flags.push({ text: '重复键', tone: 'red' })
    if (e.source === 'bib' && !e.author) flags.push({ text: '缺作者', tone: 'amber' })
    if (!e.year) flags.push({ text: '缺年份', tone: 'amber' })
    if (!e.doi && !e.url) flags.push({ text: '缺 DOI/URL', tone: 'gray' })
    if (e.doi && !/^10\.\d{4,9}\/\S+$/.test(e.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, ''))) {
      flags.push({ text: 'DOI 格式', tone: 'amber' })
    }
    return flags
  }

  const importWorkspaceList = workspaceFiles.filter((f) =>
    importTarget === 'bib' ? /\.bib$/i.test(f.name) : isTextWorkspaceFile(f.name),
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 工具栏 */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[color:var(--wb-border)] bg-[color:var(--wb-surface-alt)] px-3 py-1.5">
        <Icon name="shield" size={13} className="text-[color:var(--wb-accent)]" />
        <span className="text-[11.5px] font-medium text-[color:var(--wb-text)]">论文审查</span>
        <span className="hidden text-[10px] text-[color:var(--wb-muted)] lg:inline">本地解析 · 文件不上传</span>
        <span className="flex-1" />
        <Btn size="xs" variant="subtle" onClick={() => openImport('manuscript')} title="上传或粘贴正文">
          <Icon name="paperclip" size={12} />
          导入稿件
        </Btn>
        <Btn size="xs" variant="subtle" onClick={() => setLibOpen(true)} title="管理用于查重的本地文献">
          <Icon name="library" size={12} />
          比对库{lib.length ? ` ${lib.length}` : ''}
        </Btn>
        <Select
          value={threshold}
          onChange={changeThreshold}
          options={[
            { value: '10', label: '阈值 10%' },
            { value: '15', label: '阈值 15%' },
            { value: '20', label: '阈值 20%' },
            { value: '25', label: '阈值 25%' },
          ]}
          className="w-[96px]"
        />
        {audit && (
          <>
            <Btn size="xs" variant="subtle" loading={saving} onClick={saveReport} title="把 Markdown 审查报告存到工作区（论文文件）">
              <Icon name="folder" size={12} />
              存入工作区
            </Btn>
            <Btn size="xs" variant="subtle" onClick={exportReport} title="导出 Markdown 审查报告">
              <Icon name="download" size={12} />
              导出
            </Btn>
          </>
        )}
        <Btn size="sm" variant="primary" loading={busy} onClick={() => run()}>
          <Icon name="scan" size={12} />
          {audit ? '重新审查' : '开始审查'}
        </Btn>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {/* 当前输入 */}
        <div className="rounded-xl border border-[color:var(--wb-border)] bg-[color:var(--wb-surface)] p-3">
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
            <Icon name="quill" size={12} className="shrink-0 text-[color:var(--wb-muted)]" />
            <span className="text-[color:var(--wb-muted)]">正文</span>
            <span className="min-w-0 max-w-[46%] truncate font-medium text-[color:var(--wb-text)]" title={man.name || '未选择'}>
              {man.name || '未选择'}
            </span>
            <Pill tone={man.origin === 'editor' ? 'blue' : 'gray'}>{ORIGIN_LABEL[man.origin]}</Pill>
            {man.text.trim() ? (
              <span className="text-[10px] text-[color:var(--wb-muted)]">{countWords(man.text)} 字</span>
            ) : null}
            {editorDirty && man.origin === 'editor' && <StatusTag tone="warn">含未保存修改</StatusTag>}
            {man.origin !== 'editor' && (
              <button type="button" onClick={useEditorManuscript} className="text-[10.5px] text-[color:var(--wb-accent)] underline-offset-2 hover:underline">
                改用编辑器当前稿
              </button>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">
            <Icon name="bookOpen" size={12} className="shrink-0 text-[color:var(--wb-muted)]" />
            <span className="text-[color:var(--wb-muted)]">参考文献</span>
            {bib ? (
              <>
                <span className="min-w-0 max-w-[46%] truncate font-medium text-[color:var(--wb-text)]" title={bib.name}>
                  {bib.name}
                </span>
                <Pill tone="gray">{BIB_LABEL[bib.origin]}</Pill>
              </>
            ) : (
              <span className="text-[color:var(--wb-warn)]">未检测到 .bib，可手动导入</span>
            )}
            <button type="button" onClick={() => openImport('bib')} className="text-[10.5px] text-[color:var(--wb-accent)] underline-offset-2 hover:underline">
              更换
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[color:var(--wb-muted)]">
            <span>
              比对范围：比对库 {lib.length} 篇（{libChars.toLocaleString()} 字符）
              {workspaceCompareCount ? ` + 工作区 ${workspaceCompareCount} 篇` : ''}
            </span>
            <button
              type="button"
              aria-pressed={useLit}
              disabled={!litDocs.length}
              onClick={() => toggleSource('literature')}
              title={litDocs.length ? '点击开关：文献库摘要/笔记是否参与比对' : '文献库暂无可比对文本'}
              className={`rounded-full border px-2 py-[1px] transition disabled:opacity-50 ${
                useLit && litDocs.length
                  ? 'border-[color:var(--wb-accent)]/40 bg-[color:var(--wb-accent-soft)] text-[color:var(--wb-accent)]'
                  : 'border-[color:var(--wb-border)] text-[color:var(--wb-muted)]'
              }`}
            >
              文献库 {litDocs.length}
            </button>
            <button
              type="button"
              aria-pressed={useFeed}
              disabled={!feedDocs.length}
              onClick={() => toggleSource('feed')}
              title={feedDocs.length ? '点击开关：论文流摘要是否参与比对' : '论文流暂无可比对文本'}
              className={`rounded-full border px-2 py-[1px] transition disabled:opacity-50 ${
                useFeed && feedDocs.length
                  ? 'border-[color:var(--wb-accent)]/40 bg-[color:var(--wb-accent-soft)] text-[color:var(--wb-accent)]'
                  : 'border-[color:var(--wb-border)] text-[color:var(--wb-muted)]'
              }`}
            >
              论文流 {feedDocs.length}
            </button>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-[color:var(--wb-muted)]">
            文献库与论文流以摘要、标题和笔记参与逐句比对，参考文献收录也按文献库标题/DOI 核对。查重不联网，不冒充公开数据库。
          </p>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-[color:var(--wb-danger)]/40 bg-[color:var(--wb-danger-soft)] px-3 py-2.5 text-[11.5px] leading-relaxed text-[color:var(--wb-danger)]">
            {error}
            <button type="button" onClick={() => run()} className="ml-2 underline underline-offset-2">
              重试
            </button>
          </div>
        )}

        {busy && !audit && (
          <p className="px-1 py-8 text-center text-[11.5px] text-[color:var(--wb-muted)]">正在解析正文、参考文献与比对材料…</p>
        )}

        {!audit && !busy && (
          <div className="mt-3 rounded-xl border border-dashed border-[color:var(--wb-border-strong)] bg-[color:var(--wb-bg-subtle)]/40 p-3.5">
            <p className="text-[12px] font-medium text-[color:var(--wb-text)]">三步得到一份可核对的结果</p>
            <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-[11px] leading-relaxed text-[color:var(--wb-text-soft)]">
              <li>
                正文：{man.text.trim() ? `已就绪（${man.name}）` : '导入 .tex / .pdf / .docx / .txt，或直接粘贴'}
              </li>
              <li>参考文献：{bib ? `已就绪（${bib.name}）` : '自动读取工作区 .bib，也可手动导入或粘贴 BibTeX'}</li>
              <li>
                比对材料：比对库 {lib.length} 篇{litDocs.length ? ` · 文献库 ${litDocs.length} 篇摘要` : ''}
                {feedDocs.length ? ` · 论文流 ${feedDocs.length} 篇摘要` : ''}；工作区其他文本稿自动参与
              </li>
            </ol>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Btn size="sm" variant="subtle" onClick={() => openImport('manuscript')}>
                <Icon name="paperclip" size={12} />
                导入正文
              </Btn>
              <Btn size="sm" variant="subtle" onClick={() => setLibOpen(true)}>
                <Icon name="library" size={12} />
                管理比对库
              </Btn>
              <Btn size="sm" variant="primary" disabled={!man.text.trim()} loading={busy} onClick={() => run()}>
                <Icon name="scan" size={12} />
                开始审查
              </Btn>
            </div>
            <p className="mt-2.5 text-[10px] leading-relaxed text-[color:var(--wb-muted)]">
              全部在浏览器本地完成，文件不会上传；查重范围仅限你提供的比对材料，不冒充公开数据库查重。
            </p>
          </div>
        )}

        {audit && (
          <div className="mt-3 flex flex-col gap-3">
            {stale && (
              <p className="rounded-md bg-[color:var(--wb-warn-soft)] px-2 py-1.5 text-[10.5px] leading-relaxed text-[color:var(--wb-warn)]">
                正文自上次审查后已修改，点右上角「重新审查」更新结论。
              </p>
            )}
            {libDirty && (
              <p className="rounded-md bg-[color:var(--wb-warn-soft)] px-2 py-1.5 text-[10.5px] leading-relaxed text-[color:var(--wb-warn)]">
                比对范围已变更，重新审查后查重与收录核对才会计入新来源。
              </p>
            )}

            {/* 总分 */}
            <div className="rounded-xl border border-[color:var(--wb-border)] bg-[color:var(--wb-surface)] p-3.5">
              <div className="flex items-start gap-3">
                <div className="shrink-0">
                  <div className="flex items-end gap-1">
                    <span className={`text-[40px] font-semibold leading-none tabular-nums ${GRADE_TEXT[audit.score.grade]}`}>
                      {audit.score.overall}
                    </span>
                    <span className="pb-0.5 text-[10.5px] text-[color:var(--wb-muted)]">/100</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Pill tone={GRADE_TONE[audit.score.grade]}>{audit.score.grade} 级</Pill>
                    <StatusTag tone={AUDIT_TONE[audit.score.integrity]}>
                      {audit.score.integrity === 'ok'
                        ? '诚信未见异常'
                        : audit.score.integrity === 'risk'
                          ? '诚信高风险'
                          : '诚信待核验'}
                    </StatusTag>
                  </div>
                </div>
                <div className="min-w-0 flex-1 text-right">
                  <p className="text-[11px] leading-relaxed text-[color:var(--wb-text-soft)]">{audit.score.verdict}</p>
                  <p className="mt-1 text-[10px] leading-relaxed text-[color:var(--wb-muted)]">
                    {audit.words} 字 · {audit.stats.sections.length} 节 · 引用 {audit.stats.uniqueCites} · 文献{' '}
                    {audit.stats.bibCount}
                  </p>
                  <p className="mt-0.5 text-[10px] leading-relaxed text-[color:var(--wb-muted)]">{audit.score.integrityNote}</p>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                {audit.score.dimensions.map((d) => (
                  <div key={d.key} className="min-w-0">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="min-w-0 truncate text-[color:var(--wb-text-soft)]" title={d.note}>
                        {d.label}
                        <span className="ml-1 text-[9.5px] text-[color:var(--wb-muted)]">· {d.note}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-[color:var(--wb-muted)]">{d.score === null ? '—' : d.score}</span>
                    </div>
                    {d.score === null ? (
                      <div className="mt-1 h-[5px] rounded-full bg-[color:var(--wb-bg-subtle)]" />
                    ) : (
                      <Progress value={d.score} tone={d.score >= 80 ? 'ok' : d.score >= 65 ? 'accent' : 'warn'} />
                    )}
                  </div>
                ))}
              </div>
              <Details summary="评分口径（每一分的来源）" className="mt-2">
                <div className="flex flex-col gap-1.5 text-[10.5px] leading-relaxed text-[color:var(--wb-text-soft)]">
                  {audit.score.dimensions.map((d) => (
                    <p key={d.key}>
                      <b className="text-[color:var(--wb-text)]">{d.label}</b>：{d.detail}
                    </p>
                  ))}
                  {audit.score.weights.map((w, i) => (
                    <p key={i} className="text-[color:var(--wb-muted)]">
                      {w}
                    </p>
                  ))}
                </div>
              </Details>
            </div>

            {/* 查重 */}
            <div className="rounded-xl border border-[color:var(--wb-border)] bg-[color:var(--wb-surface)]">
              <div className="flex items-center gap-2 border-b border-[color:var(--wb-border)] px-3 py-2">
                <Icon name="scan" size={13} className="text-[color:var(--wb-accent)]" />
                <span className="text-[11.5px] font-medium text-[color:var(--wb-text)]">查重 · 本地比对</span>
                <span className="flex-1" />
                {audit.similarity.available ? (
                  <Pill tone={(audit.similarity.percent || 0) >= audit.similarity.threshold ? 'red' : 'green'}>
                    {audit.similarity.percent}%
                  </Pill>
                ) : (
                  <Pill tone="gray">未比对</Pill>
                )}
              </div>
              <div className="p-3">
                {audit.similarity.available ? (
                  <>
                    <Progress
                      value={Math.min(100, audit.similarity.percent || 0)}
                      tone={
                        (audit.similarity.percent || 0) >= audit.similarity.threshold
                          ? 'danger'
                          : (audit.similarity.percent || 0) >= 8
                            ? 'warn'
                            : 'ok'
                      }
                    />
                    <p className="mt-1.5 text-[10.5px] leading-relaxed text-[color:var(--wb-muted)]">
                      {audit.similarity.note} 触发阈值 {audit.similarity.threshold}%。
                    </p>
                    {audit.similarity.sources.length > 0 && (
                      <div className="mt-2 flex flex-col gap-1">
                        {audit.similarity.sources.map((s) => (
                          <div key={s.name} className="flex items-center gap-2 rounded-md bg-[color:var(--wb-bg-subtle)] px-2 py-1.5 text-[10.5px]">
                            <Pill tone={KIND_TONE[s.kind] || 'gray'}>{KIND_LABEL[s.kind] || s.kind}</Pill>
                            <span className="min-w-0 flex-1 truncate text-[color:var(--wb-text-soft)]" title={s.name}>
                              {s.name}
                            </span>
                            <span className="shrink-0 tabular-nums text-[color:var(--wb-muted)]">
                              {s.matches} 句 · 占全文 {s.percent}% · 单句 {s.topPercent}%
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {audit.similarity.similarDocs.length > 0 && (
                      <div className="mt-2">
                        <p className="text-[10px] font-medium text-[color:var(--wb-muted)]">
                          最相似的库内文献（winnowing 指纹重合度，仅作定位线索）
                        </p>
                        <div className="mt-1 flex flex-col gap-1">
                          {audit.similarity.similarDocs.slice(0, 5).map((d, i) => (
                            <div
                              key={`${d.name}-${i}`}
                              className="flex items-center gap-2 rounded-md border border-dashed border-[color:var(--wb-border)] px-2 py-1.5 text-[10.5px]"
                            >
                              <Pill tone={KIND_TONE[d.kind] || 'gray'}>{KIND_LABEL[d.kind] || d.kind}</Pill>
                              <span className="min-w-0 flex-1 truncate text-[color:var(--wb-text-soft)]" title={d.name}>
                                {d.name}
                                {d.meta?.venue ? ` · ${d.meta.venue}` : ''}
                              </span>
                              <span className="shrink-0 tabular-nums text-[color:var(--wb-muted)]">
                                {d.meta?.year ? `${d.meta.year} · ` : ''}
                                {d.percent}%
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="mt-2 flex flex-col gap-1.5">
                      {audit.similarity.matches.length === 0 && (
                        <p className="rounded-md bg-[color:var(--wb-ok-soft)] px-2 py-1.5 text-[11px] text-[color:var(--wb-ok)]">
                          未发现与比对材料重合的句子。
                        </p>
                      )}
                      {audit.similarity.matches.map((m, i) => (
                        <div key={i} className="rounded-lg border border-[color:var(--wb-border)] p-2.5">
                          <div className="flex items-center gap-2">
                            <Pill tone={m.percent >= 80 ? 'red' : m.percent >= 50 ? 'amber' : 'gray'}>{m.percent}%</Pill>
                            <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-[color:var(--wb-text)]" title={m.source}>
                              {m.source}
                            </span>
                            <span className="shrink-0 text-[10px] text-[color:var(--wb-muted)]">{m.section}</span>
                          </div>
                          <p className="mt-1.5 rounded-md bg-[color:var(--wb-bg-subtle)] px-2 py-1.5 text-[11px] leading-relaxed text-[color:var(--wb-text-soft)]">
                            <span className="text-[9.5px] text-[color:var(--wb-muted)]">本文：</span>
                            {m.text.length > 120 ? m.text.slice(0, 120) + '…' : m.text}
                          </p>
                          {m.sourceText && (
                            <p className="mt-1 rounded-md border border-dashed border-[color:var(--wb-border)] px-2 py-1.5 text-[10.5px] leading-relaxed text-[color:var(--wb-muted)]">
                              <span className="text-[9.5px]">比对：</span>
                              {m.sourceText.length > 120 ? m.sourceText.slice(0, 120) + '…' : m.sourceText}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                    {audit.similarity.selfRepeats.length > 0 && (
                      <div className="mt-2 rounded-md bg-[color:var(--wb-warn-soft)] px-2 py-1.5">
                        <p className="text-[10.5px] font-medium text-[color:var(--wb-warn)]">
                          全文内部重复 {audit.similarity.selfRepeats.length} 处
                        </p>
                        {audit.similarity.selfRepeats.slice(0, 3).map((r, i) => (
                          <p key={i} className="mt-1 text-[10px] leading-relaxed text-[color:var(--wb-warn)]">
                            ×{r.count}（{r.section}）：{r.text.slice(0, 60)}
                            {r.text.length > 60 ? '…' : ''}
                          </p>
                        ))}
                      </div>
                    )}
                    <div className="mt-2">
                      <Btn size="xs" variant="subtle" onClick={addCurrentToLibrary} title="把当前稿件保存为下一次审查的自查基线">
                        <Icon name="plus" size={12} />
                        把本稿加入比对库
                      </Btn>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-[11px] leading-relaxed text-[color:var(--wb-text-soft)]">{audit.similarity.note}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Btn size="sm" variant="subtle" onClick={() => setLibOpen(true)}>
                        <Icon name="library" size={12} />
                        打开比对库
                      </Btn>
                      <Btn size="sm" variant="subtle" onClick={addCurrentToLibrary}>
                        <Icon name="plus" size={12} />
                        把本稿作为基线
                      </Btn>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* 引用与诚信 */}
            <div className="rounded-xl border border-[color:var(--wb-border)] bg-[color:var(--wb-surface)]">
              <div className="flex items-center gap-2 border-b border-[color:var(--wb-border)] px-3 py-2">
                <Icon name="quote" size={13} className="text-[color:var(--wb-accent)]" />
                <span className="text-[11.5px] font-medium text-[color:var(--wb-text)]">引用与学术诚信</span>
                <span className="flex-1" />
                <span className="text-[10px] text-[color:var(--wb-muted)]">
                  引用 {audit.stats.uniqueCites} · 文献 {audit.stats.bibCount} · DOI {audit.stats.doiCount}
                </span>
              </div>
              <div className="flex flex-col gap-1.5 p-3">
                {audit.citations.issues.map((it, i) => (
                  <div key={i} className="rounded-lg border border-[color:var(--wb-border)] p-2.5">
                    <div className="flex items-center gap-2">
                      <StatusTag tone={AUDIT_TONE[it.level]}>{AUDIT_LABEL[it.level]}</StatusTag>
                      <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-[color:var(--wb-text)]" title={it.title}>
                        {it.title}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--wb-text-soft)]">{it.detail}</p>
                    {!!it.items?.length && (
                      <p className="mt-1 break-all font-mono text-[10px] leading-relaxed text-[color:var(--wb-muted)]">
                        {it.items.join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
                {audit.citations.library && audit.citations.library.total > 0 && (
                  <div className="rounded-lg bg-[color:var(--wb-bg-subtle)] px-2.5 py-2 text-[10.5px] leading-relaxed text-[color:var(--wb-text-soft)]">
                    工作台文献库收录：{audit.citations.library.matched}/{audit.citations.library.total} 条参考文献可对上（按 DOI 或标题）
                    {audit.citations.library.matchedTitles.length > 0 && (
                      <span className="block break-all text-[color:var(--wb-muted)]">
                        已对上：{audit.citations.library.matchedTitles.slice(0, 4).join('；')}
                        {audit.citations.library.matchedTitles.length > 4 ? ' …' : ''}
                      </span>
                    )}
                  </div>
                )}
                {audit.citations.entries.length > 0 && (
                  <Details summary={`文献条目明细（${audit.citations.entries.length} 条，可逐条核对）`} className="mt-1">
                    <div className="flex max-h-[280px] flex-col gap-1 overflow-y-auto pr-1">
                      {audit.citations.entries.slice(0, 40).map((e, i) => (
                        <div key={`${e.key}-${i}`} className="rounded-md border border-[color:var(--wb-border)] px-2 py-1.5">
                          <div className="flex items-center gap-1.5">
                            <code className="min-w-0 max-w-[45%] truncate text-[9.5px] text-[color:var(--wb-accent)]" title={e.key}>
                              {e.key}
                            </code>
                            <span className="min-w-0 flex-1 truncate text-[10.5px] text-[color:var(--wb-text-soft)]" title={e.title}>
                              {e.title || '（无标题）'}
                            </span>
                            <span className="shrink-0 text-[9.5px] tabular-nums text-[color:var(--wb-muted)]">{e.year || '—'}</span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px] text-[color:var(--wb-muted)]">
                            <span>{e.type}</span>
                            {entryFlags(e).map((f) => (
                              <Pill key={f.text} tone={f.tone}>
                                {f.text}
                              </Pill>
                            ))}
                          </div>
                        </div>
                      ))}
                      {audit.citations.entries.length > 40 && (
                        <p className="text-[10px] text-[color:var(--wb-muted)]">共 {audit.citations.entries.length} 条，仅展示前 40 条。</p>
                      )}
                    </div>
                  </Details>
                )}
                <p className="mt-1 text-[9.5px] leading-relaxed text-[color:var(--wb-muted)]">
                  本页只做格式与字段核验，不联网验证 DOI 真伪或撤稿状态；正式投稿前请到出版方页面逐条核对。
                </p>
              </div>
            </div>

            {/* 审稿意见 */}
            <div className="rounded-xl border border-[color:var(--wb-border)] bg-[color:var(--wb-surface)]">
              <div className="flex items-center gap-2 border-b border-[color:var(--wb-border)] px-3 py-2">
                <Icon name="clipboardCheck" size={13} className="text-[color:var(--wb-accent)]" />
                <span className="text-[11.5px] font-medium text-[color:var(--wb-text)]">审稿意见</span>
              </div>
              <div className="p-3">
                <p className="text-[11px] leading-relaxed text-[color:var(--wb-text-soft)]">{audit.review.summary}</p>
                <p className="mt-1 text-[10.5px] font-medium text-[color:var(--wb-accent)]">{audit.review.recommendation}</p>
                <div className="mt-2 flex flex-col gap-1.5">
                  {audit.review.comments.map((c, i) => (
                    <div key={i} className="rounded-lg bg-[color:var(--wb-bg-subtle)] p-2.5">
                      <div className="flex items-center gap-2">
                        <Pill tone={COMMENT_TONE[c.level]}>{COMMENT_LABEL[c.level]}</Pill>
                        <span className="text-[10px] text-[color:var(--wb-muted)]">{c.area}</span>
                      </div>
                      <p className="mt-1 text-[11.5px] leading-relaxed text-[color:var(--wb-text)]">{c.text}</p>
                      {c.suggestion && <p className="mt-0.5 text-[11px] leading-relaxed text-[color:var(--wb-muted)]">建议：{c.suggestion}</p>}
                    </div>
                  ))}
                </div>
                {audit.review.strengths.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {audit.review.strengths.map((s) => (
                      <Pill key={s} tone="green">
                        {s}
                      </Pill>
                    ))}
                  </div>
                )}
                <Details summary="评分依据的评审标准（rubric）" className="mt-2">
                  <div className="flex flex-col gap-1.5 text-[10.5px] leading-relaxed text-[color:var(--wb-text-soft)]">
                    {audit.rubric.map((r) => (
                      <p key={r.key}>
                        <b className="text-[color:var(--wb-text)]">{r.label}</b>：{r.criteria}
                        <span className="text-[color:var(--wb-muted)]">（参照：{r.standard}）</span>
                      </p>
                    ))}
                  </div>
                </Details>
              </div>
            </div>

            {/* 下一步 */}
            <div className="rounded-xl border border-[color:var(--wb-border)] bg-[color:var(--wb-surface)] p-3">
              <div className="flex items-center gap-2">
                <Icon name="arrowRight" size={13} className="text-[color:var(--wb-accent)]" />
                <span className="text-[11.5px] font-medium text-[color:var(--wb-text)]">下一步</span>
              </div>
              <ol className="mt-1.5 flex list-decimal flex-col gap-1 pl-5 text-[11px] leading-relaxed text-[color:var(--wb-text-soft)]">
                {audit.recommendations.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ol>
            </div>

            <p className="px-1 pb-1 text-[10px] leading-relaxed text-[color:var(--wb-muted)]">
              {audit.scope} 生成于 {audit.generatedAt}。
            </p>
          </div>
        )}
      </div>

      {/* 导入弹窗 */}
      <Modal
        open={importOpen}
        onClose={() => {
          if (!importBusy) setImportOpen(false)
        }}
        title="导入稿件"
        width="max-w-xl"
        footer={<Btn onClick={() => setImportOpen(false)}>关闭</Btn>}
      >
        <div className="flex flex-col gap-3">
          <div className="inline-flex w-fit gap-0.5 rounded-[9px] border border-[color:var(--wb-border)] bg-[color:var(--wb-bg-subtle)] p-[2px]">
            {(
              [
                { v: 'manuscript', label: '正文稿件' },
                { v: 'bib', label: '参考文献（.bib）' },
              ] as const
            ).map((t) => (
              <button
                key={t.v}
                type="button"
                onClick={() => setImportTarget(t.v)}
                className={`rounded-[7px] px-2.5 py-[4px] text-[11.5px] transition ${
                  importTarget === t.v
                    ? 'bg-[color:var(--wb-surface)] font-medium text-[color:var(--wb-text)] shadow-[var(--wb-shadow-xs)]'
                    : 'text-[color:var(--wb-muted)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] leading-relaxed text-[color:var(--wb-muted)]">
            支持 .tex / .txt / .md / .pdf / .docx，参考文献支持 .bib。一次选多份时，.bib 自动归入参考文献，其余取第一份作为正文。
            文件只在浏览器内解析，不会上传。
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".tex,.bib,.txt,.md,.markdown,.pdf,.docx"
              className="hidden"
              onChange={(e) => handleFiles(e.target.files, importTarget)}
            />
            <Btn variant="primary" loading={importBusy} onClick={() => fileRef.current?.click()}>
              <Icon name="paperclip" size={13} />
              从电脑选择文件
            </Btn>
            {importBusy && <span className="text-[10.5px] text-[color:var(--wb-muted)]">正在解析，PDF / Word 需要几秒…</span>}
          </div>

          <Details summary={`从工作区选择（${importWorkspaceList.length} 个文件）`}>
            <div className="flex max-h-[180px] flex-col gap-1 overflow-y-auto">
              {importWorkspaceList.length === 0 && (
                <p className="text-[11px] text-[color:var(--wb-muted)]">
                  {importTarget === 'bib' ? '工作区没有 .bib 文件。' : '工作区没有可用的文本稿件。'}
                </p>
              )}
              {importWorkspaceList.map((f) => (
                <button
                  key={f.name}
                  type="button"
                  disabled={importBusy}
                  onClick={() => pickWorkspace(f.name)}
                  className="flex items-center gap-2 rounded-md border border-[color:var(--wb-border)] px-2 py-1.5 text-left text-[11px] text-[color:var(--wb-text-soft)] transition hover:bg-[color:var(--wb-bg-subtle)] disabled:opacity-50"
                >
                  <Icon name="file" size={12} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="shrink-0 text-[9.5px] text-[color:var(--wb-muted)]">{f.size > 1024 ? `${Math.round(f.size / 1024)}K` : f.size}</span>
                </button>
              ))}
            </div>
          </Details>

          <Details summary="粘贴文本">
            <div className="flex flex-col gap-2">
              <Input value={pasteName} onChange={setPasteName} placeholder="名称（可选，例如：论文初稿）" ariaLabel="粘贴内容名称" />
              <textarea
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                rows={6}
                placeholder={importTarget === 'bib' ? '在这里粘贴 BibTeX 条目…' : '在这里粘贴论文正文（LaTeX 或纯文本都可以）…'}
                className="min-h-[120px] resize-y rounded-[10px] border border-[color:var(--wb-border-strong)] bg-[color:var(--wb-surface)] p-2.5 font-mono text-[11.5px] leading-relaxed text-[color:var(--wb-text)] outline-none placeholder:text-[color:var(--wb-muted)]"
              />
              <div className="flex justify-end">
                <Btn size="sm" variant="primary" onClick={applyPaste} disabled={!pasteText.trim()}>
                  使用粘贴内容
                </Btn>
              </div>
            </div>
          </Details>
        </div>
      </Modal>

      {/* 比对库弹窗 */}
      <Modal
        open={libOpen}
        onClose={() => {
          if (!libBusy) setLibOpen(false)
        }}
        title={`比对库 · ${lib.length} 篇`}
        width="max-w-2xl"
        footer={<Btn onClick={() => setLibOpen(false)}>关闭</Btn>}
      >
        <div className="flex flex-col gap-3">
          <p className="text-[11px] leading-relaxed text-[color:var(--wb-muted)]">
            比对库只保存在当前浏览器。审查时正文会逐句与这里的文档、以及工作区里其他文本稿比对，
            给出相似度、来源与对照原文。导入自己的历史稿、已发表论文或合作者稿件，查重才有实际意义。
          </p>
          <div className="flex flex-col gap-1">
            {lib.length === 0 && (
              <p className="rounded-lg border border-dashed border-[color:var(--wb-border-strong)] px-3 py-4 text-center text-[11px] text-[color:var(--wb-muted)]">
                比对库还是空的。选择文件或粘贴一段文本开始建立基线。
              </p>
            )}
            {lib.map((d) => (
              <div key={d.id} className="flex items-center gap-2 rounded-lg border border-[color:var(--wb-border)] px-2.5 py-2">
                <Icon name="file" size={12} className="shrink-0 text-[color:var(--wb-muted)]" />
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-[color:var(--wb-text)]" title={d.name}>
                  {d.name}
                </span>
                <span className="shrink-0 text-[9.5px] tabular-nums text-[color:var(--wb-muted)]">
                  {d.chars.toLocaleString()} 字符 · {new Date(d.addedAt).toLocaleDateString('zh-CN')}
                </span>
                <IconBtn icon="trash" size="sm" tone="danger" ariaLabel={`移除 ${d.name}`} onClick={() => removeDoc(d)} />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={libFileRef}
              type="file"
              multiple
              accept=".tex,.txt,.md,.markdown,.pdf,.docx"
              className="hidden"
              onChange={(e) => addLibraryFiles(e.target.files)}
            />
            <Btn size="sm" variant="primary" loading={libBusy} onClick={() => libFileRef.current?.click()}>
              <Icon name="paperclip" size={12} />
              上传文件加入
            </Btn>
            <span className="text-[10px] text-[color:var(--wb-muted)]">支持 .tex / .txt / .md / .pdf / .docx，单篇 ≤ 150 万字符</span>
          </div>
          <Details summary="粘贴一段文本作为比对材料">
            <div className="flex flex-col gap-2">
              <Input value={libPasteName} onChange={setLibPasteName} placeholder="名称（例如：2023 年会议旧稿）" ariaLabel="比对材料名称" />
              <textarea
                value={libPasteText}
                onChange={(e) => setLibPasteText(e.target.value)}
                rows={5}
                placeholder="粘贴需要比对的正文段落…"
                className="min-h-[100px] resize-y rounded-[10px] border border-[color:var(--wb-border-strong)] bg-[color:var(--wb-surface)] p-2.5 text-[11.5px] leading-relaxed text-[color:var(--wb-text)] outline-none placeholder:text-[color:var(--wb-muted)]"
              />
              <div className="flex justify-end">
                <Btn size="sm" onClick={addLibraryPaste} disabled={!libPasteText.trim() || libBusy}>
                  加入比对库
                </Btn>
              </div>
            </div>
          </Details>
          <p className="text-[10px] leading-relaxed text-[color:var(--wb-muted)]">
            工作区里除当前审查稿以外的 .tex/.txt/.md 会在审查时自动参与比对，不需要重复添加。查重结果里可以把当前稿件
            「加入比对库」，作为以后检查自我重复的基线。
          </p>
        </div>
      </Modal>
    </div>
  )
}
