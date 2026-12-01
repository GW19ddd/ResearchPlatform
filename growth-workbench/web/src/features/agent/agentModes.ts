import type { IconName } from '../../components/Icon'
import { agentModeIdForCapability } from '../studio/roles'

/**
 * 统一 AI 智能体工作台的模式配置。
 *
 * 这层只负责“把不同研究工作流组织成同一个工作台里的多个智能体”，
 * 不重写各页面内部逻辑：to 仍然指向现有真实路由，原有内容完整保留。
 */
export type AgentModeId = 'chat' | 'quest' | 'research' | 'experiment' | 'paper' | 'consensus'

export type AgentMode = {
  id: AgentModeId
  label: string
  short: string
  icon: IconName
  to: string
  pathname: string
  agentQuery?: string
  description: string
  placeholder: string
}

export const AGENT_MODES: AgentMode[] = [
  {
    id: 'chat',
    label: '通用对话',
    short: '对话',
    icon: 'message',
    to: '/research?agent=chat',
    pathname: '/research',
    agentQuery: 'chat',
    description: '自由问答、讨论想法、快速解释概念',
    placeholder: '想聊什么？直接输入，回车开始对话',
  },
  {
    id: 'quest',
    label: '课题智能体',
    short: '课题',
    icon: 'sparkle',
    to: '/chat',
    pathname: '/chat',
    description: '课题契约 → 调研 → 计划 → 实验 → 成文，门禁式推进',
    placeholder: '一句话描述你的课题，回车进入课题智能体',
  },
  {
    id: 'research',
    label: '调研智能体',
    short: '调研',
    icon: 'search',
    to: '/research?agent=research',
    pathname: '/research',
    agentQuery: 'research',
    description: '深度检索 → 自动入库 → 带引用报告',
    placeholder: '研究问题或主题，回车开始调研',
  },
  {
    id: 'experiment',
    label: '实验智能体',
    short: '实验',
    icon: 'beaker',
    to: '/experiments',
    pathname: '/experiments',
    description: '一句话建实验，进入 Agent 对话与执行追踪',
    placeholder: '要验证什么？一句话描述实验想法，回车创建实验',
  },
  {
    id: 'paper',
    label: '论文智能体',
    short: '论文',
    icon: 'file',
    to: '/paper',
    pathname: '/paper',
    description: '论文结构、写作、审查与成稿管理',
    placeholder: '论文主题或当前写作目标，回车进入论文工作区',
  },
  {
    id: 'consensus',
    label: '共识检索',
    short: '共识',
    icon: 'check',
    to: '/consensus',
    pathname: '/consensus',
    description: '检索真实学术共识，判断研究问题是否已有定论',
    placeholder: '输入想验证的学术问题，回车开始共识检索',
  },
]

const AGENT_PATHNAMES = new Set(AGENT_MODES.map((m) => m.pathname))

export function isAgentRoute(pathname: string): boolean {
  return AGENT_PATHNAMES.has(pathname)
}

export function agentModeFromLocation(pathname: string, search = ''): AgentMode | undefined {
  const cap = new URLSearchParams(search).get('cap')
  const capMode = agentModeIdForCapability(cap)
  if (capMode && capMode !== 'workbench') {
    return AGENT_MODES.find((m) => m.id === capMode)
  }
  if (!isAgentRoute(pathname)) return undefined
  const agent = new URLSearchParams(search).get('agent')
  const exact = AGENT_MODES.find((m) => m.pathname === pathname && (m.agentQuery ?? null) === agent)
  if (exact) return exact
  return AGENT_MODES.find((m) => m.pathname === pathname && !m.agentQuery)
}
