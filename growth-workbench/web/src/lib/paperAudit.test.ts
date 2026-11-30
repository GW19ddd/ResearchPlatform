import { describe, it, expect } from 'vitest'
import {
  auditPaper,
  auditMarkdown,
  extractCites,
  parseBib,
  parseSections,
  textFingerprint,
  type AuditInput,
} from './paperAudit'

const BIB = `
@article{wang2024,
  title = {A Study of {LLM} Agents for Test Repair},
  author = {Wang, Wu and Li, Si},
  journal = {Journal of Software},
  year = {2024},
  doi = {10.1145/1234567.1234568}
}

@misc{dataset2023,
  title = {Reproduction Package},
  year = {2023}
}
`

const TEX = String.raw`
\documentclass{article}
\title{A Draft}
\begin{document}
\begin{abstract}
本文研究智能体在软件故障修复中的行为，并给出可复现的评测流程与对照实验。
\end{abstract}
\keywords{智能体，故障修复}
\section{引言}
大语言模型智能体在自动修复与单元测试生成上的研究进展迅速，但评测口径缺乏统一约束\cite{wang2024,ghost2025}。
\section{方法}
我们将故障分为执行层、数值层与物理层，先定位再修复，并记录修复成功率与诊断正确率。
\section{结果}
在两个公开基准上重复运行五次，随机种子固定，结果表中的数字均可复现\cite{dataset2023}。
\section{结论}
分层归因显著降低了无依据的整体重写。
\end{document}
`

const makeInput = (over?: Partial<AuditInput>): AuditInput => ({
  file: 'draft.tex',
  tex: TEX,
  bib: BIB,
  threshold: 15,
  now: new Date('2026-05-01T10:00:00'),
  ...over,
})

describe('paperAudit · 解析', () => {
  it('BibTeX 支持嵌套花括号与缺字段', () => {
    const entries = parseBib(BIB)
    expect(entries).toHaveLength(2)
    expect(entries[0].title).toBe('A Study of LLM Agents for Test Repair')
    expect(entries[0].doi).toBe('10.1145/1234567.1234568')
    expect(entries[1].author).toBe('')
  })

  it('正文切分包含摘要与四段，且引用键去重', () => {
    const secs = parseSections(TEX)
    expect(secs.map((s) => s.name)).toEqual(['摘要', '关键词', '引言', '方法', '结果', '结论'])
    const cites = extractCites(TEX)
    expect(cites.keys).toEqual(['wang2024', 'ghost2025', 'dataset2023'])
    expect(cites.occurrences).toBe(3)
  })

  it('指纹随正文变化', () => {
    expect(textFingerprint('abc')).not.toBe(textFingerprint('abd'))
  })
})

describe('paperAudit · 查重与引用核验', () => {
  it('逐句比对用户提供的比对材料，并给出对照原文', () => {
    const corpus = [
      {
        name: '旧版引言',
        kind: 'library' as const,
        text: '大语言模型智能体在自动修复与单元测试生成上的研究进展迅速，但评测口径缺乏统一约束。',
      },
    ]
    const a = auditPaper(makeInput({ corpus }))
    expect(a.similarity.available).toBe(true)
    expect(a.similarity.percent).toBeGreaterThan(0)
    expect(a.similarity.matches.length).toBeGreaterThan(0)
    expect(a.similarity.matches[0].source).toBe('旧版引言')
    expect(a.similarity.matches[0].sourceText).toContain('评测口径缺乏统一约束')
    expect(a.score.dimensions.find((d) => d.key === 'originality')?.score).not.toBeNull()
  })

  it('没有比对材料时原创性不参与评分，但引用检查照常工作', () => {
    const a = auditPaper(makeInput())
    expect(a.similarity.available).toBe(false)
    expect(a.similarity.percent).toBeNull()
    expect(a.score.dimensions.find((d) => d.key === 'originality')?.score).toBeNull()
    expect(a.citations.missing).toEqual(['ghost2025'])
    expect(a.citations.unused).toEqual([])
    expect(a.score.integrity).toBe('risk')
    expect(a.score.overall).toBeGreaterThan(0)
    expect(a.score.overall).toBeLessThanOrEqual(100)
  })

  it('检测缺 DOI、缺作者与重复键', () => {
    const bib = BIB + '\n@article{wang2024,\n title={Duplicate Entry},\n author={Wang, Wu},\n year={2022}\n}\n'
    const a = auditPaper(makeInput({ bib }))
    const codes = a.citations.issues.map((i) => i.code)
    expect(codes).toContain('dup-key')
    expect(codes).toContain('no-meta')
    expect(codes).toContain('no-doi')
    expect(a.stats.doiCount).toBe(1)
  })

  it('内部重复句被检出并扣原创性分', () => {
    const tex = TEX.replace(
      '\\section{结论}',
      '\\section{讨论}\n分层归因显著降低了无依据的整体重写。\n\\section{结论}',
    )
    const corpus = [{ name: '对照', kind: 'library' as const, text: '毫不相关的另一段研究内容，用来确认查重不会凭空命中。' }]
    const a = auditPaper(makeInput({ tex, corpus }))
    expect(a.similarity.selfRepeats.length).toBeGreaterThan(0)
    expect(a.similarity.matches.length).toBe(0)
  })

  it('thebibliography 的 \\bibitem 也能核验引用', () => {
    const tex = String.raw`
\documentclass{article}
\section{引言}
这是一个没有任何问题的引用测试段落，引用了一条手工文献\cite{manual2020}。
\begin{thebibliography}{9}
\bibitem{manual2020} 张三. 手工文献示例. 2020.
\end{thebibliography}
`
    const a = auditPaper(makeInput({ tex, bib: '' }))
    expect(a.citations.missing).toEqual([])
    expect(a.stats.bibCount).toBe(1)
    expect(a.citations.entries[0].source).toBe('bibitem')
  })
})

describe('paperAudit · 导出', () => {
  it('Markdown 报告包含分数、查重来源与下一步', () => {
    const corpus = [{ name: '历史稿', kind: 'workspace' as const, text: TEX }]
    const a = auditPaper(makeInput({ corpus }))
    const md = auditMarkdown(a)
    expect(md).toContain('# 论文审查报告：draft.tex')
    expect(md).toContain('## 本地查重')
    expect(md).toContain('## 下一步')
    expect(md).toContain(`${a.score.overall}/100`)
    expect(md).toContain('不联网检索公开数据库')
    expect(md).toContain(a.review.recommendation)
    expect(md).toContain('winnowing')
    expect(md).toContain('评分依据')
  })
})

describe('paperAudit · 工作台数据联动', () => {
  it('winnowing 文档指纹给出最相似的库内文献排序', () => {
    const corpus = [
      {
        name: '文献库：Agentic Repair（摘要）',
        kind: 'literature' as const,
        text: '大语言模型智能体在自动修复与单元测试生成上的研究进展迅速，但评测口径缺乏统一约束。',
        meta: { authors: 'Wang et al.', year: '2024', venue: 'ICSE' },
      },
      { name: '论文流：无关摘要', kind: 'feed' as const, text: 'This paper studies turbulence modeling for compressible flows at high Reynolds numbers.' },
    ]
    const a = auditPaper(makeInput({ corpus }))
    expect(a.similarity.similarDocs.length).toBeGreaterThan(0)
    expect(a.similarity.similarDocs[0].name).toContain('Agentic Repair')
    expect(a.similarity.similarDocs[0].percent).toBeGreaterThan(50)
    expect(a.similarity.similarDocs[0].meta?.year).toBe('2024')
    expect(a.similarity.sources[0].kind).toBe('literature')
  })

  it('按标题/DOI 统计参考文献在工作台文献库中的收录情况', () => {
    const a = auditPaper(
      makeInput({
        libraryRefs: [
          { title: 'A Study of LLM Agents for Test Repair', doi: '10.1145/1234567.1234568' },
          { title: '完全不相关的另一篇文献', doi: '10.1000/xyz' },
        ],
      }),
    )
    expect(a.citations.library).toBeDefined()
    expect(a.citations.library?.total).toBe(2)
    expect(a.citations.library?.matched).toBe(1)
    expect(a.citations.library?.matchedTitles[0]).toContain('LLM Agents')
    expect(a.citations.issues.map((i) => i.code)).toContain('library')
  })

  it('PDF/纯文本：标题行切分、百分号不被截断、[n] 引用可识别', () => {
    const plain = `A Practical Study of Agent Repair

Abstract
本文研究智能体在软件故障修复中的行为，并给出可复现的评测流程与对照实验，准确率提升 12%。

1 Introduction
大语言模型智能体在自动修复上的研究进展迅速，但评测口径缺乏统一约束[1]。

2 Methods
我们将故障分为执行层、数值层与物理层，先定位再修复，并记录修复成功率[2]。

3 Results
在两个公开基准上重复运行五次，随机种子固定，结果表中的数字均可复现[1,2]。

4 Conclusion
分层归因显著降低了无依据的整体重写，但仍需跨模型复现实验。

References
[1] Wang W. A Study of LLM Agents. 2024.
[2] Li S. Reproduction Package. 2023.
`
    const secs = parseSections(plain)
    expect(secs.map((s) => s.name)).toEqual(['摘要', '引言', '方法', '结果', '结论', '参考文献'])
    expect(secs[0].text).toContain('12%')
    const a = auditPaper(makeInput({ tex: plain, bib: '' }))
    expect(a.citations.numericCites).toBe(3)
    expect(a.citations.issues.map((i) => i.code)).toContain('numeric-cites')
    expect(a.review.comments.some((c) => c.text.includes('正文没有引用任何文献'))).toBe(false)
    expect(a.stats.sections).not.toContain('参考文献')
  })
})
