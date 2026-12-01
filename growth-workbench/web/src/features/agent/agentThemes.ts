import type { AgentModeId } from './agentModes'

/**
 * 子智能体 / 模式的工作台氛围主题。
 * 选中不同智能体时只换背景与高光，不改变页面结构，避免“跳到另一个界面”。
 * 配色刻意低饱和，保证在浅色 / 深色主题下都不喧宾夺主。
 */
export type AgentTheme = {
  /** 内联 background-image，两层柔和径向渐变 */
  background: string
  /** 顶部 / 选中态高光色（rgba） */
  glow: string
  label: string
}

const soft = (c1: string, c2: string) =>
  `radial-gradient(120% 80% at 50% -10%, ${c1} 0%, transparent 58%),` +
  `radial-gradient(90% 60% at 100% 12%, ${c2} 0%, transparent 52%)`

export const AGENT_THEMES: Record<string, AgentTheme> = {
  chat: { background: soft('rgba(99,102,241,0.10)', 'rgba(168,85,247,0.07)'), glow: 'rgba(99,102,241,0.40)', label: '通用对话' },
  quest: { background: soft('rgba(168,85,247,0.12)', 'rgba(236,72,153,0.07)'), glow: 'rgba(168,85,247,0.40)', label: '课题智能体' },
  research: { background: soft('rgba(59,130,246,0.12)', 'rgba(14,165,233,0.07)'), glow: 'rgba(59,130,246,0.40)', label: '调研智能体' },
  experiment: { background: soft('rgba(16,185,129,0.12)', 'rgba(20,184,166,0.07)'), glow: 'rgba(16,185,129,0.40)', label: '实验智能体' },
  paper: { background: soft('rgba(245,158,11,0.12)', 'rgba(249,115,22,0.07)'), glow: 'rgba(245,158,11,0.40)', label: '论文智能体' },
  consensus: { background: soft('rgba(20,184,166,0.12)', 'rgba(34,197,94,0.07)'), glow: 'rgba(20,184,166,0.40)', label: '共识检索' },
  lit: { background: soft('rgba(59,130,246,0.12)', 'rgba(14,165,233,0.07)'), glow: 'rgba(59,130,246,0.40)', label: '文献调研' },
  deep: { background: soft('rgba(59,130,246,0.15)', 'rgba(99,102,241,0.10)'), glow: 'rgba(59,130,246,0.45)', label: '深度检索' },
  figure: { background: soft('rgba(244,63,94,0.12)', 'rgba(236,72,153,0.07)'), glow: 'rgba(244,63,94,0.40)', label: '科研绘图' },
  analysis: { background: soft('rgba(99,102,241,0.13)', 'rgba(79,70,229,0.09)'), glow: 'rgba(99,102,241,0.42)', label: '数据分析' },
  flow: { background: soft('rgba(139,92,246,0.13)', 'rgba(99,102,241,0.08)'), glow: 'rgba(139,92,246,0.42)', label: '编排流水线' },
  review: { background: soft('rgba(100,116,139,0.13)', 'rgba(71,85,105,0.10)'), glow: 'rgba(100,116,139,0.40)', label: '独立评审' },
}

export function agentTheme(modeId: AgentModeId | 'workbench', capKey?: string | null): AgentTheme {
  if (capKey && AGENT_THEMES[capKey]) return AGENT_THEMES[capKey]
  return AGENT_THEMES[modeId] ?? AGENT_THEMES.chat
}
