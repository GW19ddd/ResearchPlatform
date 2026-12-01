import { describe, expect, it } from 'vitest'
import { AGENT_MODES, agentModeFromLocation, isAgentRoute } from './agentModes'

describe('AGENT_MODES · 统一智能体工作台模式配置', () => {
  it('每个智能体模式都有唯一 id、展示文案、图标和目标路由', () => {
    const ids = AGENT_MODES.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const mode of AGENT_MODES) {
      expect(mode.id).toBeTruthy()
      expect(mode.label).toBeTruthy()
      expect(mode.description).toBeTruthy()
      expect(mode.to.startsWith('/')).toBe(true)
    }
  })

  it('包含课题、调研、实验、论文、共识和通用对话六个核心智能体', () => {
    expect(AGENT_MODES.map((m) => m.id)).toEqual([
      'chat',
      'quest',
      'research',
      'experiment',
      'paper',
      'consensus',
    ])
  })
})

describe('agentModeFromLocation · 由当前地址识别活跃智能体', () => {
  it('把 /research?agent=chat 识别为通用对话', () => {
    expect(agentModeFromLocation('/research', 'agent=chat')?.id).toBe('chat')
  })

  it('把 /research?agent=research 识别为调研智能体', () => {
    expect(agentModeFromLocation('/research', 'agent=research')?.id).toBe('research')
  })

  it('把 /chat 识别为课题智能体', () => {
    expect(agentModeFromLocation('/chat')?.id).toBe('quest')
  })

  it('把 /experiments 识别为实验智能体', () => {
    expect(agentModeFromLocation('/experiments')?.id).toBe('experiment')
  })

  it('把 /paper 识别为论文智能体', () => {
    expect(agentModeFromLocation('/paper')?.id).toBe('paper')
  })

  it('把 /consensus 识别为共识检索智能体', () => {
    expect(agentModeFromLocation('/consensus')?.id).toBe('consensus')
  })

  it('未知路由返回 undefined，避免把资源页误判为智能体工作区', () => {
    expect(agentModeFromLocation('/literature')).toBeUndefined()
    expect(agentModeFromLocation('/today')).toBeUndefined()
  })
})

describe('isAgentRoute · 判断是否需要渲染统一智能体外套', () => {
  it('仅对智能体工作区路由返回 true', () => {
    expect(isAgentRoute('/research')).toBe(true)
    expect(isAgentRoute('/chat')).toBe(true)
    expect(isAgentRoute('/experiments')).toBe(true)
    expect(isAgentRoute('/paper')).toBe(true)
    expect(isAgentRoute('/consensus')).toBe(true)
  })

  it('首页和资源页不套智能体外套', () => {
    expect(isAgentRoute('/')).toBe(false)
    expect(isAgentRoute('/literature')).toBe(false)
  })
})
