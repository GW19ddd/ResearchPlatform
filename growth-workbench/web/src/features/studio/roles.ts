import type { IconName } from '../../components/Icon'
import type { AgentModeId } from '../agent/agentModes'

/**
 * 工作台「能力入口」：在同一个 AI 工作台里切换不同子智能体工作区。
 *
 * 不新建后端 agent，也不删减旧页面能力；每个能力只负责：
 *  1. 把「想做什么」映射到已有真实路由；
 *  2. 给统一外壳提供该子智能体的目标、流程、产出与建议输入；
 *  3. 让旧页面以“能力工作区”的形式内嵌展示，而不是跳成孤立旧界面。
 */
export type StudioRole = {
  key: string
  label: string
  hint: string
  icon: IconName
  to: string
  modeId: AgentModeId | 'workbench'
  /** true = 能力工作室，侧栏「工具」组也会挂一份 */
  studio?: boolean
  goal: string
  steps: string[]
  deliverable: string
  suggestions: string[]
}

export const STUDIO_ROLES: StudioRole[] = [
  {
    key: 'lit',
    label: '文献调研',
    hint: '检索 → 入库 → 证据表',
    icon: 'book',
    to: '/literature?tab=search',
    modeId: 'research',
    goal: '把研究问题拆成可检索文献，并沉淀成可引用的证据库。',
    steps: ['明确检索问题', '检索并筛选文献', '自动入库去重', '整理证据表'],
    deliverable: '可引用的文献集合与证据表',
    suggestions: ['梳理某个主题的关键文献脉络', '为一个研究问题建立证据表', '找近 3 年的高相关论文'],
  },
  {
    key: 'deep',
    label: '深度检索',
    hint: '带引用的研究报告',
    icon: 'scan',
    to: '/research',
    modeId: 'research',
    goal: '生成可核验、可点开引用的研究综述，而不是泛泛回答。',
    steps: ['改写检索式', 'OpenAlex 真实检索', '去重并入库', '生成带 [n] 引用报告'],
    deliverable: '带引用编号的研究报告',
    suggestions: ['深度检索一个具体研究问题', '输出每个结论都可点击的综述', '比较不同方法的证据强度'],
  },
  {
    key: 'paper',
    label: '论文写作',
    hint: '.tex 编辑与 LaTeX 编译',
    icon: 'quill',
    to: '/studio/paper',
    modeId: 'paper',
    studio: true,
    goal: '把研究内容组织成可编译、可迭代的论文草稿。',
    steps: ['确定论文结构', '撰写 .tex 内容', '配置 LaTeX 编译', '审阅并修订'],
    deliverable: '可编译的论文草稿',
    suggestions: ['先搭论文骨架再填内容', '把实验结果写进 Results', '检查引用和图表编号'],
  },
  {
    key: 'figure',
    label: '科研绘图',
    hint: '图表 spec 实时渲染',
    icon: 'chart',
    to: '/studio/figure',
    modeId: 'workbench',
    studio: true,
    goal: '把数据和结论变成规范、可复现的科研图表。',
    steps: ['描述图表需求', '生成 figure spec', '实时预览渲染', '导出复现图'],
    deliverable: '可复现的科研图表',
    suggestions: ['把一张示意图改成论文风格', '为结果表生成主图', '统一多图配色与字号'],
  },
  {
    key: 'analysis',
    label: '数据分析',
    hint: 'CSV/XLSX 真实 pandas 分析',
    icon: 'sigma',
    to: '/studio/analysis',
    modeId: 'workbench',
    studio: true,
    goal: '用真实 Python 统计把数据表变成结论和图表。',
    steps: ['上传 CSV/XLSX', '选择分析模板', '真实 pandas 计算', '导出表与图'],
    deliverable: '统计结果、表格与图',
    suggestions: ['先做探索性数据分析', '比较两组是否有显著差异', '导出可放进论文的统计表'],
  },
  {
    key: 'exp',
    label: '实验执行',
    hint: 'Agent 对话跑实验',
    icon: 'beaker',
    to: '/experiments',
    modeId: 'experiment',
    goal: '把想法变成可追踪、可复现的实验执行记录。',
    steps: ['一句话建实验', 'Agent 对话执行', '追踪运行状态', '回填实验结论'],
    deliverable: '可复现实验记录',
    suggestions: ['验证一个假设是否成立', '设计并运行一组对比实验', '把实验结果回填给论文'],
  },
  {
    key: 'flow',
    label: '编排流水线',
    hint: '多步 AI 连成画布',
    icon: 'layers',
    to: '/canvas?tab=build',
    modeId: 'workbench',
    goal: '把多步研究任务编排成可复用、可观察的 AI 流水线。',
    steps: ['拆分多步任务', '画布连接节点', '配置技能与输入', '运行并复用流水线'],
    deliverable: '可复用的多步 AI 流水线',
    suggestions: ['把调研→实验→写作串成流程', '让每步都有明确输入输出', '保存一条可复用流水线'],
  },
  {
    key: 'review',
    label: '独立评审',
    hint: '契约 → 四阶段门禁',
    icon: 'clipboardCheck',
    to: '/chat',
    modeId: 'quest',
    goal: '按契约和四阶段门禁审查研究内容，给出明确风险与结论。',
    steps: ['建立评审契约', '执行四阶段门禁', '逐条审阅', '输出风险与建议'],
    deliverable: '结构化独立评审报告',
    suggestions: ['评审一个课题是否值得做', '检查实验设计是否有漏洞', '给出投稿前风险清单'],
  },
]

export const STUDIO_ROLE_BY_KEY = new Map(STUDIO_ROLES.map((r) => [r.key, r]))

export function agentModeIdForCapability(key: string | null): AgentModeId | 'workbench' | null {
  if (!key) return null
  return STUDIO_ROLE_BY_KEY.get(key)?.modeId ?? null
}
