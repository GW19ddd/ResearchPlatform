/**
 * 论文审查的本地存储：比对库文档 + 上次导入的稿件/BibTeX。
 * 数据只留在当前浏览器（IndexedDB；不可用时退回 localStorage），不上传服务器。
 */

export type StoredDoc = {
  id: string
  name: string
  text: string
  chars: number
  addedAt: number
}

export type DraftKind = 'manuscript' | 'bib'
export type StoredDraft = { name: string; text: string; updatedAt: number }

const DB_NAME = 'researchflow.paper-audit'
const DB_VERSION = 1
const STORE_DOCS = 'docs'
const STORE_DRAFTS = 'drafts'

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null)
        return
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_DOCS)) db.createObjectStore(STORE_DOCS, { keyPath: 'id' })
        if (!db.objectStoreNames.contains(STORE_DRAFTS)) db.createObjectStore(STORE_DRAFTS, { keyPath: 'id' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

const lsDocsKey = 'paperAudit.library.v1'
const lsDraftKey = (kind: DraftKind) => `paperAudit.draft.${kind}.v1`

function lsReadDocs(): StoredDoc[] {
  try {
    const raw = localStorage.getItem(lsDocsKey)
    const arr = raw ? JSON.parse(raw) : []
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function lsWriteDocs(docs: StoredDoc[]) {
  try {
    localStorage.setItem(lsDocsKey, JSON.stringify(docs))
  } catch {
    // 存储满/被禁用时静默降级为仅本次会话可用
  }
}

function tx<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode)
    const req = fn(t.objectStore(store))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function listLibrary(): Promise<StoredDoc[]> {
  const db = await openDb()
  if (!db) return lsReadDocs().sort((a, b) => a.addedAt - b.addedAt)
  try {
    const rows = await tx<StoredDoc[]>(db, STORE_DOCS, 'readonly', (s) => s.getAll() as IDBRequest<StoredDoc[]>)
    return rows.sort((a, b) => a.addedAt - b.addedAt)
  } catch {
    return lsReadDocs().sort((a, b) => a.addedAt - b.addedAt)
  }
}

export async function addLibraryDoc(input: { name: string; text: string }): Promise<StoredDoc> {
  const text = String(input.text || '').trim()
  if (!text) throw new Error('文档内容为空')
  if (text.length > 1_500_000) throw new Error('单篇文档超过 150 万字符，请拆分后再加入比对库')
  const doc: StoredDoc = {
    id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name: input.name || '未命名文档',
    text,
    chars: text.length,
    addedAt: Date.now(),
  }
  const db = await openDb()
  if (!db) {
    const docs = lsReadDocs()
    docs.push(doc)
    lsWriteDocs(docs)
    return doc
  }
  try {
    await tx(db, STORE_DOCS, 'readwrite', (s) => s.put(doc))
  } catch {
    const docs = lsReadDocs()
    docs.push(doc)
    lsWriteDocs(docs)
  }
  return doc
}

export async function removeLibraryDoc(id: string): Promise<void> {
  const db = await openDb()
  if (!db) {
    lsWriteDocs(lsReadDocs().filter((d) => d.id !== id))
    return
  }
  try {
    await tx(db, STORE_DOCS, 'readwrite', (s) => s.delete(id))
  } catch {
    lsWriteDocs(lsReadDocs().filter((d) => d.id !== id))
  }
}

export async function getDraft(kind: DraftKind): Promise<StoredDraft | null> {
  const db = await openDb()
  if (!db) {
    try {
      const raw = localStorage.getItem(lsDraftKey(kind))
      return raw ? (JSON.parse(raw) as StoredDraft) : null
    } catch {
      return null
    }
  }
  try {
    const row = await tx<{ id: string; value: StoredDraft } | undefined>(db, STORE_DRAFTS, 'readonly', (s) =>
      s.get(kind) as IDBRequest<{ id: string; value: StoredDraft } | undefined>,
    )
    return row?.value ?? null
  } catch {
    return null
  }
}

export async function setDraft(kind: DraftKind, value: { name: string; text: string }): Promise<void> {
  const draft: StoredDraft = { name: value.name, text: value.text, updatedAt: Date.now() }
  const db = await openDb()
  if (!db) {
    try {
      localStorage.setItem(lsDraftKey(kind), JSON.stringify(draft))
    } catch {
      // ignore quota errors
    }
    return
  }
  try {
    await tx(db, STORE_DRAFTS, 'readwrite', (s) => s.put({ id: kind, value: draft }))
  } catch {
    try {
      localStorage.setItem(lsDraftKey(kind), JSON.stringify(draft))
    } catch {
      // ignore
    }
  }
}
