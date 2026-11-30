/**
 * 智能体执行轨迹（借鉴 agent harness 的工具调用视图）。
 * 每条回复附带实际执行的只读步骤：标题 + 摘要 + 可展开的 IN/OUT。
 */
import { useState } from 'react'
import { Icon, type IconName } from '../../components/Icon'

export type TraceStep = {
  tool: string
  title: string
  summary?: string
  status?: 'ok' | 'warn' | 'error'
  input?: string
  output?: string
}

const TOOL_ICON: Record<string, IconName> = {
  'workspace.context': 'layers',
  'literature.search': 'search',
  'literature.matrix': 'grid',
  'ideas.rank': 'lightbulb',
  'experiments.read': 'chart',
  'paper.progress': 'quill',
  'plan.tasks': 'checkSquare',
  'answer.compose': 'sparkle',
}

const STATUS_DOT: Record<string, string> = {
  ok: 'bg-[color:var(--wb-ok)]',
  warn: 'bg-[color:var(--wb-warn)]',
  error: 'bg-[color:var(--wb-danger)]',
}

export default function TraceList({ steps }: { steps: TraceStep[] }) {
  const [open, setOpen] = useState(false)
  const [openIdx, setOpenIdx] = useState<number | null>(null)
  if (!steps.length) return null
  const warnings = steps.filter((s) => s.status === 'warn' || s.status === 'error').length

  return (
    <div className="mb-2.5 rounded-[10px] border border-[color:var(--wb-border)] bg-[color:var(--wb-surface-alt)]/70">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] text-[color:var(--wb-muted)] transition hover:text-[color:var(--wb-text-soft)]"
      >
        <Icon name="pipeline" size={12} />
        <span>执行轨迹</span>
        <span className="tabular-nums text-[color:var(--wb-text-soft)]">{steps.length} 步</span>
        {warnings > 0 && <span className="text-[color:var(--wb-warn)]">· {warnings} 项需留意</span>}
        <span className="flex-1" />
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={11} />
      </button>
      {open && (
        <div className="border-t border-[color:var(--wb-border)] px-1.5 py-1">
          {steps.map((s, i) => {
            const expanded = openIdx === i
            return (
              <div key={`${s.tool}-${i}`}>
                <button
                  type="button"
                  onClick={() => setOpenIdx(expanded ? null : i)}
                  aria-expanded={expanded}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left transition hover:bg-[color:var(--wb-bg-subtle)]"
                >
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT[s.status || 'ok']}`} />
                  <Icon name={TOOL_ICON[s.tool] || 'bolt'} size={12} className="shrink-0 text-[color:var(--wb-muted)]" />
                  <span className="shrink-0 text-[11.5px] text-[color:var(--wb-text)]">{s.title}</span>
                  {s.summary && (
                    <span className="min-w-0 flex-1 truncate text-[10.5px] text-[color:var(--wb-muted)]" title={s.summary}>
                      {s.summary}
                    </span>
                  )}
                  {!s.summary && <span className="flex-1" />}
                  {(s.input || s.output) && (
                    <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={10} className="shrink-0 text-[color:var(--wb-muted)]" />
                  )}
                </button>
                {expanded && (s.input || s.output) && (
                  <div className="mb-1 ml-6 rounded-md border border-dashed border-[color:var(--wb-border)] px-2 py-1.5 text-[10.5px] leading-relaxed">
                    {s.input && (
                      <p className="break-all text-[color:var(--wb-muted)]">
                        <span className="mr-1 text-[9.5px] uppercase tracking-wide">in</span>
                        <span className="font-mono">{s.input}</span>
                      </p>
                    )}
                    {s.output && (
                      <p className="mt-1 whitespace-pre-wrap break-words text-[color:var(--wb-text-soft)]">
                        <span className="mr-1 text-[9.5px] uppercase tracking-wide text-[color:var(--wb-muted)]">out</span>
                        {s.output}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
