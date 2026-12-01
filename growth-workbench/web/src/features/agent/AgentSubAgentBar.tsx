import { Icon } from '../../components/Icon'
import { STUDIO_ROLES } from '../studio/roles'

/**
 * 顶部子智能体选择条：与主模式条并列，列出全部能力。
 * 由调用方决定选中行为——首页只换背景不跳页，工作台外壳则切到对应能力工作区。
 */
export default function AgentSubAgentBar({
  activeKey,
  onSelect,
}: {
  activeKey?: string | null
  onSelect: (key: string) => void
}) {
  return (
    <div className="flex flex-wrap justify-center gap-1.5" role="tablist" aria-label="选择子智能体">
      {STUDIO_ROLES.map((r) => {
        const active = activeKey === r.key
        return (
          <button
            key={r.key}
            type="button"
            role="tab"
            aria-selected={active}
            title={`${r.label}：${r.goal}`}
            onClick={() => onSelect(r.key)}
            className={[
              'wb-press-soft inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11.5px] transition',
              active
                ? 'border-[color:var(--wb-accent)] bg-[color:var(--wb-accent-soft)] font-medium text-[color:var(--wb-accent)] shadow-[0_10px_24px_-16px_var(--wb-accent)]'
                : 'border-[color:var(--wb-border)] bg-[color:var(--wb-surface)]/70 text-[color:var(--wb-text-soft)] hover:border-[color:var(--wb-border-strong)] hover:text-[color:var(--wb-text)]',
            ].join(' ')}
          >
            <Icon name={r.icon} size={12} className={active ? 'text-[color:var(--wb-accent)]' : 'text-[color:var(--wb-muted)]'} />
            {r.label}
          </button>
        )
      })}
    </div>
  )
}

/** 给目标 URL 追加 ?cap=xxx，保留原有 query。 */
export function withCap(to: string, capKey: string | null | undefined): string {
  if (!capKey) return to
  const [path, query = ''] = to.split('?')
  const params = new URLSearchParams(query)
  params.set('cap', capKey)
  return `${path}?${params.toString()}`
}
