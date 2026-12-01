import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useState, type ReactNode } from 'react'
import { Icon } from '../../components/Icon'
import { AGENT_MODES, agentModeFromLocation, type AgentModeId } from './agentModes'
import AgentCapabilityChrome, { readCapabilityKey } from './AgentCapabilityChrome'
import AgentSubAgentBar, { withCap } from './AgentSubAgentBar'
import { agentTheme } from './agentThemes'
import { STUDIO_ROLES } from '../studio/roles'

/**
 * 统一智能体外套：顶部固定列出「主模式 + 全部子智能体」，选中子智能体只切背景与上下文，
 * 页面主体原样渲染，不删减任何原有内容。
 */
export default function AgentShell({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation()
  const nav = useNavigate()
  const active = agentModeFromLocation(pathname, search)
  const capKey = readCapabilityKey(search)
  const theme = agentTheme(active?.id ?? 'chat', capKey)
  const goCapability = (key: string) => {
    const role = STUDIO_ROLES.find((r) => r.key === key)
    if (role) nav(withCap(role.to, key))
  }
  return (
    <div
      className="wb-agent-shell flex h-full min-h-0 flex-col transition-[background] duration-500"
      style={{ backgroundImage: theme.background }}
    >
      <AgentModeBar />
      <div className="shrink-0 border-b border-[color:var(--wb-border)] bg-[color:var(--wb-surface)]/70 px-3 py-1.5 backdrop-blur">
        <AgentSubAgentBar activeKey={capKey} onSelect={goCapability} />
      </div>
      <AgentCapabilityChrome />
      <AgentLaunchBanner />
      <div className="wb-agent-embedded min-h-0 flex-1 overflow-hidden">{children}</div>
    </div>
  )
}

/** 接住首页开屏输入：切换到课题/论文/共识等工作区时，把首句展示出来，避免用户输入“消失”。 */
function AgentLaunchBanner() {
  const { pathname, search } = useLocation()
  const active = agentModeFromLocation(pathname, search)
  const [text, setText] = useState('')

  useEffect(() => {
    const raw = sessionStorage.getItem('wb:agent.launch')
    if (!raw || !active) return
    try {
      const launch = JSON.parse(raw) as { mode?: AgentModeId; text?: string }
      if (launch.mode === active.id && typeof launch.text === 'string' && launch.text.trim()) {
        setText(launch.text.trim())
        sessionStorage.removeItem('wb:agent.launch')
      }
    } catch {
      sessionStorage.removeItem('wb:agent.launch')
    }
  }, [active, pathname, search])

  if (!text) return null
  return (
    <div className="flex shrink-0 items-start gap-2 border-b border-[color:var(--wb-border)] bg-[color:var(--wb-accent-soft)]/60 px-3 py-2 text-[12px] text-[color:var(--wb-text-soft)]">
      <Icon name="message" size={13} className="mt-0.5 shrink-0 text-[color:var(--wb-accent)]" />
      <span className="min-w-0 flex-1">
        <span className="font-medium text-[color:var(--wb-text)]">来自开屏输入：</span>
        <span className="line-clamp-2">{text}</span>
      </span>
      <button
        type="button"
        onClick={() => navigator.clipboard?.writeText(text).catch(() => {})}
        className="shrink-0 rounded-full border border-[color:var(--wb-border)] bg-[color:var(--wb-surface)] px-2 py-1 text-[11px] text-[color:var(--wb-muted)] transition hover:text-[color:var(--wb-accent)]"
      >
        复制
      </button>
      <button
        type="button"
        onClick={() => setText('')}
        aria-label="关闭开屏输入提示"
        className="shrink-0 rounded-full p-1 text-[color:var(--wb-muted)] transition hover:text-[color:var(--wb-text)]"
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  )
}

export function AgentModeBar() {
  const { pathname, search } = useLocation()
  const active = agentModeFromLocation(pathname, search)

  return (
    <div className="flex shrink-0 items-center gap-2 overflow-hidden border-b border-[color:var(--wb-border)] bg-[color:var(--wb-surface)]/90 px-3 py-2 backdrop-blur-md">
      <NavLink
        to="/"
        className="flex shrink-0 items-center gap-1.5 rounded-[10px] border border-[color:var(--wb-border)] bg-[color:var(--wb-surface-alt)] px-2.5 py-1.5 text-[12px] font-medium text-[color:var(--wb-text)] transition hover:border-[color:var(--wb-accent)] hover:text-[color:var(--wb-accent)]"
      >
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-[color:var(--wb-accent)]" aria-hidden />
        AI 工作台
      </NavLink>
      <div
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5"
        role="tablist"
        aria-label="智能体模式"
      >
        {AGENT_MODES.map((mode) => {
          const isActive = active?.id === mode.id
          return (
            <NavLink
              key={mode.id}
              to={mode.to}
              role="tab"
              aria-selected={isActive}
              title={mode.description}
              className={[
                'flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[12px] transition',
                isActive
                  ? 'border-[color:var(--wb-accent)] bg-[color:var(--wb-accent-soft)] font-medium text-[color:var(--wb-accent)] shadow-[0_6px_18px_-12px_var(--wb-accent)]'
                  : 'border-[color:var(--wb-border)] bg-[color:var(--wb-surface)] text-[color:var(--wb-text-soft)] hover:border-[color:var(--wb-border-strong)] hover:text-[color:var(--wb-text)]',
              ].join(' ')}
            >
              <Icon name={mode.icon} size={13} className={isActive ? 'text-[color:var(--wb-accent)]' : 'text-[color:var(--wb-muted)]'} />
              {mode.label}
            </NavLink>
          )
        })}
      </div>
    </div>
  )
}

/** 首页用的模式切换器：只改当前开屏状态，不立刻跳走，保留统一大输入框体验。 */
export function AgentModeSwitcher({
  activeId,
  onSelect,
}: {
  activeId: AgentModeId
  onSelect: (id: AgentModeId) => void
}) {
  return (
    <div className="flex flex-wrap justify-center gap-1.5" role="tablist" aria-label="选择智能体">
      {AGENT_MODES.map((mode) => {
        const isActive = activeId === mode.id
        return (
          <button
            key={mode.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            title={mode.description}
            onClick={() => onSelect(mode.id)}
            className={[
              'wb-press-soft inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] transition',
              isActive
                ? 'border-[color:var(--wb-accent)] bg-[color:var(--wb-accent-soft)] font-medium text-[color:var(--wb-accent)] shadow-[0_10px_24px_-16px_var(--wb-accent)]'
                : 'border-[color:var(--wb-border)] bg-[color:var(--wb-surface)]/70 text-[color:var(--wb-text-soft)] hover:border-[color:var(--wb-border-strong)] hover:text-[color:var(--wb-text)]',
            ].join(' ')}
          >
            <Icon name={mode.icon} size={13} className={isActive ? 'text-[color:var(--wb-accent)]' : 'text-[color:var(--wb-muted)]'} />
            {mode.short}
          </button>
        )
      })}
    </div>
  )
}
