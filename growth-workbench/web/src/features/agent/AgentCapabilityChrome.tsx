import { useEffect, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { AGENT_MODES } from './agentModes'
import { STUDIO_ROLES, STUDIO_ROLE_BY_KEY, type StudioRole } from '../studio/roles'
import { toast } from '../../components/toast'

const CAPABILITY_STORAGE_KEY = 'wb:agent.capability'

export function readCapabilityKey(search: string): string | null {
  const fromUrl = new URLSearchParams(search).get('cap')
  if (fromUrl && STUDIO_ROLE_BY_KEY.has(fromUrl)) return fromUrl
  return null
}

/**
 * 子智能体工作区上下文条：让旧页面进入统一工作台后，仍然明确“当前是哪个能力、
 * 目标是什么、流程走到哪、会产出什么”。不接管页面内部逻辑，只负责外层上下文。
 */
export default function AgentCapabilityChrome() {
  const { pathname, search } = useLocation()
  const nav = useNavigate()
  const [capability, setCapability] = useState<StudioRole | null>(null)

  useEffect(() => {
    const fromUrl = readCapabilityKey(search)
    if (fromUrl) {
      sessionStorage.setItem(CAPABILITY_STORAGE_KEY, fromUrl)
      setCapability(STUDIO_ROLE_BY_KEY.get(fromUrl) ?? null)
      return
    }
    const raw = sessionStorage.getItem(CAPABILITY_STORAGE_KEY)
    const next = raw && STUDIO_ROLE_BY_KEY.has(raw) ? STUDIO_ROLE_BY_KEY.get(raw) ?? null : null
    if (!next) sessionStorage.removeItem(CAPABILITY_STORAGE_KEY)
    setCapability(next)
  }, [pathname, search])

  if (!capability) return null
  const mode = AGENT_MODES.find((m) => m.id === capability.modeId)

  const copySuggestion = (text: string) => {
    navigator.clipboard?.writeText(text).then(
      () => toast('建议输入已复制，可在下方输入框继续', 'ok'),
      () => toast('复制失败，请手动选择文本', 'error'),
    )
  }

  const close = () => {
    sessionStorage.removeItem(CAPABILITY_STORAGE_KEY)
    setCapability(null)
    nav(pathname, { replace: true })
  }

  return (
    <div className="shrink-0 border-b border-[color:var(--wb-border)] bg-[linear-gradient(180deg,var(--wb-accent-soft),transparent)] px-3 pb-3 pt-3">
      <div className="rounded-[16px] border border-[color:var(--wb-border)] bg-[color:var(--wb-surface)]/92 p-3 shadow-[var(--wb-shadow-sm)] backdrop-blur">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] border border-[color:var(--wb-accent)] bg-[color:var(--wb-accent-soft)] text-[color:var(--wb-accent)]">
            <Icon name={capability.icon} size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--wb-muted)]">
                子智能体工作区
              </span>
              {mode && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[color:var(--wb-border)] bg-[color:var(--wb-surface-alt)] px-2 py-0.5 text-[10.5px] text-[color:var(--wb-text-soft)]">
                  <Icon name={mode.icon} size={11} className="text-[color:var(--wb-accent)]" />
                  {mode.label}
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-full border border-[color:var(--wb-accent)] bg-[color:var(--wb-accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[color:var(--wb-accent)]">
                目标产出：{capability.deliverable}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[color:var(--wb-text)]">
                {capability.label}
              </h2>
              <span className="text-[11.5px] text-[color:var(--wb-muted)]">{capability.hint}</span>
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--wb-text-soft)]">{capability.goal}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <NavLink
              to="/"
              className="rounded-full border border-[color:var(--wb-border)] bg-[color:var(--wb-surface-alt)] px-2.5 py-1.5 text-[11px] text-[color:var(--wb-text-soft)] transition hover:border-[color:var(--wb-accent)] hover:text-[color:var(--wb-accent)]"
            >
              切换能力
            </NavLink>
            <button
              type="button"
              onClick={close}
              aria-label="关闭子智能体上下文"
              className="rounded-full border border-[color:var(--wb-border)] bg-[color:var(--wb-surface-alt)] p-1.5 text-[color:var(--wb-muted)] transition hover:text-[color:var(--wb-text)]"
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="rounded-[12px] border border-[color:var(--wb-border)] bg-[color:var(--wb-bg)]/70 p-2.5">
            <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[color:var(--wb-muted)]">
              <Icon name="gitBranch" size={11} />
              工作流
            </div>
            <ol className="flex flex-wrap items-center gap-1.5">
              {capability.steps.map((step, i) => (
                <li key={step} className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--wb-border)] bg-[color:var(--wb-surface)] px-2 py-1 text-[11px] text-[color:var(--wb-text-soft)]">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[color:var(--wb-accent-soft)] text-[9.5px] font-semibold text-[color:var(--wb-accent)]">
                      {i + 1}
                    </span>
                    {step}
                  </span>
                  {i < capability.steps.length - 1 && <Icon name="chevronRight" size={12} className="text-[color:var(--wb-muted)]" />}
                </li>
              ))}
            </ol>
          </div>
          <div className="rounded-[12px] border border-[color:var(--wb-border)] bg-[color:var(--wb-bg)]/70 p-2.5">
            <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[color:var(--wb-muted)]">
              <Icon name="sparkle" size={11} />
              可以这样开始
            </div>
            <div className="flex flex-wrap gap-1.5">
              {capability.suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => copySuggestion(s)}
                  title="复制建议输入"
                  className="rounded-full border border-[color:var(--wb-border)] bg-[color:var(--wb-surface)] px-2.5 py-1 text-[11px] text-[color:var(--wb-text-soft)] transition hover:border-[color:var(--wb-accent)] hover:text-[color:var(--wb-accent)]"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export { CAPABILITY_STORAGE_KEY, STUDIO_ROLES }
