/* 研流演示层 · 核心：数据装载 / 日期平移 / 持久化 / 积分 / 看板计算 */
(function () {
'use strict';
var D = window.__DEMO_DATA__;
if (!D || window.__DEMO_API__) return;
window.__DEMO_API__ = true;

var C = D.canned;

/* ---------------- 日期 ---------------- */
function pad(n) { return (n < 10 ? '0' : '') + n; }
function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function todayStr() { return ymd(new Date()); }
function mondayOf(ds) {
  var d = ds ? new Date(ds + 'T00:00:00') : new Date();
  var wd = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - wd);
  return ymd(d);
}
function nowStr() {
  var d = new Date();
  return ymd(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}
var shiftDays = Math.round(
  (new Date(mondayOf() + 'T00:00:00') - new Date(D.anchor + 'T00:00:00')) / 86400000
);

function shiftStr(s) {
  if (typeof s !== 'string') return s;
  var m = /^(\d{4})-(\d{2})-(\d{2})([T ]\d{2}:\d{2}(?::\d{2})?)?$/.exec(s);
  if (!m) return s;
  var d = new Date(+m[1], +m[2] - 1, +m[3]);
  d.setDate(d.getDate() + shiftDays);
  var out = ymd(d);
  if (m[4]) out += 'T' + s.slice(11);
  // 未来时间（平移后越过当前时刻）压到今天，演示数据不出现“明天做的事”
  if (m[4]) { var now = nowStr(); if (out > now) out = now; }
  else if (out > todayStr()) out = todayStr();
  return out;
}
function shiftAll(x) {
  if (typeof x === 'string') return shiftStr(x);
  if (Array.isArray(x)) { for (var i = 0; i < x.length; i++) x[i] = shiftAll(x[i]); return x; }
  if (x && typeof x === 'object') { for (var k in x) x[k] = shiftAll(x[k]); return x; }
  return x;
}

/* ---------------- 状态与持久化 ---------------- */
var LS_KEY = 'nuwa-demo-db-v3-' + shiftDays;
var tables = null;
try {
  var raw = localStorage.getItem(LS_KEY);
  if (raw) tables = JSON.parse(raw);
} catch (e) { /* ignore */ }
if (!tables) tables = shiftAll(JSON.parse(JSON.stringify(D.tables)));
try {
  for (var li = localStorage.length - 1; li >= 0; li--) {
    var lk = localStorage.key(li);
    if (lk && lk.indexOf('nuwa-demo-db-') === 0 && lk !== LS_KEY) localStorage.removeItem(lk);
  }
} catch (e) { /* ignore */ }

var saveTimer = null;
function persist() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(function () {
    saveTimer = null;
    try { localStorage.setItem(LS_KEY, JSON.stringify(tables)); } catch (e) { /* 配额满就只保留内存态 */ }
  }, 300);
}

function tb(name) { return tables[name] || (tables[name] = []); }
function nextId(name) {
  var mx = 0, t = tb(name);
  for (var i = 0; i < t.length; i++) mx = Math.max(mx, +t[i].id || 0);
  return mx + 1;
}
function findById(name, id) {
  var t = tb(name);
  for (var i = 0; i < t.length; i++) if (+t[i].id === +id) return t[i];
  return null;
}
function clone(x) { return JSON.parse(JSON.stringify(x)); }
function num(x) { var v = parseFloat(x); return isNaN(v) ? 0 : v; }
function qs(q, k) { var v = q.get(k); return v === null ? '' : v; }
function qn(q, k, d) { var v = q.get(k); if (v === null || v === '') return d; var n = parseInt(v, 10); return isNaN(n) ? d : n; }

/* ---------------- 积分核心 ---------------- */
var DEFAULT_RULES = {
  weekly_outcome_done: 100, task_done: 10, daily_checkin: 5, weekly_review: 30,
  paper_stage_advance: 50, idea_validated: 40, paper_read_done: 20, experiment_done: 60,
  weekly_outcome_missed: -60, bet_lost: -100, no_checkin_3days: -30, weekly_net_floor: -100,
};
function getRules() {
  var r = {}, k;
  for (k in DEFAULT_RULES) r[k] = DEFAULT_RULES[k];
  tb('settings').forEach(function (s) {
    if (s.key && s.key.indexOf('rule:') === 0) {
      var v = parseInt(s.value, 10);
      if (!isNaN(v)) r[s.key.slice(5)] = v;
    }
  });
  return r;
}
function balance() {
  return tb('points_ledger').reduce(function (a, r) { return a + num(r.delta); }, 0);
}
function weekNet(ws) {
  ws = ws || mondayOf();
  return tb('points_ledger').reduce(function (a, r) {
    return (r.created_at || '') >= ws ? a + num(r.delta) : a;
  }, 0);
}
function award(delta, reason, refType, refId) {
  var applied = delta;
  if (delta < 0) {
    var floor = getRules().weekly_net_floor, cur = weekNet();
    if (cur <= floor) return { applied: 0, reason: reason, clamped: true };
    applied = Math.min(Math.max(floor - cur, delta), 0);
  }
  if (applied === 0) return { applied: 0, reason: reason, clamped: true };
  tb('points_ledger').push({
    id: nextId('points_ledger'), delta: applied, reason: reason,
    ref_type: refType || null, ref_id: refId || null, created_at: nowStr(),
  });
  persist();
  return { applied: applied, reason: reason, clamped: applied !== delta };
}
function earn(ruleKey, reason, refType, refId) {
  return award(+getRules()[ruleKey] || 0, reason || ruleKey, refType, refId);
}
function earnOnTransition(before, after, field, target, ruleKey, reason, refType, refId) {
  if (!after || after[field] !== target) return null;
  if (before && before[field] === target) return null;
  return earn(ruleKey, reason, refType, refId);
}

/* ---------------- 通用 CRUD ---------------- */
function patchRow(name, id, body, allowed, transform) {
  var row = findById(name, id);
  if (!row) return null;
  var before = clone(row), changed = false;
  for (var k in body) {
    if (allowed[k] && body[k] !== undefined) { row[k] = body[k]; changed = true; }
  }
  if (transform) transform(row, before, body);
  if (changed) persist();
  return { before: before, after: row };
}
function insertRow(name, row) {
  row.id = nextId(name);
  tb(name).push(row);
  persist();
  return row;
}
function removeRow(name, id) {
  var t = tb(name), i = t.findIndex(function (r) { return +r.id === +id; });
  if (i >= 0) { t.splice(i, 1); persist(); return true; }
  return false;
}
function daysSince(ts) {
  if (!ts) return 0;
  var d = new Date(String(ts).replace(' ', 'T'));
  if (isNaN(d.getTime())) return 0;
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000));
}

/* ---------------- 看板与活跃度（对齐后端算法） ---------------- */
function paperStagesWithDays() {
  return tb('paper_stages')
    .slice().sort(function (a, b) { return (a.sort_order - b.sort_order) || (a.id - b.id); })
    .map(function (s) {
      var o = clone(s);
      o.stuck_days = o.status === 'blocked' ? daysSince(o.updated_at) : 0;
      return o;
    });
}
// 演示数据里唯一阻塞阶段压到“近几天刚卡住”，看板告警更真实
(function freshenBlocked() {
  tb('paper_stages').forEach(function (s) {
    if (s.status === 'blocked' && daysSince(s.updated_at) > 6) {
      var d = new Date(); d.setDate(d.getDate() - 4);
      s.updated_at = ymd(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    }
  });
})();

function dashboardData() {
  var stages = paperStagesWithDays();
  var blocked = stages.filter(function (s) { return s.status === 'blocked'; });
  var current = blocked.length ? blocked[0] : (stages.filter(function (s) { return s.status === 'doing'; })[0] || null);
  var sections = tb('paper_sections');
  var words = sections.reduce(function (a, s) { return a + num(s.word_count); }, 0);
  var target = sections.reduce(function (a, s) { return a + num(s.target_words); }, 0);
  var since = ymd(new Date(Date.now() - 13 * 86400000));
  var checkins = tb('daily_checkins').filter(function (c) { return c.date >= since; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  var today = todayStr();
  var openNotes = tb('advisor_notes').filter(function (n) { return n.status === 'open'; });
  var overdue = openNotes.filter(function (n) { return n.due_date && n.due_date < today; });
  function stat(name, field) {
    var m = {};
    tb(name).forEach(function (r) { var v = r[field] || ''; m[v] = (m[v] || 0) + 1; });
    return m;
  }
  var doneStages = stages.filter(function (s) { return s.status === 'done'; }).length;
  return {
    points: { balance: balance(), week_net: weekNet(), floor: +getRules().weekly_net_floor },
    paper: {
      current: current, blocked: blocked,
      progress: stages.length ? Math.round((doneStages / stages.length) * 100) : 0,
      words: words, target_words: target,
      word_progress: target ? Math.round((words / target) * 100) : 0,
    },
    ideas: stat('ideas', 'status'),
    literature: stat('literature', 'status'),
    experiments: stat('experiments', 'status'),
    checkin_today: tb('daily_checkins').some(function (c) { return c.date === today; }),
    checkins: checkins,
    commitments: { open: openNotes.length, overdue: overdue.length, items: overdue },
    open_bets: tb('bets').filter(function (b) { return b.status === 'open'; }).length,
    open_tasks: tb('tasks').filter(function (t) { return t.status === 'todo'; }).length,
  };
}

function heatmapData(days) {
  days = Math.max(28, Math.min(730, days || 365));
  var start = ymd(new Date(Date.now() - (days - 1) * 86400000));
  var today = todayStr();
  var buckets = {};
  function bump(ts, kind, label, seen) {
    if (!ts) return;
    var d = String(ts).slice(0, 10);
    if (d < start || d > today) return;
    var key = kind + '|' + d + '|' + label;
    if (seen[key]) return;
    seen[key] = true;
    var b = buckets[d] || (buckets[d] = { date: d, total: 0, kinds: {}, labels: [] });
    b.total += 1;
    b.kinds[kind] = (b.kinds[kind] || 0) + 1;
    if (label && b.labels.length < 6) b.labels.push(kind + '·' + label);
  }
  function scan(name, tsF, ts2F, labelF, kind) {
    var seen = {};
    tb(name).forEach(function (r) {
      var label = String(labelF(r) || '');
      bump(tsF(r), kind, label, seen);
      if (ts2F) bump(ts2F(r), kind, label, seen);
    });
  }
  scan('literature', function (r) { return r.created_at; }, function (r) { return r.updated_at; }, function (r) { return r.title; }, '文献');
  scan('ideas', function (r) { return r.created_at; }, function (r) { return r.updated_at; }, function (r) { return r.title; }, '创新点');
  scan('experiments', function (r) { return r.created_at; }, function (r) { return r.updated_at; }, function (r) { return r.name; }, '实验');
  scan('lit_notes', function (r) { return r.created_at; }, function (r) { return r.updated_at; }, function (r) { return r.section; }, '笔记');
  scan('canvas_node_outputs', function (r) { return r.created_at; }, null, function (r) { return r.node_key; }, '画布');
  scan('chat_messages', function (r) { return r.created_at; }, null, function (r) { return String(r.content || '').slice(0, 40); }, '对话');
  scan('points_ledger', function (r) { return r.created_at; }, null, function (r) { return r.reason; }, '积分');
  scan('advisor_notes', function (r) { return r.date; }, null, function (r) { return r.scene; }, '组会');
  var seenC = {};
  tb('daily_checkins').forEach(function (r) { bump(r.date, '打卡', '每日打卡', seenC); });

  var active = {};
  for (var dk in buckets) if (buckets[dk].total > 0) active[dk] = true;
  var cursor = new Date();
  if (!active[ymd(cursor)]) cursor.setDate(cursor.getDate() - 1);
  var cur = 0;
  while (active[ymd(cursor)]) { cur += 1; cursor.setDate(cursor.getDate() - 1); }
  var keys = Object.keys(active).sort(), best = 0, run = 0, prev = null;
  keys.forEach(function (ds) {
    var dd = new Date(ds + 'T00:00:00');
    run = (prev && Math.round((dd - prev) / 86400000) === 1) ? run + 1 : 1;
    if (run > best) best = run;
    prev = dd;
  });
  var startAligned = new Date(Date.now() - (days - 1) * 86400000);
  startAligned.setDate(startAligned.getDate() - ((startAligned.getDay() + 1) % 7));
  var series = [], c2 = new Date(startAligned), t2 = new Date();
  var today0 = new Date(t2.getFullYear(), t2.getMonth(), t2.getDate());
  while (c2 <= today0) {
    var ds2 = ymd(c2), b2 = buckets[ds2];
    series.push({
      date: ds2, count: b2 ? b2.total : 0,
      kinds: b2 ? b2.kinds : {}, labels: b2 ? b2.labels : [],
    });
    c2.setDate(c2.getDate() + 1);
  }
  return {
    days: series, start: series[0].date, end: todayStr(),
    total: series.reduce(function (a, x) { return a + x.count; }, 0),
    active_days: Object.keys(active).length,
    streak: cur, best_streak: best,
    max: series.reduce(function (a, x) { return Math.max(a, x.count); }, 0),
  };
}

/* 记录一下共享工具，供后续片段使用 */
var core = window.__DEMO_CORE__ = {
  C: C, tb: tb, clone: clone, num: num, qs: qs, qn: qn, pad: pad, ymd: ymd,
  todayStr: todayStr, nowStr: nowStr, mondayOf: mondayOf, shiftDays: shiftDays,
  persist: persist, nextId: nextId, findById: findById, insertRow: insertRow,
  patchRow: patchRow, removeRow: removeRow, daysSince: daysSince,
  getRules: getRules, balance: balance, weekNet: weekNet, award: award, earn: earn,
  earnOnTransition: earnOnTransition, paperStagesWithDays: paperStagesWithDays,
  dashboardData: dashboardData, heatmapData: heatmapData,
};
/* 研流演示层 · 演示 AI 内容与 SSE 流 */

function aiMeta(text, extra) {
  var out = text || '';
  var o = {
    ok: true, error: null, provider: '演示模型', model: 'offline-demo',
    tokens_in: 620 + (out.length % 420), tokens_out: Math.min(2400, 80 + out.length),
  };
  if (extra) for (var k in extra) o[k] = extra[k];
  return o;
}

function dataSnapshotLine() {
  var ideas = tb('ideas').length, lits = tb('literature').length, exps = tb('experiments').length;
  var stages = tb('paper_stages'), cur = null;
  for (var i = 0; i < stages.length; i++) {
    if (stages[i].status === 'blocked') { cur = stages[i]; break; }
  }
  if (!cur) for (var j = 0; j < stages.length; j++) if (stages[j].status === 'doing') { cur = stages[j]; break; }
  var s = '当前工作台：' + ideas + ' 个创新点、' + lits + ' 篇文献、' + exps + ' 个实验。';
  if (cur) s += '论文主线卡在「' + cur.name + '」' + (cur.blocker ? '（' + String(cur.blocker).slice(0, 40) + '…）' : '') + '。';
  return s;
}

/* ---------------- 结构化演示内容 ---------------- */

function brainstormCandidates(direction) {
  var d = direction || '当前方向';
  return [
    {
      title: '把「失败样例」升级为一等公民的评测协议',
      one_liner: '围绕 ' + d + ' 构建只收「修复前失败、修复后通过」的联合条件评测，作为筛选与汇报的统一口径。',
      direction: d, novelty: 4, feasibility: 4, impact: 4, effort: 3,
      notes: '与覆盖率代理指标正面切割，适合作为方法部分第一条主张。',
      category: '实验复盘',
    },
    {
      title: '面向 ' + d + ' 的分层错误归因提示',
      one_liner: '先把错误分成执行 / 数值 / 物理三层再让模型动手修，用分层诊断替代一步到位改代码。',
      direction: d, novelty: 4, feasibility: 5, impact: 3, effort: 2,
      notes: '实现成本低，先跑一个小规模对照就能验证方向。',
      category: '方法讨论',
    },
    {
      title: '抗 flaky 的信号清洗流程',
      one_liner: '在 ' + d + ' 的流程里插入稳定性过滤与重复采样，降低复现信号被偶发抖动污染的比例。',
      direction: d, novelty: 3, feasibility: 4, impact: 3, effort: 3,
      notes: '偏工程但审稿人一定会问，建议作为附录级贡献。',
      category: '方法讨论',
    },
  ];
}

function reviewText(title) {
  return '【演示评审 · ' + (title || '创新点') + '】\n\n' +
    '1. 亮点\n' +
    '- 问题切口具体，评测条件（失败→通过）可操作、可复现。\n' +
    '- 与既有工作的边界清楚：不做又一个覆盖率刷榜器。\n\n' +
    '2. 风险\n' +
    '- flaky 测试会污染「修复前失败」信号，需要单独做稳定性过滤。\n' +
    '- 基准规模偏小，结论外推需要至少补一组跨项目抽样。\n\n' +
    '3. 下一步建议\n' +
    '- 先跑 A/B：同一批样例下，覆盖率筛选 vs 联合条件筛选的缺陷检出对比。\n' +
    '- 把失败归因写成一张对比表，作为方法部分的前置证据。';
}

function keywordsText() {
  return '### 检索关键词建议\n\n' +
    '- LLM unit test generation / test oracle problem\n' +
    '- mutation-based test generation, pseudo-tested methods\n' +
    '- benchmark, defect reproduction, flaky test filtering\n' +
    '- code repair evaluation, diagnosis correctness\n\n' +
    '### 组合检索式\n\n' +
    '1. ("unit test generation" OR "test generation") AND (LLM OR "large language model")\n' +
    '2. (pseudo-tested OR "effective test") AND (mutation OR defect)\n' +
    '3. ("test oracle" OR "assertion generation") AND benchmark\n\n' +
    '> 演示环境不联网检索：以上为离线示例，配置 OpenAlex 后可跑真实检索。';
}

function digestSections(lit) {
  var title = lit && lit.title ? lit.title : '这篇文献';
  return [
    { heading: '一句话贡献', body: '围绕「' + title.slice(0, 46) + '」给出了一套可复用的评测与归因框架，核心是把评价对象从代理指标换成了可观察的失败现象。' },
    { heading: '方法要点', body: '1) 构造带标注的失败样例集；2) 用联合条件（修复前失败 / 修复后通过）做筛选；3) 对失败类型做分层归因，指导下一步修复策略。' },
    { heading: '证据与数据', body: '在演示基准上，联合条件筛选比覆盖率筛选的缺陷检出率更高，但样例规模有限，跨项目外推仍需补实验（演示摘要，非原文数据）。' },
    { heading: '可借鉴点', body: '把「评测口径」本身作为方法贡献来写；失败归因表可以直接复用为论文的对比表模板。' },
    { heading: '局限（作者自述）', body: '依赖高质量失败标注；对 flaky 信号的鲁棒性未系统评估。' },
  ];
}

function digestNotes(lit, sections) {
  var out = [], i;
  for (i = 0; i < sections.length; i++) {
    out.push({
      id: nextId('lit_notes'), literature_id: lit.id, section: sections[i].heading,
      content: sections[i].body, sort_order: i, source: 'ai',
      created_at: nowStr(), updated_at: nowStr(),
    });
  }
  return out;
}

function expandFor(lit) {
  // 找几篇“相关”文献建边：优先同年/同 venue，退化到最近的几篇
  var pool = tb('literature').filter(function (r) { return r.id !== lit.id; });
  pool.sort(function (a, b) {
    var sa = (a.venue === lit.venue ? 2 : 0) + (a.year === lit.year ? 1 : 0);
    var sb = (b.venue === lit.venue ? 2 : 0) + (b.year === lit.year ? 1 : 0);
    return sb - sa;
  });
  var picks = pool.slice(0, 4);
  var edges = tb('lit_edges'), created = 0;
  picks.forEach(function (p) {
    var exists = edges.some(function (e) {
      return (e.source_id === lit.id && e.target_id === p.id) || (e.source_id === p.id && e.target_id === lit.id);
    });
    if (!exists) {
      edges.push({ id: nextId('lit_edges'), source_id: lit.id, target_id: p.id, edge_type: 'related', created_at: nowStr() });
      created += 1;
    }
  });
  persist();
  return { created: created, new_edges: created, edges: created, pruned: 0 };
}

function painpointItems(lit, focus) {
  var base = String((lit && lit.title) || '该文献').slice(0, 30);
  return [
    {
      content: '评测依赖代理指标：' + base + ' 一类工作用覆盖率近似「测试有效性」，在真实缺陷维度上存在系统性高估。',
      evidence: '演示证据：同一批样例下覆盖率提升与缺陷检出并不同步（见示例对比表）。',
      direction: focus || '把评测口径换成可观察的失败现象',
      status: 'new', literature_id: lit.id, created_at: nowStr(),
    },
    {
      content: '失败信号无过滤：' + base + ' 的流水线未处理 flaky 测试，复现结论容易被偶发抖动污染。',
      evidence: '演示证据：重复运行中少量样例结果漂移，未做稳定性过滤时结论不可复现。',
      direction: '插入稳定性过滤与重复采样',
      status: 'new', literature_id: lit.id, created_at: nowStr(),
    },
  ];
}

function chartSpecFor(expId) {
  var results = tb('exp_results').filter(function (r) { return +r.experiment_id === +expId; });
  if (!results.length) return { type: 'none', reason: '还没有录制结果记录，先补数据再画图。' };
  var cats = [], byMethod = {}, mKeys = [];
  results.forEach(function (r) {
    if (cats.indexOf(r.case_name) < 0) cats.push(r.case_name);
    var m = r.method || '未标注方法';
    if (!byMethod[m]) { byMethod[m] = {}; mKeys.push(m); }
  });
  var series = mKeys.map(function (m) {
    return {
      name: m,
      values: cats.map(function (c) {
        var rows = results.filter(function (r) { return r.case_name === c && (r.method || '未标注方法') === m; });
        if (!rows.length) return 0;
        var s = rows.reduce(function (a, r) { return a + num(r.success); }, 0);
        return Math.round((s / rows.length) * 1000) / 10;
      }),
    };
  });
  return { type: 'bar', title: '各方法在各故障样例上的成功率（%）', categories: cats, series: series, y_label: '成功率（%）', x_label: '故障样例' };
}

function auditFindings() {
  return {
    note: '审查只对结果记录与运行溯源负责；以下为演示审查输出。',
    findings: [
      {
        level: 'warn', check: 'stats',
        title: '部分方法样本量不足，均值对比需谨慎',
        evidence: 'F2 用例上 CoverUp 仅 1 次运行记录，Agent(Ours) 3 次；建议补齐重复次数后再比较均值。',
      },
      {
        level: 'ok', check: 'traceability',
        title: '运行记录与结果记录可对应',
        evidence: 'demo-run-1 / demo-run-2 两条运行均登记了命令、环境与耗时，结果行可回溯到运行。',
      },
      {
        level: 'warn', check: 'integrity',
        title: '存在占位结果行',
        evidence: '部分结果 notes 标注 «演示占位数据，非实测»，汇报前请替换为真实跑批数据。',
      },
    ],
  };
}

function expAnalysisText(exp) {
  return '### 结果解读（演示）\n\n' +
    '1. 联合条件（修复前失败 / 修复后通过）在 3 类边界故障上稳定优于覆盖率筛选，与假设一致。\n' +
    '2. Agent(Ours) 的 diagnosis_correct 领先明显，但 repair_success 领先有限——说明分层归因先解决的是「知道问题在哪」，修复动作本身还需要提示词层面的收紧。\n' +
    '3. 建议把 turns 作为效率维度单独汇报：平均 3 轮以内完成归因是可写进论文的数字。\n\n' +
    '**下一步**：补 F2 的重复次数、把失败归因整理成对比表（对应论文 Experiments 章节素材）。';
}

function designReviewText(exp) {
  return '### 设计评审（演示）\n\n' +
    '- 假设可检验性：✅ 「联合条件优于覆盖率筛选」可以单变量验证，设计成立。\n' +
    '- 变量控制：⚠️ 各方法运行次数不一致，比较均值前需对齐重复次数。\n' +
    '- 评测泄漏：✅ 样例集与训练/提示构造无交集（当前示例数据）。\n' +
    '- 外部效度：⚠️ 仅 3 类故障，结论需标注适用范围。\n\n' +
    '**结论**：设计可执行；建议补齐重复次数与 flaky 过滤后开跑全量。';
}

function failuresText() {
  return '### 失败模式归纳（演示）\n\n' +
    '1. 执行层失败：字典/边界语法错误占多数，模型倾向直接改关键字而忽略版本差异 —— 建议先注入版本上下文。\n' +
    '2. 数值层失败：收敛残差超标但语法正确，模型常误判为「已经修好」—— 需要把残差日志作为一等输入。\n' +
    '3. 物理层失败：边界条件与物理意图冲突，修复成功率最低 —— 适合给出「先停止修复、交给人」的决策点。\n\n' +
    '**写作提示**：这三层可以直接作为论文 failure taxonomy 的骨架。';
}

function stageUnblockText(stage) {
  return '### 解锁方案 · ' + stage.name + '（演示）\n\n' +
    '**卡点定性**：混合型 —— 40% 没数据（对比表缺一组消融）、40% 没想清（失败归因的叙述主线未定）、20% 不敢下手。\n\n' +
    '**三条出路**\n' +
    '1. 先写最烂的一版归因表（1.5h，低风险）：把已有 12 条结果先填进表格，空缺处标「待补」。\n' +
    '2. 补一组最小消融（3h，中风险）：固定 prompt，只改是否给分层提示，跑 2 个方法 × 3 故障。\n' +
    '3. 降级处理（0.5h，低风险）：把「完整归因」降级为「现象清单 + 两类典型」，满足章节先行推进。\n\n' +
    '**推荐**：先做 1 再做 2 —— 表格驱动补数据，避免盲目跑批。\n\n' +
    '**今天下午的 15 分钟动作**：打开结果记录页，新建「失败归因对比表」的 6 行骨架，填第一行。';
}

function stageDiagnoseText(stage) {
  return '### 卡点诊断 · ' + stage.name + '（演示）\n\n' +
    '1. **定性**：本质是「没想清楚」为主（约 6 成），叠加「没数据」（4 成）。判断依据：卡点描述里出现两次「站不住脚的解释」，说明缺的是叙事主线而不是实验量。\n' +
    '2. **对症打法**：没想清 → 先写最烂的一版解释，48 小时内不许改；没数据 → 只补能证伪主线的那个最小实验。\n' +
    '3. **伪装检查**：这个卡点可能在替「结果本身不够漂亮」背锅 —— 检查是否在等待一个不存在的完美结果。\n' +
    '4. **15 分钟动作**：把「能站住的解释」这句话改写成一个可证伪的句子，写进章节卡片。';
}

function outlineText(sec) {
  return '### 章节提纲 · ' + sec.name + '（演示）\n\n' +
    '1. **小节骨架**\n' +
    '   - 动机段：痛点—现状—缺口，三句话收口到本研究。\n' +
    '   - 设计段：评测口径 + 分层归因，各配一张真实对比表。\n' +
    '   - 结果段：联合条件 vs 覆盖率筛选的主对比（引用真实跑批）。\n' +
    '   - 讨论段：适用边界与 flaky 过滤（待补）。\n\n' +
    '2. **素材对应**：主对比用 demo-run-1/2 的结果行；失败归因用 F1 三方法对比。\n' +
    '3. **开篇两句草稿**：「单元测试生成的质量评价长期依赖覆盖率等代理指标，而代理指标与真实缺陷检出之间存在系统性落差。本文把评测对象换成可观察的失败现象……」\n' +
    '4. **边界**：方法细节归 Methods，本节只留一句指针。';
}

function advisorDraftText(scene, note) {
  return '### 话术草稿 · ' + (scene || '周报') + '（演示）\n\n' +
    '**开场**：老师好，占用您三分钟同步一下本周进展。\n\n' +
    '**进展**：' + dataSnapshotLine() + '\n\n' +
    '**卡点**：论文「数据整理与图表」卡在失败归因上，根因是缺一组能站住的对照，已拆出明天可完成的 15 分钟动作。\n\n' +
    '**请求**：希望您帮忙确认——归因表按「执行/数值/物理」三层来写是否和您预期一致？\n\n' +
    '**收尾**：下周一把对比表初版发您过目。';
}

function biweeklyText() {
  var checkins = tb('daily_checkins').length, litsDone = tb('literature').filter(function (r) { return r.status === 'done'; }).length;
  return '# 近两周组会汇报（演示）\n\n' +
    '## 一、这两周做了什么\n' +
    '- 完成 ' + checkins + ' 天打卡记录，' + litsDone + ' 篇文献已读到「完成」状态。\n' +
    '- F1 消融实验跑通 2 轮（demo-run-1/2），已落 12 条结果记录。\n' +
    '- 论文 Experiments 章节完成大纲，待补 1200 字。\n\n' +
    '## 二、没做成什么 + 原因\n' +
    '- 对比表未完成：等待重复次数补齐，避免均值不可比。\n' +
    '- Experiments 字数未达标：归因主线未定，写了会返工。\n\n' +
    '## 三、当前卡点与需要的帮助\n' +
    '- 卡点：失败归因表的三层分类是否与您的预期一致。\n' +
    '- 需要：一个明确的「可以」或「调整方向」的决策。\n\n' +
    '## 四、未来两周计划\n' +
    '1. 补齐对比表并通过结果审查（无 error 级发现）。\n' +
    '2. Experiments 补到 1200 字。\n' +
    '3. 向导师同步一次阶段性结论。\n\n' +
    '## 五、给导师的一句话开场白\n' +
    '「这两周把 F1 的失败归因做成了表格，想请您确认三层分类是否成立。」';
}

function shortTitle(s, n) {
  s = String(s || '');
  n = n || 44;
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/* ---------------- 执行轨迹（借鉴 agent harness 的工具调用视图） ---------------- */

function traceTerms(text) {
  var s = String(text || '').toLowerCase();
  var stop = '的了和与在把这是个我们我你您请帮如何怎么什么一下哪些可以需要文献实验论文创新点计划研究进行对于以及还是就是不要没有目前当前';
  var seen = {};
  var out = [];
  (s.match(/[a-z][a-z0-9+.#-]{2,}/g) || []).forEach(function (w) {
    if (w.length >= 3 && !seen[w]) { seen[w] = 1; out.push(w); }
  });
  (s.match(/[\u4e00-\u9fa5]{2,}/g) || []).forEach(function (seg) {
    for (var i = 0; i + 2 <= seg.length; i++) {
      var bg = seg.slice(i, i + 2);
      if (stop.indexOf(bg[0]) < 0 && stop.indexOf(bg[1]) < 0 && !seen[bg]) { seen[bg] = 1; out.push(bg); }
    }
  });
  return out.slice(0, 12);
}

function traceLiteratureHits(text, limit) {
  var allTerms = traceTerms(text);
  var rows = tb('literature');
  var hays = rows.map(function (r) {
    return (String(r.title || '') + ' ' + String(r.abstract || '') + ' ' + String(r.notes || '')).toLowerCase();
  });
  /* 按文档频率筛词：没命中的词不进关键词，命中过半语料的词也不具备区分度 */
  var df = {};
  allTerms.forEach(function (term) {
    var n = 0;
    hays.forEach(function (hay) { if (hay.indexOf(term) >= 0) n++; });
    df[term] = n;
  });
  var terms = allTerms.filter(function (term) { return df[term] > 0 && df[term] <= Math.ceil(hays.length / 2); });
  var scored = [];
  rows.forEach(function (r, idx) {
    var hits = 0;
    terms.forEach(function (term) { if (hays[idx].indexOf(term) >= 0) hits++; });
    if (hits >= 2) scored.push({ row: r, hits: hits });
  });
  scored.sort(function (a, b) { return b.hits - a.hits; });
  return { terms: terms.slice(0, 8), total: scored.length, top: scored.slice(0, limit || 3) };
}

/** 与 chatReplyText 同源的只读步骤：每一步都对应真实表与真实计数 */
function chatTrace(userText) {
  var t = String(userText || '').trim();
  var steps = [];
  var lits = tb('literature').length, ideas = tb('ideas').length, exps = tb('experiments').length;
  steps.push({
    tool: 'workspace.context', title: '读取工作台上下文', status: 'ok',
    summary: '文献 ' + lits + ' 篇 · 创新点 ' + ideas + ' 个 · 实验 ' + exps + ' 个',
    input: 'context: ideas, literature, experiments, paper, plan',
    output: dataSnapshotLine(),
  });
  if (/文献|literature|综述|survey|相关工作|检索|读/i.test(t)) {
    var hits = traceLiteratureHits(t, 3);
    var names = hits.top.map(function (h, i) { return (i + 1) + '. ' + shortTitle(h.row.title, 40); }).join('\n');
    steps.push({
      tool: 'literature.search', title: '检索文献库', status: 'ok',
      summary: hits.total ? '命中 ' + hits.total + ' 篇 · ' + hits.terms.slice(0, 4).join('/') : (hits.terms.length ? '关键词重合不足 2 个，改用评分排序' : '未命中关键词，改用评分排序'),
      input: hits.terms.length ? 'terms: ' + hits.terms.join(', ') : '（无显式关键词）',
      output: names || litHighlights(3),
    });
    steps.push({
      tool: 'literature.matrix', title: '读取对比矩阵', status: 'ok',
      summary: tb('lit_matrix').length + ' 个矩阵维度',
      input: 'GET /literature/matrix', output: '维度 ' + tb('lit_matrix').length + ' 条',
    });
  }
  if (/创新点|idea/i.test(t)) {
    var ranked = tb('ideas').slice().sort(function (a, b) {
      return (num(b.novelty) + num(b.impact)) - (num(a.novelty) + num(a.impact));
    });
    steps.push({
      tool: 'ideas.rank', title: '按新颖性 × 影响排序创新点', status: 'ok',
      summary: ranked.length + ' 个创新点参与排序',
      input: 'sort: novelty + impact desc', output: ranked.slice(0, 3).map(function (x, i) { return (i + 1) + '. ' + x.title; }).join('\n'),
    });
  }
  if (/实验|experiment|跑批|复现/i.test(t)) {
    var en = expNumbers();
    steps.push({
      tool: 'experiments.read', title: '读取实验与结果记录', status: 'ok',
      summary: en.exps + ' 个实验 · ' + en.runs + ' 条结果 · 完成 ' + en.done,
      input: 'GET /experiments, /experiments/results', output: '实验 ' + en.exps + ' · 结果 ' + en.runs + ' · 完成 ' + en.done,
    });
  }
  if (/论文|稿|写作|投稿|审稿|卡点/i.test(t)) {
    var stages = tb('paper_stages');
    var blocked = stages.filter(function (s) { return s.status === 'blocked'; })[0];
    steps.push({
      tool: 'paper.progress', title: '检查论文流水线', status: blocked ? 'warn' : 'ok',
      summary: stages.length + ' 个阶段' + (blocked ? ' · 卡在「' + blocked.name + '」' : ''),
      input: 'GET /paper/stages', output: stages.map(function (s) { return s.name + ':' + s.status; }).join(' · ') || '（无阶段数据）',
    });
  }
  if (/计划|这周|下周|安排|待办|todo/i.test(t)) {
    var todo = tb('tasks').filter(function (x) { return x.status === 'todo'; });
    steps.push({
      tool: 'plan.tasks', title: '读取近期任务', status: 'ok',
      summary: todo.length + ' 项待办',
      input: 'GET /tasks?status=todo', output: openTasks(3) || '（没有待办）',
    });
  }
  return steps;
}

function litHighlights(n) {
  var rows = tb('literature').slice().sort(function (a, b) {
    return (num(b.rating) || 0) - (num(a.rating) || 0) ||
      (num(b.cited_by_count) || 0) - (num(a.cited_by_count) || 0);
  });
  return rows.slice(0, n || 3).map(function (x, i) {
    return (i + 1) + '. ' + shortTitle(x.title, 46) + '（' + (x.status || '待读') + '）';
  }).join('\n');
}

function openTasks(n) {
  var rows = tb('tasks').filter(function (t) { return t.status === 'todo'; });
  rows.sort(function (a, b) { return String(a.due_date || '9999') < String(b.due_date || '9999') ? -1 : 1; });
  return rows.slice(0, n || 3).map(function (x, i) { return (i + 1) + '. ' + shortTitle(x.title, 40); }).join('\n');
}

function expNumbers() {
  var exps = tb('experiments').length;
  var runs = tb('exp_results').length;
  var done = tb('experiments').filter(function (e) { return e.status === 'done' || e.status === '完成'; }).length;
  return { exps: exps, runs: runs, done: done };
}

function chatReplyText(userText) {
  var t = String(userText || '').trim();
  var head = '（演示模式回答）';
  if (!t || /^(你好|您好|hi|hello|嗨|在吗|早上好|下午好|晚上好)/i.test(t)) {
    return head + '\n\n我是研流智能体：回答都基于你工作台里的真实记录，不只给通用建议。\n\n' +
      '- **文献**：按矩阵找空白、把局限提炼成可验证假设；\n' +
      '- **实验**：读结果记录，指出可比性与复现问题；\n' +
      '- **论文**：盯七阶段流水线，把卡点拆成下一步动作；\n' +
      '- **计划与积分**：把任务拆小，并说明每步的产出与判据。\n\n' +
      '当前状态：' + dataSnapshotLine() + '\n\n' +
      '直接说你要推进的事，例如「把文献缺口变成一个实验」「这周先做什么」「论文卡点怎么拆」。';
  }
  if (/创新点|idea/i.test(t)) {
    var ideas = tb('ideas').slice().sort(function (a, b) {
      return (num(b.novelty) + num(b.impact)) - (num(a.novelty) + num(a.impact));
    });
    var top = ideas[0];
    var lines = ideas.slice(0, 3).map(function (x, i) {
      return (i + 1) + '. **' + x.title + '**（新' + x.novelty + '/可' + x.feasibility + '/影' + x.impact + '，状态 ' + x.status + '）' + (x.one_liner ? '：' + x.one_liner : '');
    }).join('\n');
    return head + '\n\n' + dataSnapshotLine() + '\n\n按「新颖性 × 影响」排序，值得先做的是：\n\n' + lines +
      '\n\n**建议**：' + (top ? '先做「' + top.title + '」——' : '') + '它的评测条件可观察、可复现，能直接复用现有实验的结果记录。' +
      '\n\n**下一步**：把它转为实验，第一轮只跑 2 方法 × 3 故障的最小对照；出结果后我再帮你判断是否值得扩样本。';
  }
  if (/实验|experiment|跑批|复现/i.test(t)) {
    var en = expNumbers();
    return head + '\n\n' + dataSnapshotLine() + '\n\n' +
      '实验侧盘点：' + en.exps + ' 个实验、' + en.runs + ' 条结果记录，其中完成态 ' + en.done + ' 个。\n\n' +
      '两个优先动作：\n\n' +
      '1. **对齐重复次数**：各方法运行次数不一致（1–3 次），均值不可比；先补到 3 次再出对比表。\n' +
      '2. **跑一次结果审查**：结果里存在占位行（notes 已标注），汇报前替换或剔除。\n\n' +
      '**建议顺序**：对齐重复次数 → 结果审查 → 生成图表 → 写失败归因表。\n\n' +
      '需要的话，我可以把这轮要跑的 2 方法 × 3 故障写成一张执行清单。';
  }
  if (/文献|literature|读|综述|survey|相关工作|检索/i.test(t)) {
    var pains = tb('lit_painpoints').length;
    return head + '\n\n' + dataSnapshotLine() + '\n\n' +
      '库内评分靠前的几篇：\n\n' + litHighlights(3) + '\n\n' +
      '推进方式：\n\n' +
      '1. 给「已读」文献各补 3 条结构化笔记（贡献 / 方法 / 局限），对比矩阵才有信息量。\n' +
      '2. 用矩阵找 3 个评测维度上的空白，那里最容易长出创新点。\n' +
      '3. 关联图谱选种子文献发起扩展，补齐引用网络。\n\n' +
      '目前提炼出的文献痛点 ' + pains + ' 条；点抽屉里的「AI 提炼痛点」可继续把局限转成假设。';
  }
  if (/论文|写作|投稿|摘要|引言|related work|abstract|章节|claim|论证/i.test(t)) {
    var blocked = tb('paper_stages').filter(function (s) { return s.status === 'blocked'; });
    var doing = tb('paper_stages').filter(function (s) { return s.status === 'doing'; });
    var stageLine = blocked.map(function (s) { return '「' + s.name + '」'; }).join('、') || '无阻塞阶段';
    var doLine = doing.map(function (s) { return '「' + s.name + '」'; }).join('、') || '无进行中阶段';
    return head + '\n\n' + dataSnapshotLine() + '\n\n' +
      '流水线状态：进行中 ' + doLine + '；阻塞 ' + stageLine + '。\n\n' +
      '把卡点拆成三个可交付：\n\n' +
      '1. **今天**：从卡点里挑一个可验证问题，写一句「要证明什么」。\n' +
      '2. **本周**：用已有结果补一张对照表或图，作为该节的前置证据。\n' +
      '3. **成文**：先写 claim–evidence 对，再扩成段落，避免直接从空白页开始。\n\n' +
      '我可以接着产出该阶段的段落提纲，或把图表说明改写成正文表述。';
  }
  if (/计划|今天|明天|本周|下一步|安排|做什么|任务|todo/i.test(t)) {
    var checkin = tb('daily_checkins').some(function (c) { return c.date === todayStr(); });
    return head + '\n\n' + dataSnapshotLine() + '\n\n' +
      '待办里最靠前的三件：\n\n' + (openTasks(3) || '1. 暂无待办（可在计划页补三条本周成果）') + '\n\n' +
      '我建议的节奏：\n\n' +
      '1. **今天**：只推进一件 2 小时内能收口的事（补数据、改一张表、写一段）。\n' +
      '2. **本周**：让三件待办都有可验证产出，周日复盘时能对着判据打勾。\n' +
      '3. **需要拍板的**：导师相关的决策单独列清单，一次问完。\n\n' +
      '今日打卡：' + (checkin ? '已完成，节奏保持。' : '还没打卡，先花一分钟记录专注时长。');
  }
  if (/积分|points|奖励|对赌|惩罚/i.test(t)) {
    return head + '\n\n当前积分余额 **' + balance() + '** 分，本周净分 **' + weekNet() + '** 分（周净扣下限 ' + (+getRules().weekly_net_floor) + ' 分，防弃用）。\n\n' +
      '把积分当成执行反馈：\n\n' +
      '1. 先完成一件能立即入账的小事（打卡、复盘、提交结果）。\n' +
      '2. 避免把「推进研究」这类无法验证的话写进周成果——它不会带来正向分。\n' +
      '3. 兑换前先看本周净分，别让扣分吃光存量。';
  }
  if (/导师|组会|汇报|advisor|承诺/i.test(t)) {
    var open = tb('advisor_notes').filter(function (n) { return n.status === 'open'; });
    var overdue = open.filter(function (n) { return n.due_date && n.due_date < todayStr(); });
    return head + '\n\n导师侧：未闭合承诺 ' + open.length + ' 项，其中逾期 ' + overdue.length + ' 项。\n\n' +
      '组会汇报可用三段式：\n\n' +
      '1. **结论先行**：这两周完成了什么，用一条可验证的结果开头。\n' +
      '2. **证据**：一张表或一张图，说明对照条件与重复次数。\n' +
      '3. **需要的决策**：把要导师拍板的问题压缩成一到两个。\n\n' +
      (overdue.length ? '提醒：有逾期承诺，先补进度再汇报。' : '当前承诺都在期内，按计划推进即可。');
  }
  if (/画布|canvas|工作流|技能|skill|编排/i.test(t)) {
    var cv = tb('canvases').length, nd = tb('canvas_nodes').length;
    return head + '\n\n画布侧：' + cv + ' 块画布、' + nd + ' 个节点。\n\n' +
      '编排建议：\n\n' +
      '1. 一个画布只解决一条链路：输入 → 处理 → 收口，别把三件事塞进一张图。\n' +
      '2. 每个节点写清输入输出，运行后在输出里核对是否可复用。\n' +
      '3. 跑通的链路把输出存回创新点/文献，避免只停留在画布。\n\n' +
      '想改哪条链路，直接说「在 XX 后面加一个 XX 节点」，我可以按画布指令给出操作计划。';
  }
  if (/检索|调研|研究报告|report|深搜/i.test(t)) {
    return head + '\n\n' + dataSnapshotLine() + '\n\n' +
      '调研可以走「深度检索」这条链路，产出带引用的报告：\n\n' +
      '1. 先把问题写成一句话，并列出 2–3 个同义词（中英各一组）。\n' +
      '2. 检索后先看召回分布，再用关联图补漏。\n' +
      '3. 报告落稿时保留引用编号，方便回查 DOI。\n\n' +
      '把问题发给我，或直接到调研页发起一轮，我会按本地库先给一版结论与证据清单。';
  }
  return head + '\n\n' + dataSnapshotLine() + '\n\n' +
    '先把目标收窄成一个可验证的句子，再决定动作。按工作台当前数据，最值得动的三件事：\n\n' +
    '1. **解卡点**：' + (function () {
      var b = tb('paper_stages').filter(function (s) { return s.status === 'blocked'; })[0];
      return b ? '「' + b.name + '」已经阻塞，先把最小证据缺口列出来。' : '当前无阻塞阶段，保持推进节奏。';
    })() + '\n' +
    '2. **补证据**：把创新点转成一个 2 小时以内的最小对照实验。\n' +
    '3. **写成字**：给已有结果补一段 200 字的解释，别让结果只躺在记录里。\n\n' +
    '告诉我你要先推哪一块（创新点 / 文献 / 实验 / 论文 / 计划 / 画布），我按对应模块的真实数据继续拆。';
}


function queryTokens(q) {
  return String(q || '').toLowerCase().split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter(function (w) { return w.length >= 3; }).slice(0, 6);
}

function litMatches(q, n) {
  var ws = queryTokens(q);
  var rows = tb('literature');
  var hit = rows.filter(function (x) {
    var t = String(x.title || '').toLowerCase();
    return ws.some(function (w) { return t.indexOf(w) >= 0; });
  });
  if (!hit.length) {
    hit = rows.slice().sort(function (a, b) { return (num(b.rating) || 0) - (num(a.rating) || 0); });
  }
  return hit.slice(0, n || 3);
}

function rchatReportText(query) {
  var hits = litMatches(query, 3);
  return '# ' + String(query || '研究综述').slice(0, 50) + '\n\n' +
    '## 结论先行\n\n' +
    '1. 该方向的评测重心正从「覆盖率代理指标」转向「可观察的失败现象」，联合条件评测成为共识性趋势。\n' +
    '2. 生成方法本身差距在收敛，下一阶段差异化主要来自失败归因与信号清洗。\n' +
    '3. 工程落地瓶颈集中在 flaky 信号与基准规模，二者也是审稿人最常追问的点。\n\n' +
    '## 方法脉络\n\n' +
    '- **生成侧**：从模板/符号执行过渡到 LLM 端到端生成，近期出现「诊断—修复」多轮框架。\n' +
    '- **评测侧**：pseudo-tested / effective-test 概念被系统化，mutation 信号重新成为关键参照。\n' +
    '- **归因侧**：把失败类型分层（执行 / 数值 / 物理）的做法在 CFD、编译器等场景开始出现。\n\n' +
    '## 本地库对应证据\n\n' +
    hits.map(function (x, i) {
      return '- [' + (i + 1) + '] ' + shortTitle(x.title, 56) + '（' + (x.status || '待读') + '）';
    }).join('\n') + '\n\n' +
    '演示环境使用本地示例文献库（' + tb('literature').length + ' 篇）离线总结；接上 OpenAlex 后会基于真实检索结果生成，并附引用编号。\n\n' +
    '## 建议下一步\n\n' +
    '1. 用「联合条件」作为检索式重跑一轮，对比召回差异。\n' +
    '2. 选 3 篇种子文献建关联图，找引用网络里的薄弱环节。\n' +
    '3. 把结论先写进论文 Related Work 的一段草稿。';
}

function canvasChatDone(instruction) {
  return {
    type: 'done',
    reply: '（演示模式）已理解指令：「' + String(instruction || '').slice(0, 80) + '」。建议的操作计划如下：\n\n' +
      '1. 在输入节点下游新增一个「文献速读」节点，读取研究方向并产出 3 条综述线索。\n' +
      '2. 在末尾接一个「提纲合成」节点，把上游输出收口成章节提纲。\n\n' +
      '演示环境不实际改写画布；你可以手动添加节点验证运行链路（运行会产出示例输出并记录运行历史）。',
    plan: [
      { op: 'add_node', title: '文献速读', desc: '读取上游研究方向，产出综述线索' },
      { op: 'add_node', title: '提纲合成', desc: '把上游输出收口为章节提纲' },
    ],
    applied: [],
    suggests: ['把「研究方向」改写成一句话问题陈述再运行', '运行完成后在节点检查器里查看输出'],
    elapsed_ms: 1200,
  };
}

/* ---------------- SSE ---------------- */
function sseResponse(run) {
  var stream = new ReadableStream({
    start: function (controller) {
      var enc = new TextEncoder();
      var closed = false;
      function send(obj) {
        if (closed) return;
        try { controller.enqueue(enc.encode('data: ' + JSON.stringify(obj) + '\n\n')); } catch (e) { closed = true; }
      }
      function sendRaw(text) {
        if (closed) return;
        try { controller.enqueue(enc.encode(text)); } catch (e) { closed = true; }
      }
      function wait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
      Promise.resolve()
        .then(function () { return run(send, wait, sendRaw); })
        .catch(function (e) {
          send({ type: 'error', error: { kind: 'unknown', label: '演示层出错', message: String((e && e.message) || e) } });
        })
        .then(function () { closed = true; try { controller.close(); } catch (e) { /* ignore */ } });
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Demo': '1' },
  });
}

/* 把一段文字切成小片流出 */
async function streamText(send, wait, text, chunk) {
  chunk = chunk || 18;
  for (var i = 0; i < text.length; i += chunk) {
    send({ type: 'delta', text: text.slice(i, i + chunk) });
    await wait(12);
  }
}
/* 研流演示层 · 本地 Ollama 真模型（仅本机预览启用，失败自动回退离线演示） */

var LLM_BASE = 'http://127.0.0.1:11434';
var LLM_PREFERRED = ['qwen2.5:7b', 'qwen2.5:14b', 'qwen2.5:3b', 'qwen2.5:1.5b', 'llama3.1:8b', 'qwen2.5:0.5b'];
var llmCache = { at: 0, ready: false, model: '', models: [], reason: '' };

function llmLocalPage() {
  var h = '';
  try { h = String(window.location.hostname || ''); } catch (e) { /* ignore */ }
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function llmTransport() {
  try { if (typeof realFetch === 'function' && realFetch) return realFetch; } catch (e) { /* ignore */ }
  return null;
}

function llmChooseModel(names) {
  for (var i = 0; i < LLM_PREFERRED.length; i++) {
    if (names.indexOf(LLM_PREFERRED[i]) >= 0) return LLM_PREFERRED[i];
  }
  return names[0] || '';
}

function llmProbe(force) {
  if (!llmLocalPage()) {
    return Promise.resolve({ ready: false, model: '', models: [], reason: '当前页面不是本机预览，使用离线演示模型' });
  }
  if (!llmTransport()) {
    return Promise.resolve({ ready: false, model: '', models: [], reason: '当前环境无法访问本机 Ollama' });
  }
  var now = Date.now();
  if (!force && llmCache.at && now - llmCache.at < 60000) return Promise.resolve(llmCache);
  var ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var timer = setTimeout(function () { if (ac) ac.abort(); }, 2500);
  return llmTransport()(LLM_BASE + '/api/tags', { method: 'GET', signal: ac && ac.signal })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (j) {
      clearTimeout(timer);
      var names = (j.models || []).map(function (m) { return m.name; }).filter(Boolean);
      llmCache = {
        at: Date.now(), ready: names.length > 0, models: names,
        model: llmChooseModel(names), reason: names.length ? '' : 'Ollama 未安装任何模型',
      };
      return llmCache;
    })
    .catch(function (e) {
      clearTimeout(timer);
      llmCache = { at: Date.now(), ready: false, models: [], model: '', reason: '本机 Ollama 不可用（' + String((e && e.message) || e) + '）' };
      return llmCache;
    });
}

function llmWorkspaceBrief() {
  var lits = tb('literature'), ideas = tb('ideas'), exps = tb('experiments'), results = tb('exp_results');
  var doneLit = lits.filter(function (r) { return r.status === 'done'; }).length;
  var topIdeas = ideas.slice().sort(function (a, b) {
    return (num(b.novelty) + num(b.impact)) - (num(a.novelty) + num(a.impact));
  }).slice(0, 3).map(function (x) { return x.title; }).join('；');
  var stages = tb('paper_stages');
  var blocked = stages.filter(function (s) { return s.status === 'blocked'; })[0];
  var doing = stages.filter(function (s) { return s.status === 'doing'; })[0];
  var todo = tb('tasks').filter(function (x) { return x.status === 'todo'; }).length;
  return '工作台现状（实时）：文献 ' + lits.length + ' 篇（已读 ' + doneLit + '）' +
    (topIdeas ? '；创新点 ' + ideas.length + ' 个，靠前：' + topIdeas : '；创新点 ' + ideas.length + ' 个') +
    '；实验 ' + exps.length + ' 个 / 结果 ' + results.length + ' 条' +
    '；论文阶段：' + (blocked ? '卡在「' + blocked.name + '」' : (doing ? '进行中「' + doing.name + '」' : '无进行中阶段')) +
    '；待办 ' + todo + ' 项。';
}

var LLM_ROLE_HINT = {
  assistant: '按「结论先行 → 依据 → 下一步」组织回答。',
  reviewer: '用挑剔审稿人的口吻：先指出最可能被拒的漏洞，再给修补建议。',
  mentor: '用务实导师的口吻：把建议压缩成这周能交付、可验证的动作。',
  writer: '用论文写作教练的口吻：给句子级改写与结构建议。',
  cfd: '以 CFD/OpenFOAM 专家身份回答，注意网格、求解器与数值稳定性。',
};

function llmSystemPrompt(role, extra) {
  var base = '你是「研流」科研工作台内置的智能体。只依据下面的工作台记录与用户提供的内容回答，不编造不存在的文献、数字或实验结论；' +
    '数据里没有的，直接说没有记录。用简体中文 Markdown 回答，先给结论或下一步动作，再给依据；默认不超过 450 字，用户要求展开时除外。';
  if (LLM_ROLE_HINT[role]) base += '\n风格：' + LLM_ROLE_HINT[role];
  base += '\n\n' + llmWorkspaceBrief();
  if (extra) base += '\n' + extra;
  return base;
}

function llmBody(messages, model, opts, stream) {
  opts = opts || {};
  return {
    model: model,
    messages: messages,
    stream: !!stream,
    keep_alive: '10m',
    options: {
      temperature: opts.temperature == null ? 0.5 : opts.temperature,
      num_ctx: opts.numCtx || 4096,
      num_predict: Math.max(64, Math.min(2000, opts.maxTokens || 600)),
      top_p: 0.9,
    },
  };
}

function llmMetaError(e) {
  var msg = String((e && e.message) || e).replace(/^AbortError.*$/, '超时未返回');
  return '本机 Ollama 调用失败（' + msg + '），已回退离线演示';
}

function llmComplete(messages, opts) {
  return llmProbe().then(function (st) {
    if (!st.ready) return { live: false, reason: st.reason || '本机未检测到 Ollama' };
    var t0 = Date.now();
    var ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ac) ac.abort(); }, (opts && opts.timeoutMs) || 180000);
    return llmTransport()(LLM_BASE + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(llmBody(messages, st.model, opts, false)),
      signal: ac && ac.signal,
    })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        clearTimeout(timer);
        var text = String((j.message && j.message.content) || '').trim();
        if (!text) return { live: false, reason: '模型返回空内容' };
        return {
          live: true, text: text, provider: 'Ollama 本地', model: j.model || st.model,
          tokens_in: j.prompt_eval_count || 0, tokens_out: j.eval_count || 0,
          elapsed_ms: Date.now() - t0,
        };
      })
      .catch(function (e) {
        clearTimeout(timer);
        return { live: false, reason: llmMetaError(e) };
      });
  });
}

async function llmStreamChat(send, messages, opts) {
  var st = await llmProbe();
  if (!st.ready) return { live: false, reason: st.reason || '本机未检测到 Ollama' };
  var t0 = Date.now(), text = '', tokIn = 0, tokOut = 0, model = st.model;
  var ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var timer = setTimeout(function () { if (ac) ac.abort(); }, (opts && opts.timeoutMs) || 180000);
  try {
    var res = await llmTransport()(LLM_BASE + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(llmBody(messages, st.model, opts, true)),
      signal: ac && ac.signal,
    });
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    var reader = res.body.getReader();
    var dec = new TextDecoder();
    var buf = '';
    for (;;) {
      var step = await reader.read();
      if (step.done) break;
      buf += dec.decode(step.value, { stream: true });
      var idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        var line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        var j;
        try { j = JSON.parse(line); } catch (e) { continue; }
        if (j.error) throw new Error(typeof j.error === 'string' ? j.error : 'Ollama error');
        if (j.message && j.message.content) {
          text += j.message.content;
          send({ type: 'delta', text: j.message.content });
        }
        if (j.done) {
          tokIn = j.prompt_eval_count || tokIn;
          tokOut = j.eval_count || tokOut;
          model = j.model || model;
        }
      }
    }
    clearTimeout(timer);
    if (!text.trim()) return { live: false, reason: '模型返回空内容' };
    return {
      live: true, text: text.trim(), provider: 'Ollama 本地', model: model,
      tokens_in: tokIn, tokens_out: tokOut, elapsed_ms: Date.now() - t0,
    };
  } catch (e) {
    clearTimeout(timer);
    if (text.trim()) {
      /* 收到部分内容就保留，注明中断原因，不重放 */
      return {
        live: true, text: text.trim(), provider: 'Ollama 本地', model: model,
        tokens_in: tokIn, tokens_out: tokOut, elapsed_ms: Date.now() - t0,
        partial: true, reason: String((e && e.message) || e),
      };
    }
    return { live: false, reason: llmMetaError(e) };
  }
}

function llmTraceLine(res) {
  if (!res || !res.live) return '演示模型 · offline-demo';
  var s = 'Ollama 本地 · ' + res.model;
  if (res.elapsed_ms) s += ' · ' + (res.elapsed_ms / 1000).toFixed(1) + 's';
  return s;
}

/* 对话：按会话历史组装 messages（最后 N 条，含本轮用户消息） */
function llmChatMessages(sid, extraSystem) {
  var s = findById('chat_sessions', sid);
  var rows = tb('chat_messages')
    .filter(function (m) { return +m.session_id === +sid; })
    .sort(function (a, b) { return a.id - b.id; })
    .slice(-4);
  var sys = llmSystemPrompt(s && s.role, ((s && s.context) ? '会话上下文：' + s.context : '') + (extraSystem ? '\n' + extraSystem : ''));
  var arr = [{ role: 'system', content: sys }];
  rows.forEach(function (m) {
    var text = String(m.content || '').trim();
    if (!text) return;
    arr.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: text.slice(0, 900) });
  });
  return arr;
}
/* 研流演示层 · 路由表与核心业务（auth / billing / dashboard / ideas / literature / litsearch / glossary / zotero） */
var ROUTES = [];
function route(method, pattern, fn) {
  var re = new RegExp('^' + pattern.replace(/:[a-z_]+/g, function (m) {
    return m === ':id' ? '(\\d+)' : '([^/]+)';
  }).replace(/\//g, '\\/') + '$');
  ROUTES.push({ m: method, re: re, fn: fn });
}
function ok(body) { return { status: 200, body: body }; }
function bad(status, detail) { return { status: status, body: { detail: detail } }; }

/* ---------------- 用户与会话 ---------------- */
var demoUser = {
  id: 1, username: 'researcher', display_name: '林同学', initial: '林',
  avatar_hue: 212, created_at: '2026-08-20T09:00:00', last_login_at: null,
  plan: 'pro', cloud_linked: false,
};
var loggedOut = false;

function proState() {
  var used = tb('llm_usage').reduce(function (a, r) { return a + 1; }, 0);
  var exp = new Date(); exp.setFullYear(exp.getFullYear() + 1);
  return {
    plan: 'pro', is_pro: true,
    plan_expires_at: ymd(exp) + 'T00:00:00', plan_provider: 'manual',
    ai_credits_limit: null, ai_credits_used: used, ai_credits_remaining: null,
    features: { 'advanced-models': true, 'unlimited-canvas': true, 'priority-support': true },
  };
}

route('GET', '/auth/state', function () {
  return ok({ has_user: !loggedOut, user: loggedOut ? null : demoUser });
});
route('GET', '/auth/me', function () { return ok({ user: demoUser }); });
route('POST', '/auth/login', function () { loggedOut = false; return ok({ user: demoUser }); });
route('POST', '/auth/setup', function (req) {
  if (req.body && req.body.display_name) demoUser.display_name = req.body.display_name;
  loggedOut = false;
  return ok({ user: demoUser });
});
route('POST', '/auth/logout', function () { loggedOut = true; return ok({ ok: true }); });
route('PATCH', '/auth/profile', function (req) {
  if (req.body) {
    if (req.body.display_name) { demoUser.display_name = req.body.display_name; demoUser.initial = String(req.body.display_name).slice(0, 1); }
    if (req.body.avatar_hue !== undefined) demoUser.avatar_hue = +req.body.avatar_hue;
  }
  return ok({ user: demoUser });
});
route('POST', '/auth/password', function () { return ok({ ok: true, changed_at: nowStr() }); });
route('GET', '/auth/cloud/status', function () { return ok({ enabled: false, has_user: true, linkable: false }); });
route('GET', '/auth/cloud/local-users', function () { return ok({ users: [demoUser] }); });
route('POST', '/auth/cloud/exchange', function () { return ok({ linkable: false, needs_binding: false, user: demoUser }); });

/* ---------------- 计费 ---------------- */
route('GET', '/billing/plans', function () {
  var bp = clone(C.billingPlans) || {};
  bp.currency = bp.currency || 'CNY';
  bp.currency_symbol = bp.currency_symbol || '¥';
  bp.providers = [{ key: 'manual', name: '演示支付', desc: '演示环境直接模拟支付成功，不产生真实扣款', kind: 'manual', enabled: true }];
  return ok(bp);
});
route('GET', '/billing/state', function () { return ok(proState()); });
route('POST', '/billing/checkout', function (req) {
  var b = req.body || {};
  return ok({
    order_id: 'demo-order-' + Date.now(), amount: 0, currency: 'CNY', cycle: b.cycle || 'monthly',
    provider: b.provider || 'manual', provider_name: '演示支付', manual: true, pay_url: null,
  });
});
route('POST', '/billing/confirm', function () { return ok({ ok: true, state: proState() }); });
route('POST', '/billing/cancel', function () { return ok({ ok: true, state: proState() }); });

/* ---------------- 看板 / 活跃度 / 全量导出 ---------------- */
route('GET', '/dashboard', function () { return ok(dashboardData()); });
route('GET', '/activity/heatmap', function (req) { return ok(heatmapData(qn(req.query, 'days', 365))); });
route('GET', '/stats', function () { return ok(dashboardData()); });
route('GET', '/export/all', function () {
  var out = ['# 科研工作台全量导出（演示）\n', '\n导出时间：' + todayStr() + '\n'];
  function dump(title, rows, fields) {
    out.push('\n## ' + title + '（' + rows.length + ' 条）\n');
    if (!rows.length) { out.push('\n（无）\n'); return; }
    out.push('\n| ' + fields.join(' | ') + ' |');
    out.push('\n|' + fields.map(function () { return '---'; }).join('|') + '|');
    rows.forEach(function (r) {
      out.push('\n| ' + fields.map(function (f) { return String(r[f] == null ? '' : r[f]).replace(/\n/g, ' '); }).join(' | ') + ' |');
    });
    out.push('\n');
  }
  dump('创新点', tb('ideas').slice().reverse(), ['id', 'title', 'status', 'novelty', 'feasibility', 'impact']);
  dump('文献', tb('literature').slice().reverse().slice(0, 200), ['id', 'title', 'year', 'venue', 'status']);
  dump('实验', tb('experiments'), ['id', 'name', 'status', 'hypothesis']);
  dump('论文阶段', tb('paper_stages'), ['name', 'status', 'blocker', 'next_action']);
  dump('论文章节', tb('paper_sections'), ['name', 'word_count', 'target_words', 'status']);
  dump('导师承诺', tb('advisor_notes').slice().reverse(), ['date', 'scene', 'my_commitment', 'due_date', 'status']);
  dump('积分流水', tb('points_ledger').slice().reverse().slice(0, 200), ['created_at', 'delta', 'reason']);
  return { status: 200, text: out.join(''), contentType: 'text/plain; charset=utf-8' };
});

/* ---------------- 创新点 ---------------- */
route('GET', '/ideas', function (req) {
  var status = qs(req.query, 'status'), cat = qs(req.query, 'category'), q = qs(req.query, 'q');
  var rows = tb('ideas').slice();
  if (status) rows = rows.filter(function (r) { return r.status === status; });
  if (cat) rows = rows.filter(function (r) { return (r.category || '') === cat; });
  if (q) rows = rows.filter(function (r) { return (r.title + ' ' + (r.one_liner || '') + ' ' + (r.notes || '')).toLowerCase().indexOf(q.toLowerCase()) >= 0; });
  rows.sort(function (a, b) { return b.id - a.id; });
  return ok(rows);
});
route('GET', '/ideas/categories', function () {
  var m = {}, order = [];
  tb('ideas').forEach(function (r) {
    var c = r.category || '未分类';
    if (!m[c]) { m[c] = { name: c, count: 0, ids: [] }; order.push(c); }
    m[c].count += 1; m[c].ids.push(r.id);
  });
  return ok({ groups: order.map(function (c) { return m[c]; }) });
});
route('GET', '/ideas/:id/reviews', function (req) {
  var id = +req.match[1];
  return ok(tb('idea_reviews').filter(function (r) { return +r.idea_id === id; }));
});
route('GET', '/ideas/:id', function (req) {
  var row = findById('ideas', req.match[1]);
  return row ? ok(row) : bad(404, 'idea not found');
});
route('POST', '/ideas', function (req) {
  var b = req.body || {};
  var row = insertRow('ideas', {
    title: String(b.title || '未命名创新点').slice(0, 120),
    one_liner: b.one_liner || null, direction: b.direction || null,
    novelty: num(b.novelty) || 3, feasibility: num(b.feasibility) || 3,
    impact: num(b.impact) || 3, effort: num(b.effort) || 3,
    status: b.status || 'captured', notes: b.notes || null,
    category: b.category || null,
    created_at: nowStr(), updated_at: nowStr(),
  });
  return ok(row);
});
route('PATCH', '/ideas/:id', function (req) {
  var r = patchRow('ideas', req.match[1], req.body || {},
    { title: 1, one_liner: 1, direction: 1, novelty: 1, feasibility: 1, impact: 1, effort: 1, status: 1, notes: 1, category: 1 });
  if (!r) return bad(404, 'idea not found');
  r.after.updated_at = nowStr();
  earnOnTransition(r.before, r.after, 'status', 'validated', 'idea_validated', '创新点验证通过：' + r.after.title, 'idea', r.after.id);
  return ok(r.after);
});
route('DELETE', '/ideas/:id', function (req) {
  removeRow('ideas', req.match[1]);
  return ok({ ok: true });
});
route('POST', '/ideas/bulk-delete', function (req) {
  var ids = (req.body && req.body.ids) || [], n = 0;
  ids.forEach(function (id) { if (removeRow('ideas', id)) n += 1; });
  return ok({ deleted: n });
});
route('POST', '/ideas/brainstorm', function (req) {
  var b = req.body || {};
  var cands = brainstormCandidates(b.direction);
  var text = '## ' + (b.direction || '方向') + ' · 候选创新点（演示）\n\n' +
    cands.map(function (c, i) { return (i + 1) + '. **' + c.title + '**：' + c.one_liner; }).join('\n\n');
  return ok(aiMeta(text, { result: text, candidates: cands, source: 'demo' }));
});
route('POST', '/ideas/:id/review', function (req) {
  var idea = findById('ideas', req.match[1]);
  if (!idea) return bad(404, 'idea not found');
  var content = reviewText(idea.title);
  var row = insertRow('idea_reviews', {
    idea_id: idea.id, role: 'reviewer', content: content, created_at: nowStr(),
  });
  return ok(aiMeta(content, { result: content, reviews: [row], saved: true }));
});
route('POST', '/ideas/:id/to-experiment', function (req) {
  var idea = findById('ideas', req.match[1]);
  if (!idea) return bad(404, 'idea not found');
  var exp = insertRow('experiments', {
    name: '验证：' + idea.title, hypothesis: idea.one_liner || null,
    design: null, status: 'planned', idea_id: idea.id, config_json: null,
    conclusion: null, created_at: nowStr(), updated_at: nowStr(),
  });
  return ok({ ok: true, error: null, experiment: exp });
});

/* ---------------- 文献 ---------------- */
function litWithNotes(row) {
  var o = clone(row);
  o.note_count = tb('lit_notes').filter(function (n) { return +n.literature_id === +row.id; }).length;
  return o;
}
route('GET', '/literature', function (req) {
  var status = qs(req.query, 'status'), q = qs(req.query, 'q'), tag = qs(req.query, 'tag');
  var rows = tb('literature').slice();
  if (status) rows = rows.filter(function (r) { return r.status === status; });
  if (tag) rows = rows.filter(function (r) { return String(r.tags || '').indexOf(tag) >= 0; });
  if (q) rows = rows.filter(function (r) { return ((r.title || '') + ' ' + (r.authors || '')).toLowerCase().indexOf(q.toLowerCase()) >= 0; });
  rows.sort(function (a, b) { return b.id - a.id; });
  return ok(rows.map(litWithNotes));
});
route('GET', '/literature/matrix', function () {
  var dims = [], papers = {};
  tb('lit_matrix').forEach(function (r) {
    if (dims.indexOf(r.dim_name) < 0) dims.push(r.dim_name);
    var p = papers[r.literature_id] || (papers[r.literature_id] = { cells: {} });
    p.cells[r.dim_name] = r.dim_value;
  });
  (function () {
    var extra = tb('settings').filter(function (s) { return s.key === 'demo_lit_dims'; })[0];
    if (extra) { try { JSON.parse(extra.value).forEach(function (d) { if (dims.indexOf(d) < 0) dims.push(d); }); } catch (e) { /* ignore */ } }
  })();
  var out = Object.keys(papers).map(function (id) {
    var lit = findById('literature', id);
    return { id: +id, title: lit ? lit.title : '（已删除）', year: lit ? lit.year : null, venue: lit ? lit.venue : '', cells: papers[id].cells };
  });
  return ok({ dimensions: dims, papers: out });
});
route('POST', '/literature/matrix', function (req) {
  var b = req.body || {};
  var row = insertRow('lit_matrix', {
    literature_id: +b.literature_id, dim_name: b.dim_name, dim_value: b.dim_value,
    sort_order: tb('lit_matrix').length,
  });
  return ok({ ok: true, id: row.id });
});
route('POST', '/literature/matrix/dimension', function (req) {
  var b = req.body || {};
  var name = b.dim_name || b.name || '';
  if (!name) return bad(400, 'name required');
  var extra = tb('settings').filter(function (s) { return s.key === 'demo_lit_dims'; })[0];
  var list = [];
  if (extra) { try { list = JSON.parse(extra.value); } catch (e) { list = []; } }
  if (list.indexOf(name) < 0) list.push(name);
  if (extra) extra.value = JSON.stringify(list);
  else insertRow('settings', { key: 'demo_lit_dims', value: JSON.stringify(list) });
  persist();
  return ok({ ok: true });
});
route('DELETE', '/literature/matrix/dimension/:name', function (req) {
  var name = decodeURIComponent(req.match[1]);
  tables.lit_matrix = tb('lit_matrix').filter(function (r) { return r.dim_name !== name; });
  var extra = tb('settings').filter(function (s) { return s.key === 'demo_lit_dims'; })[0];
  if (extra) {
    try { extra.value = JSON.stringify(JSON.parse(extra.value).filter(function (d) { return d !== name; })); } catch (e) { /* ignore */ }
  }
  persist();
  return ok({ ok: true });
});
route('GET', '/literature/graph', function () {
  var nodes = tb('literature').map(function (r) {
    return {
      id: r.id, title: r.title, authors: r.authors, year: r.year, venue: r.venue,
      status: r.status, relevance: r.relevance, tags: r.tags, doi: r.doi, url: r.url,
    };
  });
  var edges = tb('lit_edges').map(function (e) {
    return { id: e.id, source: e.source_id, target: e.target_id, edge_type: e.edge_type };
  });
  return ok({ nodes: nodes, edges: edges, papers: nodes });
});
route('POST', '/literature/graph/edges', function (req) {
  var b = req.body || {};
  var row = insertRow('lit_edges', {
    source_id: +b.source_id, target_id: +b.target_id, edge_type: b.edge_type || 'related', created_at: nowStr(),
  });
  return ok({ ok: true, id: row.id });
});
route('DELETE', '/literature/graph/edges/:id', function (req) {
  removeRow('lit_edges', req.match[1]);
  return ok({ ok: true });
});
route('POST', '/literature/graph/seed', function (req) {
  var b = req.body || {};
  var lit = findById('literature', b.lit_id || b.id || 0);
  if (!lit) return bad(404, 'literature not found');
  var r = expandFor(lit);
  return ok({ ok: true, lit_id: lit.id, created: r.created, new_edges: r.new_edges });
});
route('POST', '/literature/keywords', function () {
  var text = keywordsText();
  return ok(aiMeta(text, { result: text }));
});
route('GET', '/literature/:id/notes', function (req) {
  var id = +req.match[1];
  return ok(tb('lit_notes').filter(function (n) { return +n.literature_id === id; })
    .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id; }));
});
route('POST', '/literature/:id/notes', function (req) {
  var lit = findById('literature', req.match[1]);
  if (!lit) return bad(404, 'literature not found');
  var b = req.body || {};
  var row = insertRow('lit_notes', {
    literature_id: lit.id, section: b.section || '笔记', content: b.content || '',
    sort_order: tb('lit_notes').length, source: 'manual', created_at: nowStr(), updated_at: nowStr(),
  });
  return ok(row);
});
route('PATCH', '/lit_notes/:id', function (req) {
  var r = patchRow('lit_notes', req.match[1], req.body || {}, { section: 1, content: 1, sort_order: 1 });
  if (!r) return bad(404, 'note not found');
  r.after.updated_at = nowStr();
  return ok(r.after);
});
route('DELETE', '/lit_notes/:id', function (req) { removeRow('lit_notes', req.match[1]); return ok({ ok: true }); });
route('POST', '/literature/:id/digest', function (req) {
  var lit = findById('literature', req.match[1]);
  if (!lit) return bad(404, 'literature not found');
  // 已提炼过则不重复写笔记，直接回放
  var mine = tb('lit_notes').filter(function (n) { return +n.literature_id === lit.id && n.source === 'ai'; });
  var sections = digestSections(lit);
  if (!mine.length) {
    digestNotes(lit, sections).forEach(function (n) { tb('lit_notes').push(n); });
    persist();
  }
  var notes = tb('lit_notes').filter(function (n) { return +n.literature_id === lit.id; });
  return ok(aiMeta('', { sections: sections, notes: notes }));
});
route('POST', '/literature/:id/expand', function (req) {
  var lit = findById('literature', req.match[1]);
  if (!lit) return bad(404, 'literature not found');
  var r = expandFor(lit);
  return ok(aiMeta('', r));
});
route('GET', '/literature/:id/pdf-info', function (req) {
  return ok({ ok: true, path: '', source: '', gloss_id: null, gloss_running: false, dirs: [], candidates: [] });
});
route('GET', '/literature/:id/pdf', function () { return bad(404, '演示环境未附带 PDF 原文'); });
route('POST', '/literature/:id/gloss', function () {
  return ok({ ok: true, message: '演示环境不启动本地 gloss 服务；线上部署后由本机工作区接管。', url: '' });
});
route('POST', '/literature/:id/painpoints', function (req) {
  var lit = findById('literature', req.match[1]);
  if (!lit) return bad(404, 'literature not found');
  var items = painpointItems(lit, req.body && req.body.focus);
  items.forEach(function (it) { tb('lit_painpoints').push(Object.assign({ id: nextId('lit_painpoints') }, it)); });
  persist();
  var saved = tb('lit_painpoints').filter(function (p) { return +p.literature_id === lit.id; });
  return ok(aiMeta('', { items: saved }));
});
route('GET', '/painpoints', function (req) {
  var st = qs(req.query, 'status'), lid = qs(req.query, 'literature_id');
  var rows = tb('lit_painpoints').slice();
  if (st) rows = rows.filter(function (r) { return r.status === st; });
  if (lid) rows = rows.filter(function (r) { return +r.literature_id === +lid; });
  rows.sort(function (a, b) { return b.id - a.id; });
  return ok(rows);
});
route('PATCH', '/painpoints/:id', function (req) {
  var r = patchRow('lit_painpoints', req.match[1], req.body || {}, { content: 1, evidence: 1, direction: 1, status: 1 });
  return r ? ok(r.after) : bad(404, 'painpoint not found');
});
route('DELETE', '/painpoints/:id', function (req) { removeRow('lit_painpoints', req.match[1]); return ok({ ok: true }); });
route('POST', '/painpoints/:id/to-idea', function (req) {
  var pp = findById('lit_painpoints', req.match[1]);
  if (!pp) return bad(404, 'painpoint not found');
  var idea = insertRow('ideas', {
    title: String(pp.content || '痛点转创新点').slice(0, 80),
    one_liner: pp.direction || null, direction: pp.direction || null,
    novelty: 3, feasibility: 3, impact: 4, effort: 3, status: 'captured',
    notes: '由文献痛点转化。证据：' + (pp.evidence || ''), category: '方法讨论',
    created_at: nowStr(), updated_at: nowStr(),
  });
  pp.status = 'converted';
  persist();
  return ok({ ok: true, idea: idea });
});
route('GET', '/literature/graph/seed', function () { return bad(404, 'not found'); });
route('GET', '/literature/:id', function (req) {
  var row = findById('literature', req.match[1]);
  return row ? ok(litWithNotes(row)) : bad(404, 'literature not found');
});
route('POST', '/literature', function (req) {
  var b = req.body || {};
  var row = insertRow('literature', {
    title: String(b.title || '未命名文献').slice(0, 200), authors: b.authors || '', year: b.year || null,
    venue: b.venue || '', url: b.url || '', doi: b.doi || null, status: b.status || 'todo',
    rating: b.rating || null, relevance: b.relevance || null, tags: b.tags || '', notes: b.notes || null,
    abstract: b.abstract || null, created_at: nowStr(), updated_at: nowStr(),
  });
  return ok(litWithNotes(row));
});
route('PATCH', '/literature/:id', function (req) {
  var r = patchRow('literature', req.match[1], req.body || {},
    { title: 1, authors: 1, year: 1, venue: 1, url: 1, doi: 1, status: 1, rating: 1, relevance: 1, tags: 1, notes: 1, abstract: 1 });
  if (!r) return bad(404, 'literature not found');
  r.after.updated_at = nowStr();
  earnOnTransition(r.before, r.after, 'status', 'done', 'paper_read_done', '读完文献：' + String(r.after.title).slice(0, 40), 'literature', r.after.id);
  return ok(litWithNotes(r.after));
});
route('DELETE', '/literature/:id', function (req) {
  removeRow('literature', req.match[1]);
  return ok({ ok: true });
});
route('POST', '/literature/bulk-delete', function (req) {
  var ids = (req.body && req.body.ids) || [], n = 0;
  ids.forEach(function (id) { if (removeRow('literature', id)) n += 1; });
  return ok({ deleted: n });
});

/* ---------------- 文献检索（OpenAlex 演示） ---------------- */
function demoSearchResults(q, limit) {
  var pool = tb('paperfeed_papers').filter(function (p) { return !p.hidden; });
  var kind = String(q || '').split(/\s+/)[0] || 'test';
  var rows = pool.slice(0, Math.max(3, Math.min(limit || 10, 24))).map(function (p, i) {
    return {
      openalex_id: 'W' + (4000000 + p.id), title: p.title, authors: p.authors,
      year: p.published ? +String(p.published).slice(0, 4) : 2025, venue: 'arXiv ' + (p.primary_cat || 'cs.SE'),
      doi: null, url: p.link || '', cited_by_count: 40 + ((p.id * 37) % 900),
      cit_per_year: 6 + (p.id % 40), language: 'en', is_oa: true, pdf_url: '',
      abstract: p.abstract || '',
      match: Math.max(0.4, 0.95 - i * 0.05),
      referenced_works_count: 30 + (p.id % 60),
    };
  });
  return rows;
}
route('GET', '/litsearch', function (req) {
  var q = qs(req.query, 'q') || 'LLM unit test generation';
  var limit = qn(req.query, 'limit', 20);
  var results = demoSearchResults(q, limit);
  return ok({ ok: true, results: results, total: results.length, error: null, code: null, hint: null, reset_in: 0 });
});
route('GET', '/litsearch/discover', function (req) {
  var q = qs(req.query, 'q') || 'unit test generation LLM';
  var pool = tb('literature').slice().sort(function (a, b) { return (b.relevance || 0) - (a.relevance || 0); });
  var seedLit = pool[0] || { title: q, authors: '演示作者', year: 2025, venue: 'arXiv' };
  function mk(l, rel) {
    return {
      oa_id: 'W' + (5000000 + (l.id || 1)), title: l.title, authors: l.authors || '演示作者',
      year: l.year || 2025, venue: l.venue || 'arXiv', doi: l.doi || '', url: l.url || 'https://example.org/paper',
      citations: 30 + ((l.id || 1) * 7) % 400, references: 25 + (l.id || 1) % 50,
      oa: true, pdf_url: '', relation: rel,
    };
  }
  var seed = mk(seedLit, 'seed');
  var picks = pool.slice(1, 9);
  return {
    sse: sseResponse(async function (send, wait) {
      send({ type: 'stage', stage: 'seed', progress: 10, label: '定位种子文献', detail: String(seed.title).slice(0, 40), seed: seed });
      await wait(500);
      send({ type: 'stage', stage: 'refs', progress: 45, label: '拉取参考文献', detail: '演示数据' });
      await wait(600);
      send({ type: 'stage', stage: 'citing', progress: 75, label: '拉取施引文献', detail: '演示数据' });
      await wait(600);
      var papers = [seed];
      var edges = [];
      picks.forEach(function (l, i) {
        var p = mk(l, i % 2 ? 'citing' : 'reference');
        papers.push(p);
        edges.push({ source: i % 2 ? p.oa_id : seed.oa_id, target: i % 2 ? seed.oa_id : p.oa_id });
      });
      send({
        type: 'done',
        result: {
          seed: seed, papers: papers, edges: edges, source: 'openalex-demo',
          stats: { references: Math.floor(picks.length / 2), citing: Math.ceil(picks.length / 2), edges: edges.length },
        },
      });
    }),
  };
});

/* ---------------- gloss / zotero ---------------- */
route('GET', '/gloss/status', function () { return ok(clone(C.glossStatus)); });
route('GET', '/gloss/config', function () { return ok({ dir: C.glossStatus.dir, pdf_dir: '' }); });
route('PUT', '/gloss/config', function () { return ok({ ok: true }); });
route('POST', '/gloss/start', function () { return ok({ ok: false, message: '演示环境不启动本地 gloss 服务' }); });
route('GET', '/gloss/find', function () { return ok({ candidates: [], dirs: [] }); });
route('GET', '/zotero/config', function () { return ok(clone(C.zoteroCfg) || {}); });
route('PUT', '/zotero/config', function () { return ok({ ok: true }); });
route('POST', '/zotero/probe', function () { return ok({ ok: false, count: 0, message: '演示环境不连接 Zotero 本地库' }); });
route('GET', '/zotero/library/collections', function () { return ok(clone(C.zoteroLib) || { tree: [], groups: [] }); });
route('GET', '/zotero/collections', function () { return ok({ ok: false, message: '演示环境不连接 Zotero 本地库', collections: [], tree: [] }); });
route('POST', '/zotero/collections', function () { return ok({ ok: false, message: '演示环境不连接 Zotero 本地库', collections: [], tree: [] }); });
route('POST', '/zotero/import', function () { return ok({ ok: false, message: '演示环境不连接 Zotero 本地库', imported: 0, updated: 0, matched: 0, skipped: 0, total: 0, samples: [], fmt: '' }); });
route('POST', '/zotero/sync', function () { return ok({ ok: false, message: '演示环境不连接 Zotero 本地库', imported: 0, updated: 0, matched: 0, skipped: 0, total: 0, samples: [], collections_found: 0, hint: '' }); });
/* 研流演示层 · 主业务（实验 / Agent / 论文 / 计划 / 导师 / 积分 / 对话） */

/* ---------------- 实验 ---------------- */
var EXP_FIELDS = { name: 1, hypothesis: 1, design: 1, status: 1, idea_id: 1, config_json: 1, conclusion: 1 };

function resultWithMetrics(r) {
  var o = clone(r);
  try { o.metrics = JSON.parse(r.metrics_json || '{}'); } catch (e) { o.metrics = {}; }
  return o;
}

route('GET', '/experiments', function () {
  return ok(tb('experiments').slice().sort(function (a, b) { return b.id - a.id; }));
});
route('POST', '/experiments', function (req) {
  var b = req.body || {};
  var row = insertRow('experiments', {
    name: String(b.name || '未命名实验').slice(0, 200),
    hypothesis: b.hypothesis || null, design: b.design || null,
    status: b.status || 'planned', idea_id: b.idea_id ? +b.idea_id : null,
    config_json: b.config_json || null, conclusion: b.conclusion || null,
    created_at: nowStr(), updated_at: nowStr(),
  });
  return ok(row);
});
route('PATCH', '/experiments/:id', function (req) {
  var r = patchRow('experiments', req.match[1], req.body || {}, EXP_FIELDS);
  if (!r) return bad(404, 'experiment not found');
  r.after.updated_at = nowStr();
  earnOnTransition(r.before, r.after, 'status', 'done', 'experiment_done', '实验完成：' + r.after.name, 'experiment', r.after.id);
  return ok(r.after);
});
route('DELETE', '/experiments/:id', function (req) {
  var id = +req.match[1];
  removeRow('experiments', id);
  tables.exp_results = tb('exp_results').filter(function (r) { return +r.experiment_id !== id; });
  tables.exp_runs = tb('exp_runs').filter(function (r) { return +r.experiment_id !== id; });
  tables.exp_messages = tb('exp_messages').filter(function (r) { return +r.experiment_id !== id; });
  persist();
  return ok({ ok: true });
});
route('POST', '/experiments/bulk-delete', function (req) {
  var ids = ((req.body && req.body.ids) || []).map(Number);
  ids.forEach(function (id) {
    removeRow('experiments', id);
    tables.exp_results = tb('exp_results').filter(function (r) { return +r.experiment_id !== id; });
    tables.exp_runs = tb('exp_runs').filter(function (r) { return +r.experiment_id !== id; });
    tables.exp_messages = tb('exp_messages').filter(function (r) { return +r.experiment_id !== id; });
  });
  persist();
  return ok({ deleted: ids.length });
});
route('GET', '/experiments/:id/results', function (req) {
  var id = +req.match[1];
  return ok(tb('exp_results').filter(function (r) { return +r.experiment_id === id; })
    .sort(function (a, b) { return a.id - b.id; }).map(resultWithMetrics));
});
route('POST', '/experiments/:id/results', function (req) {
  var id = +req.match[1];
  var b = req.body || {};
  var prov = ['measured', 'simulated', 'illustrative'].indexOf(b.provenance) >= 0 ? b.provenance : 'measured';
  var row = insertRow('exp_results', {
    experiment_id: id, case_name: String(b.case_name || '').slice(0, 120),
    method: b.method || null, success: b.success ? 1 : 0,
    metrics_json: b.metrics_json || null, notes: b.notes || null,
    provenance: prov, created_at: nowStr(),
  });
  return ok({ ok: true, id: row.id });
});
route('DELETE', '/results/:id', function (req) { removeRow('exp_results', req.match[1]); return ok({ ok: true }); });
route('GET', '/experiments/:id/runs', function (req) {
  var id = +req.match[1];
  return ok(tb('exp_runs').filter(function (r) { return +r.experiment_id === id; })
    .sort(function (a, b) { return b.id - a.id; }));
});
function fakeHash(s) {
  var h1 = 5381, h2 = 52711;
  for (var i = 0; i < s.length; i++) {
    h1 = (h1 * 33) ^ s.charCodeAt(i);
    h2 = (h2 * 31) + s.charCodeAt(i);
  }
  return ((h1 >>> 0).toString(16) + (h2 >>> 0).toString(16)).slice(0, 16);
}
route('POST', '/experiments/:id/runs', function (req) {
  var id = +req.match[1];
  var b = req.body || {};
  if (['local', 'ssh', 'slurm', 'modal'].indexOf(b.surface) < 0) return bad(422, 'surface 只支持：local / ssh / slurm / modal');
  if (['ok', 'failed', 'running'].indexOf(b.status) < 0) return bad(422, 'status 只支持：ok / failed / running');
  if (!String(b.command || '').trim()) return bad(422, 'command 不能为空');
  var outs = (b.output_paths || []).map(String).filter(Boolean).map(function (p) {
    return { path: p, size: 100 + (p.length * 7) % 900, sha1: fakeHash(p) };
  });
  var code = (b.code_paths || []).map(String).filter(Boolean).map(function (p) {
    return { path: p, size: 40 + p.length, sha1: fakeHash('code|' + p) };
  });
  if (outs.length) {
    var used = {};
    tb('exp_runs').forEach(function (prev) {
      if (+prev.experiment_id !== id) return;
      try { JSON.parse(prev.output_json || '[]').forEach(function (f) { used[String(f.path || '').toLowerCase()] = 1; }); } catch (e) { /* ignore */ }
    });
    var conflict = outs.filter(function (f) { return used[f.path.toLowerCase()]; }).map(function (f) { return f.path; });
    if (conflict.length) return bad(409, '输出路径已被旧 run 占用，禁止覆盖旧结果（重跑请换新目录）：' + conflict.slice(0, 6).join('；'));
  }
  var envText = String(b.env_text || '').trim();
  var row = insertRow('exp_runs', {
    experiment_id: id, run_id: fakeHash(id + '|' + nowStr() + '|' + b.command),
    command: String(b.command).trim(), surface: b.surface, status: b.status,
    host: b.host || null, job_id: b.job_id || null,
    wall_ms: num(b.wall_ms) || null, notes: b.notes || null,
    env_text: envText || null, env_hash: envText ? fakeHash(envText) : null,
    code_json: JSON.stringify(code), output_json: JSON.stringify(outs),
    created_at: nowStr(),
  });
  return ok(row);
});
route('DELETE', '/exp_runs/:id', function (req) { removeRow('exp_runs', req.match[1]); return ok({ ok: true }); });
route('POST', '/experiments/:id/chart', function (req) {
  var exp = findById('experiments', req.match[1]);
  if (!exp) return bad(404, 'experiment not found');
  return ok(aiMeta('', { chart: chartSpecFor(exp.id) }));
});
route('POST', '/experiments/:id/analysis', function (req) {
  var exp = findById('experiments', req.match[1]);
  if (!exp) return bad(404, 'experiment not found');
  var text = expAnalysisText(exp);
  exp.conclusion = text;
  exp.updated_at = nowStr();
  persist();
  return ok(aiMeta(text, { result: text, saved: true }));
});
route('POST', '/experiments/:id/failures', function (req) {
  var id = +req.match[1];
  var failed = tb('exp_results').filter(function (r) { return +r.experiment_id === id && !r.success; });
  if (!failed.length) {
    return ok({ ok: false, result: '', error: {
      kind: 'no_data', label: '没有失败样本',
      message: '当前实验的所有结果记录都是成功，无需归因。',
      hint: '失败归因只对「失败」的结果记录生效，先录入几条失败 case 再试。',
    } });
  }
  var text = failuresText();
  return ok(aiMeta(text, { result: text }));
});
route('POST', '/experiments/:id/design-review', function (req) {
  var exp = findById('experiments', req.match[1]);
  if (!exp) return bad(404, 'experiment not found');
  var text = designReviewText(exp);
  return ok(aiMeta(text, { result: text }));
});
route('POST', '/experiments/:id/audit', function (req) {
  var exp = findById('experiments', req.match[1]);
  if (!exp) return bad(404, 'experiment not found');
  var a = auditFindings();
  return ok(aiMeta('', { note: a.note, findings: a.findings || [] }));
});
route('POST', '/experiments/compare', function (req) {
  var ids = ((req.body && req.body.ids) || []).map(Number).slice(0, 6);
  if (ids.length < 2) {
    return ok({ ok: false, result: '', error: {
      kind: 'no_data', label: '至少勾选 2 个实验',
      message: '跨实验对比需要 2-6 个实验，在列表里多选后再点对比。',
      hint: null,
    } });
  }
  var blocks = ids.map(function (eid) {
    var e = findById('experiments', eid);
    if (!e) return '';
    var res = tb('exp_results').filter(function (r) { return +r.experiment_id === eid; });
    var okN = res.filter(function (r) { return r.success; }).length;
    return '### ' + e.name + '（' + e.status + '）\n假设：' + (e.hypothesis || '（无）') +
      '\n结果：' + okN + '/' + res.length + ' 成功';
  }).filter(Boolean);
  var text = '（演示模式）横向对比 ' + blocks.length + ' 个实验：\n\n' +
    '| 实验 | 成功/总数 |\n|---|---|\n' +
    ids.map(function (eid) {
      var e = findById('experiments', eid);
      if (!e) return '';
      var res = tb('exp_results').filter(function (r) { return +r.experiment_id === eid; });
      return '| ' + e.name + ' | ' + res.filter(function (r) { return r.success; }).length + '/' + res.length + ' |';
    }).filter(Boolean).join('\n') +
    '\n\n**模式发现**：F1 消融组内部三方法成功率差异与失败归因表的结论一致；跨实验看，「联合条件筛选」组的结果更稳。\n\n' +
    '**下一步**：把失败归因表补齐后合并进论文 Results。\n\n' + blocks.join('\n\n');
  return ok(aiMeta(text, { result: text }));
});

/* ---------------- 实验 Agent ---------------- */
route('GET', '/experiments/:id/agent/messages', function (req) {
  var exp = findById('experiments', req.match[1]);
  if (!exp) return bad(404, 'experiment not found');
  var rows = tb('exp_messages').filter(function (m) { return +m.experiment_id === exp.id; })
    .sort(function (a, b) { return a.id - b.id; }).map(function (m) {
      var o = clone(m);
      try { o.meta = JSON.parse(m.meta_json || 'null'); } catch (e) { o.meta = null; }
      return o;
    });
  return ok(rows);
});
route('DELETE', '/experiments/:id/agent/messages', function (req) {
  var id = +req.match[1];
  tables.exp_messages = tb('exp_messages').filter(function (m) { return +m.experiment_id !== id; });
  persist();
  return ok({ ok: true });
});
route('GET', '/experiments/:id/agent/files', function () {
  return ok(clone(C.expAgentFiles) || []);
});
route('GET', '/experiments/:id/agent/file', function (req) {
  var name = qs(req.query, 'name') || 'f1_ablation.py';
  var content = '# ' + name + '（演示文件）\n# 实验 Agent 在演示环境中不落真实文件；以下为示意脚本。\n\n' +
    'import json, itertools\n\n' +
    'CASES = ["F1-case-a", "F1-case-b", "F1-case-c"]\n' +
    'METHODS = ["baseline", "joint-filter", "cov-filter"]\n\n' +
    'def run(method, case):\n' +
    '    # 演示：按方法生成可复现的示意成功标记\n' +
    '    return 1 if method == "joint-filter" else 0\n\n' +
    'rows = [{"case_name": c, "method": m, "success": run(m, c)} for c, m in itertools.product(CASES, METHODS)]\n' +
    'print(json.dumps(rows, ensure_ascii=False))\n';
  return ok({ name: name, size: content.length, content: content });
});
route('POST', '/experiments/:id/agent/stream', function (req) {
  var exp = findById('experiments', req.match[1]);
  if (!exp) return bad(404, 'experiment not found');
  var msg = String((req.body && req.body.message) || '').trim().slice(0, 4000);
  if (!msg) return bad(422, '消息不能为空');
  tb('exp_messages').push({ id: nextId('exp_messages'), experiment_id: exp.id, role: 'user', content: msg, meta_json: null, created_at: nowStr() });
  persist();
  return {
    sse: sseResponse(async function (send, wait) {
      var st = await llmProbe();
      send({ type: 'stage', key: 'plan', label: '生成实验方案', detail: st.ready ? ('Ollama 本地 · ' + st.model) : '读取实验上下文与工作区，离线规划本轮动作' });
      var rows = tb('exp_results').filter(function (r) { return +r.experiment_id === +exp.id; });
      var okN = rows.filter(function (r) { return !!r.success; }).length;
      var resultLines = rows.slice(0, 8).map(function (r) {
        return '- ' + (r.case_name || 'case') + ' / ' + (r.method || '-') + ' / success=' + (r.success ? 1 : 0) +
          (r.metrics_json ? ' / ' + r.metrics_json : '');
      }).join('\n');
      var placeholder = rows.some(function (r) { return /演示|占位/.test(String(r.notes || '') + String(r.provenance || '')); });
      var prompt = '实验：' + exp.name + '\n假设：' + (exp.hypothesis || '未填写') +
        '\n设计：' + (exp.design || '未填写') + '\n状态：' + (exp.status || '未知') +
        '\n已有结果 ' + rows.length + ' 条（成功 ' + okN + ' / 失败 ' + (rows.length - okN) + '）' +
        (resultLines ? '\n结果样本：\n' + resultLines : '') +
        (placeholder ? '\n注意：部分结果是演示占位数据，回答时不得当作实测结论。' : '') +
        '\n用户请求：' + msg +
        '\n\n请给出本轮可执行的动作清单（3 条以内），并指出需要注意的复现风险。不要伪造实测结果。';
      var live = await llmComplete([
        { role: 'system', content: llmSystemPrompt('assistant', '你正在协助设计实验；回答要落到可执行动作。') },
        { role: 'user', content: prompt },
      ], { maxTokens: 600 });
      await wait(400);
      send({ type: 'stage', key: 'files', label: '写入产物文件', detail: '共 1 个文件（演示）' });
      await wait(300);
      send({ type: 'stage', key: 'record', label: '结果落账', detail: '演示环境不落新结果，请在结果面板手动录入' });
      await wait(200);
      var fallback = '（演示模式）已读取实验「' + exp.name + '」的上下文。\n\n' +
        '**本轮建议**：\n' +
        '1. 先把各方法重复次数补齐到 3 次，再重跑对比；\n' +
        '2. 在结果面板录入一条失败 case 后，用「失败归因」找根因；\n' +
        '3. 跑「结果审查」确认没有占位行再汇报。\n\n' +
        '演示环境不会执行本地命令，也不会伪造「实测」结果——真实执行请在本机工作台使用。';
      var reply = (live.live && live.text) ? live.text : fallback;
      var mid = nextId('exp_messages');
      tb('exp_messages').push({
        id: mid, experiment_id: exp.id, role: 'assistant', content: reply,
        meta_json: JSON.stringify({ files: [], run: null, recorded: null }),
        created_at: nowStr(),
      });
      persist();
      send({ type: 'done', ok: true, reply: reply, meta: { files: [], run: null, recorded: null },
        provider: live.live ? 'Ollama 本地' : '演示模型',
        model: live.live ? live.model : 'offline-demo',
        tokens_in: live.live ? (live.tokens_in || 0) : 800,
        tokens_out: live.live ? (live.tokens_out || reply.length) : reply.length });
    }),
  };
});

/* ---------------- 论文流水线（对齐后端 paper.py） ---------------- */
var STAGE_ORDER = ['todo', 'doing', 'blocked', 'done'];
route('GET', '/paper/stages', function () { return ok(paperStagesWithDays()); });
route('POST', '/paper/stages', function (req) {
  var b = req.body || {};
  var row = insertRow('paper_stages', {
    name: String(b.name || '新阶段').slice(0, 80), sort_order: num(b.sort_order),
    status: b.status || 'todo', blocker: b.blocker || null,
    next_action: b.next_action || null, updated_at: nowStr(),
  });
  var o = clone(row); o.stuck_days = 0;
  return ok(o);
});
route('PATCH', '/paper/stages/:id', function (req) {
  var r = patchRow('paper_stages', req.match[1], req.body || {},
    { name: 1, sort_order: 1, status: 1, blocker: 1, next_action: 1 });
  if (!r) return bad(404, 'stage not found');
  var b = req.body || {};
  if (STAGE_ORDER.indexOf(b.status) >= 0 && STAGE_ORDER.indexOf(r.before.status) >= 0) {
    if (STAGE_ORDER.indexOf(b.status) > STAGE_ORDER.indexOf(r.before.status)) {
      earn('paper_stage_advance', '论文阶段推进：' + r.after.name, 'paper_stage', r.after.id);
    }
  }
  var o = clone(r.after);
  o.stuck_days = o.status === 'blocked' ? daysSince(o.updated_at) : 0;
  return ok(o);
});
route('DELETE', '/paper/stages/:id', function (req) { removeRow('paper_stages', req.match[1]); return ok({ ok: true }); });
route('POST', '/paper/stages/:id/unblock', function (req) {
  var st = findById('paper_stages', req.match[1]);
  if (!st) return bad(404, 'stage not found');
  var text = stageUnblockText(st);
  return ok(aiMeta(text, { result: text }));
});
route('POST', '/paper/stages/:id/diagnose', function (req) {
  var st = findById('paper_stages', req.match[1]);
  if (!st) return bad(404, 'stage not found');
  var text = stageDiagnoseText(st);
  return ok(aiMeta(text, { result: text }));
});
route('GET', '/paper/sections', function () {
  return ok(tb('paper_sections').slice().sort(function (a, b) {
    return (a.sort_order - b.sort_order) || (a.id - b.id);
  }));
});
route('POST', '/paper/sections', function (req) {
  var b = req.body || {};
  var row = insertRow('paper_sections', {
    name: String(b.name || '新章节').slice(0, 80), sort_order: num(b.sort_order),
    word_count: 0, target_words: num(b.target_words), status: b.status || 'todo',
    updated_at: nowStr(),
  });
  return ok(row);
});
route('PATCH', '/paper/sections/:id', function (req) {
  var r = patchRow('paper_sections', req.match[1], req.body || {},
    { name: 1, sort_order: 1, word_count: 1, target_words: 1, status: 1 },
    function (row) {
      row.word_count = Math.max(0, num(row.word_count));
      row.target_words = Math.max(0, num(row.target_words));
    });
  if (!r) return bad(404, 'section not found');
  return ok(r.after);
});
route('DELETE', '/paper/sections/:id', function (req) { removeRow('paper_sections', req.match[1]); return ok({ ok: true }); });
route('POST', '/paper/sections/:id/outline', function (req) {
  var sec = findById('paper_sections', req.match[1]);
  if (!sec) return bad(404, 'section not found');
  var text = outlineText(sec);
  return ok(aiMeta(text, { result: text }));
});
route('GET', '/paper/readiness', function () {
  var stages = paperStagesWithDays();
  var sections = tb('paper_sections');
  var exps = tb('experiments').slice().sort(function (a, b) { return b.id - a.id; });
  var expDone = exps.filter(function (e) { return e.status === 'done' && e.conclusion; });
  var noConcl = exps.filter(function (e) { return e.status === 'done' && !e.conclusion; }).map(function (e) { return e.name; });
  var empty = sections.filter(function (s) { return num(s.word_count) === 0; }).map(function (s) { return s.name; });
  var words = sections.reduce(function (a, s) { return a + num(s.word_count); }, 0);
  var target = sections.reduce(function (a, s) { return a + num(s.target_words); }, 0);
  var blockedN = stages.filter(function (s) { return s.status === 'blocked'; }).length;
  var checks = [
    { key: 'stages', ok: stages.length > 0, label: stages.length ? '流水线已建阶段' : '还没有建论文阶段' },
    { key: 'no_blocked', ok: blockedN === 0, label: blockedN === 0 ? '无阻塞阶段' : blockedN + ' 个阶段阻塞中' },
    { key: 'exp_conclusion', ok: noConcl.length === 0,
      label: noConcl.length === 0 ? '已完成实验都有结论' : noConcl.length + ' 个完成实验还没写 AI 结论：' + noConcl.slice(0, 3).join('、') },
    { key: 'exp_evidence', ok: expDone.length >= 1,
      label: expDone.length ? '有 ' + expDone.length + ' 个带结论的实验可作 Results 素材' : '还没有任何「已完成+有结论」的实验' },
    { key: 'sections', ok: empty.length === 0,
      label: empty.length === 0 ? '所有章节都动笔了' : '这些章节还是 0 字：' + empty.slice(0, 4).join('、') },
    { key: 'words', ok: target === 0 || words / target >= 0.3,
      label: target ? '字数进度 ' + words + '/' + target : '章节没设目标字数，进度条不可用' },
  ];
  return ok({ checks: checks, passed: checks.filter(function (c) { return c.ok; }).length, total: checks.length });
});
route('GET', '/paper/overview', function () {
  var stages = paperStagesWithDays();
  var sections = tb('paper_sections');
  var doneN = stages.filter(function (s) { return s.status === 'done'; }).length;
  var blocked = stages.filter(function (s) { return s.status === 'blocked'; });
  var current = blocked[0] || stages.filter(function (s) { return s.status === 'doing'; })[0] || null;
  var words = sections.reduce(function (a, s) { return a + num(s.word_count); }, 0);
  var target = sections.reduce(function (a, s) { return a + num(s.target_words); }, 0);
  return ok({
    current: current, blocked: blocked,
    progress: stages.length ? Math.round(doneN / stages.length * 100) : 0,
    stages: stages, words: words, target_words: target,
    word_progress: target ? Math.round(words / target * 100) : 0,
  });
});

/* ---------------- 计划与复盘（对齐后端 plan.py） ---------------- */
function getOrCreateWeek(ws) {
  var rows = tb('weekly_plans').filter(function (p) { return p.week_start === ws; });
  if (rows.length) return rows[0];
  return insertRow('weekly_plans', {
    week_start: ws, outcomes_json: '[]', status: 'active', review_json: null, created_at: nowStr(),
  });
}
function weekView(plan) {
  var p = clone(plan);
  try { p.outcomes = JSON.parse(p.outcomes_json || '[]'); } catch (e) { p.outcomes = []; }
  try { p.review = JSON.parse(p.review_json || 'null'); } catch (e) { p.review = null; }
  p.tasks = tb('tasks').filter(function (t) { return +t.plan_id === +p.id; }).sort(function (a, b) { return a.id - b.id; });
  return p;
}
route('GET', '/plan/current', function () {
  return ok(weekView(getOrCreateWeek(mondayOf())));
});
route('POST', '/plan/week', function (req) {
  var plan = getOrCreateWeek(mondayOf());
  plan.outcomes_json = JSON.stringify((req.body && req.body.outcomes) || []);
  persist();
  return ok(weekView(plan));
});
route('POST', '/plan/tasks', function (req) {
  var b = req.body || {};
  var planId = b.plan_id || getOrCreateWeek(mondayOf()).id;
  var row = insertRow('tasks', {
    plan_id: planId, title: String(b.title || '未命名任务').slice(0, 160),
    status: 'todo', points: num(b.points) || 10, due_date: b.due_date || null, created_at: nowStr(),
  });
  return ok(row);
});
route('PATCH', '/plan/tasks/:id', function (req) {
  var t = findById('tasks', req.match[1]);
  if (!t) return bad(404, 'task not found');
  var before = clone(t), b = req.body || {};
  ['title', 'status', 'points', 'due_date'].forEach(function (k) {
    if (b[k] !== undefined) t[k] = b[k];
  });
  persist();
  var row = findById('tasks', t.id);
  if (b.status === 'done' && before.status !== 'done') {
    award(num(row.points) || 10, '完成任务：' + row.title, 'task', row.id);
  }
  return ok(row);
});
route('DELETE', '/plan/tasks/:id', function (req) { removeRow('tasks', req.match[1]); return ok({ ok: true }); });
route('POST', '/plan/checkin', function (req) {
  var b = req.body || {};
  var d = b.date || todayStr();
  var found = tb('daily_checkins').filter(function (c) { return c.date === d; });
  if (found.length) {
    var c0 = found[0];
    ['sleep_h', 'exercise_min', 'focus_min', 'mood', 'note'].forEach(function (k) {
      if (b[k] !== undefined) c0[k] = b[k];
    });
    persist();
    return ok({ ok: true, id: c0.id, rewarded: false });
  }
  var row = insertRow('daily_checkins', {
    date: d, sleep_h: b.sleep_h != null ? b.sleep_h : null,
    exercise_min: b.exercise_min != null ? b.exercise_min : null,
    focus_min: b.focus_min != null ? b.focus_min : null,
    mood: b.mood != null ? b.mood : null, note: b.note || null,
  });
  earn('daily_checkin', '日打卡 ' + d, 'checkin', row.id);
  return ok({ ok: true, id: row.id, rewarded: true });
});
route('GET', '/plan/checkins', function (req) {
  var days = qn(req.query, 'days', 30);
  var since = ymd(new Date(Date.now() - days * 86400000));
  return ok(tb('daily_checkins').filter(function (c) { return c.date >= since; })
    .sort(function (a, b) { return a.date < b.date ? 1 : -1; }));
});
function dedupList(items) {
  var out = [], seen = {};
  (items || []).forEach(function (raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s || seen[s]) return;
    seen[s] = 1; out.push(s);
  });
  return out;
}
route('POST', '/plan/review', function (req) {
  var b = req.body || {};
  var plan = b.plan_id ? findById('weekly_plans', b.plan_id) : getOrCreateWeek(mondayOf());
  if (!plan) return bad(404, 'plan not found');
  var done = dedupList(b.done), missed = dedupList(b.missed);
  var both = done.filter(function (x) { return missed.indexOf(x) >= 0; });
  if (both.length) {
    return bad(400, '同一条成果不能同时标记「完成」和「未完成」：' +
      both.slice(0, 3).map(function (x) { return x.slice(0, 20); }).join('、') +
      (both.length > 3 ? '…' : '') + '（共 ' + both.length + ' 条）');
  }
  var firstTime = (plan.status || 'active') !== 'reviewed';
  var payload = {
    done: done, missed: missed,
    blockers: b.blockers || null, next_min_action: b.next_min_action || null,
    self_score: b.self_score != null ? b.self_score : 3,
  };
  plan.review_json = JSON.stringify(payload);
  plan.status = 'reviewed';
  persist();
  if (!firstTime) return ok({ ok: true, rewarded: false, plan_id: plan.id, review: payload });
  earn('weekly_review', '完成周复盘', 'plan', plan.id);
  var rules = getRules();
  if (done.length) award(num(rules.weekly_outcome_done) * done.length, '周成果完成 ' + done.length + ' 项', 'plan', plan.id);
  if (missed.length) award(num(rules.weekly_outcome_missed) * missed.length, '周成果未完成 ' + missed.length + ' 项', 'plan', plan.id);
  return ok({ ok: true, rewarded: true, plan_id: plan.id, review: payload });
});
route('GET', '/plan/biweekly', function () {
  var since = ymd(new Date(Date.now() - 14 * 86400000));
  var checkins = tb('daily_checkins').filter(function (c) { return c.date >= since; });
  var tasks = tb('tasks').filter(function (t) { return (t.created_at || '') >= since; });
  var stages = tb('paper_stages');
  var exps = tb('experiments').slice().sort(function (a, b) { return b.id - a.id; }).slice(0, 10);
  var lit = tb('literature').filter(function (r) { return r.status === 'done'; }).sort(function (a, b) { return b.id - a.id; }).slice(0, 20);
  var ideas = tb('ideas').slice().sort(function (a, b) { return b.id - a.id; }).slice(0, 20);
  var commits = tb('advisor_notes').filter(function (n) { return (n.date || '') >= since; });
  var text = biweeklyText();
  var scope = {
    since: since, until: todayStr(), window_days: 14,
    counts: {
      checkins: checkins.length, tasks: tasks.length, stages: stages.length,
      experiments: exps.length, literature_done: lit.length, ideas: ideas.length,
      commitments: commits.length,
    },
    notes: [
      '窗口：' + since + ' 起共 14 天（按创建/记录日期筛）',
      '论文阶段是全量，不受窗口限制',
      '实验 / 已读文献 / 创新点取最近 10 / 20 / 20 条，可能包含更早记录',
    ],
  };
  return ok(aiMeta(text, { result: text, since: since, scope: scope }));
});

/* ---------------- 导师沟通 ---------------- */
var ADVISOR_SCENES = ['周报', '求助', '要资源', '推进度', '请假或缓期'];
route('GET', '/advisor/notes', function () {
  return ok(tb('advisor_notes').slice().sort(function (a, b) { return b.id - a.id; }));
});
route('POST', '/advisor/notes', function (req) {
  var b = req.body || {};
  var row = insertRow('advisor_notes', {
    date: b.date || todayStr(), scene: b.scene || '组会',
    advisor_said: b.advisor_said || null, my_commitment: b.my_commitment || null,
    due_date: b.due_date || null, status: b.status || 'open',
  });
  return ok(row);
});
route('PATCH', '/advisor/notes/:id', function (req) {
  var r = patchRow('advisor_notes', req.match[1], req.body || {},
    { date: 1, scene: 1, advisor_said: 1, my_commitment: 1, due_date: 1, status: 1 });
  return r ? ok(r.after) : bad(404, 'note not found');
});
route('DELETE', '/advisor/notes/:id', function (req) { removeRow('advisor_notes', req.match[1]); return ok({ ok: true }); });
route('GET', '/advisor/pending', function () {
  var today = todayStr();
  var rows = tb('advisor_notes').filter(function (n) { return n.status === 'open'; }).map(function (n) {
    var o = clone(n);
    o.overdue = !!(o.due_date && o.due_date < today);
    return o;
  });
  rows.sort(function (a, b) {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    return (a.due_date || '9999') < (b.due_date || '9999') ? -1 : 1;
  });
  return ok(rows);
});
route('POST', '/advisor/draft', function (req) {
  var b = req.body || {};
  var text = advisorDraftText(b.scene, b.progress);
  return ok(aiMeta(text, { result: text, scenes: ADVISOR_SCENES }));
});
route('POST', '/advisor/extract', function (req) {
  var raw = String((req.body && req.body.raw) || '').trim();
  if (!raw) {
    return ok({ ok: false, result: '', error: {
      kind: 'no_data', label: '没有输入',
      message: '把跟导师的聊天记录、会议速记或邮件原文贴进来再抽取。',
      hint: null,
    } });
  }
  var m = raw.match(/(\d{4}-\d{2}-\d{2})|(\d{1,2})月(\d{1,2})[日号]/);
  var due = '';
  if (m) due = m[1] || (new Date().getFullYear() + '-' + pad(+m[2]) + '-' + pad(+m[3]));
  var extracted = {
    scene: /微信|聊天/.test(raw) ? '微信' : /邮件/.test(raw) ? '邮件' : '组会',
    advisor_said: raw.slice(0, 160),
    my_commitment: '按导师意见先补齐对照实验，下周同步初版结果',
    due_date: due || ymd(new Date(Date.now() + 7 * 86400000)),
    risks: '「下周同步」是含糊承诺，发送前先确认对比表能在周几完成。',
  };
  return ok(aiMeta('', { extracted: extracted }));
});

/* ---------------- 积分 ---------------- */
function pointsTrend() {
  var byDay = {};
  tb('points_ledger').forEach(function (r) {
    var d = String(r.created_at || '').slice(0, 10);
    if (!d) return;
    byDay[d] = (byDay[d] || 0) + num(r.delta);
  });
  var days = Object.keys(byDay).sort(), total = 0;
  return days.slice(-30).map(function (d) {
    total += byDay[d];
    return { date: d, delta: byDay[d], total: total };
  });
}
route('GET', '/points/summary', function () {
  return ok({
    balance: balance(), week_net: weekNet(), rules: getRules(),
    ledger: tb('points_ledger').slice().sort(function (a, b) { return b.id - a.id; }).slice(0, 50),
    trend: pointsTrend(),
  });
});
route('GET', '/points/rules', function () { return ok(getRules()); });
route('POST', '/points/rules', function (req) {
  var b = req.body || {};
  if (!b.key) return bad(400, 'key required');
  var v = parseInt(b.value, 10);
  if (isNaN(v)) return bad(400, 'value must be int');
  var row = tb('settings').filter(function (s) { return s.key === 'rule:' + b.key; })[0];
  if (row) row.value = String(v);
  else insertRow('settings', { key: 'rule:' + b.key, value: String(v) });
  persist();
  return ok(getRules());
});
route('GET', '/points/rewards', function () {
  return ok(tb('rewards').slice().sort(function (a, b) { return num(a.cost) - num(b.cost); }));
});
route('POST', '/points/rewards', function (req) {
  var b = req.body || {};
  var cost = parseInt(b.cost, 10);
  if (!b.name) return bad(400, 'name required');
  if (isNaN(cost) || cost <= 0) return bad(400, 'cost must be > 0');
  var row = insertRow('rewards', { name: b.name, cost: cost, redeemed_count: 0 });
  return ok(row);
});
route('DELETE', '/points/rewards/:id', function (req) { removeRow('rewards', req.match[1]); return ok({ ok: true }); });
route('POST', '/points/rewards/:id/redeem', function (req) {
  var rw = findById('rewards', req.match[1]);
  if (!rw) return bad(404, 'reward not found');
  if (balance() < rw.cost) return bad(400, '积分不足，还差 ' + (rw.cost - balance()) + ' 分');
  award(-num(rw.cost), '兑换奖励：' + rw.name, 'reward', rw.id);
  rw.redeemed_count = num(rw.redeemed_count) + 1;
  persist();
  return ok({ ok: true, balance: balance() });
});
route('GET', '/points/bets', function () {
  return ok(tb('bets').slice().sort(function (a, b) { return b.id - a.id; }));
});
route('POST', '/points/bets', function (req) {
  var b = req.body || {};
  var row = insertRow('bets', {
    title: String(b.title || '未命名押注').slice(0, 160), amount: num(b.amount) || 100,
    due_date: b.due_date || null, status: 'open', created_at: nowStr(),
  });
  award(-num(b.amount || 100), '押注：' + row.title, 'bet', row.id);
  return ok({ ok: true, id: row.id, balance: balance() });
});
route('POST', '/points/bets/:id/settle', function (req) {
  var bet = findById('bets', req.match[1]);
  if (!bet) return bad(404, 'bet not found');
  var result = (req.body || {}).result;
  if (result !== 'won' && result !== 'lost') return bad(400, 'result must be won or lost');
  bet.status = result;
  if (result === 'won') award(num(bet.amount) * 2, '押注达成：' + bet.title, 'bet', bet.id);
  persist();
  return ok({ ok: true, balance: balance() });
});

/* ---------------- 对话 ---------------- */
function chatBuildContext(keys) {
  var parts = [];
  (keys || []).forEach(function (k) {
    if (k === 'ideas') parts.push('【创新点池】' + tb('ideas').length + ' 条，最近：' +
      (tb('ideas').slice(-3).map(function (x) { return x.title; }).join('；') || '无'));
    if (k === 'literature') parts.push('【文献库】' + tb('literature').length + ' 篇，已读完 ' +
      tb('literature').filter(function (r) { return r.status === 'done'; }).length + ' 篇');
    if (k === 'experiments') parts.push('【实验记录】' + tb('experiments').length + ' 个实验，结果 ' + tb('exp_results').length + ' 条');
    if (k === 'paper') {
      var st = paperStagesWithDays().filter(function (s) { return s.status === 'doing' || s.status === 'blocked'; })[0];
      parts.push('【论文进度】' + (st ? '当前阶段：' + st.name + '（' + st.status + '）' : '未建阶段'));
    }
    if (k === 'plan') {
      var plan = tb('weekly_plans').filter(function (p) { return p.week_start === mondayOf(); })[0];
      if (plan) {
        var outs = []; try { outs = JSON.parse(plan.outcomes_json || '[]'); } catch (e) { /* ignore */ }
        parts.push('【近期周计划】成果 ' + outs.length + ' 项');
      }
    }
  });
  return parts.join('\n');
}
function chatSessionView(s, withMessages) {
  var o = clone(s);
  if (withMessages) {
    o.messages = tb('chat_messages').filter(function (m) { return +m.session_id === +s.id; })
      .sort(function (a, b) { return a.id - b.id; })
      .map(function (m) {
        var o = { id: m.id, role: m.role, content: m.content, provider: m.provider, model: m.model,
          tokens_in: m.tokens_in, tokens_out: m.tokens_out, created_at: m.created_at };
        if (m.trace_json) {
          try { o.trace = JSON.parse(m.trace_json); } catch (e) { /* 旧数据忽略 */ }
        }
        return o;
      });
  }
  return o;
}
function chatPrepare(sid, body) {
  var s = findById('chat_sessions', sid);
  if (!s) return null;
  var text = String((body && body.content) || '').trim();
  if (body && body.regenerate) {
    var users = tb('chat_messages').filter(function (m) { return +m.session_id === +sid && m.role === 'user'; });
    var last = users[users.length - 1];
    if (last) {
      text = last.content;
      tables.chat_messages = tb('chat_messages').filter(function (m) {
        return !(+m.session_id === +sid && m.role === 'assistant' && m.id > last.id);
      });
    }
  }
  if (!text) return { error: 'empty' };
  if (!body || !body.regenerate) {
    tb('chat_messages').push({ id: nextId('chat_messages'), session_id: +sid, role: 'user', content: text.slice(0, 4000), created_at: nowStr() });
  }
  persist();
  return { session: s, text: text };
}
function chatFinish(sid, text, opts) {
  opts = opts || {};
  var s = findById('chat_sessions', sid);
  var reply = String(opts.reply != null ? opts.reply : chatReplyText(text));
  var llm = opts.llm || null;
  var live = !!(llm && llm.live);
  var trace = chatTrace(text);
  trace.push({
    tool: 'answer.compose', title: '生成回答', status: 'ok',
    summary: llmTraceLine(llm) + ' · ' + reply.length + ' 字',
    input: live
      ? 'provider: Ollama 本地 @ 127.0.0.1:11434 · model: ' + llm.model + (llm.tokens_in ? ' · prompt ' + llm.tokens_in + ' tok' : '')
      : 'provider: 演示模型 · model: offline-demo（本机未检测到 Ollama，或当前不是本机预览）',
    output: '回复已写入会话（' + reply.length + ' 字' + (live && llm.tokens_out ? ' · ' + llm.tokens_out + ' tok' : '') + '）',
  });
  var mid = nextId('chat_messages');
  tb('chat_messages').push({
    id: mid, session_id: +sid, role: 'assistant', content: reply,
    provider: live ? 'Ollama 本地' : '演示模型', model: live ? llm.model : 'offline-demo',
    tokens_in: live ? (llm.tokens_in || 0) : (700 + (text.length % 300)),
    tokens_out: live ? (llm.tokens_out || reply.length) : Math.min(2400, reply.length),
    created_at: nowStr(),
    trace_json: JSON.stringify(trace),
  });
  var title = s.title || '';
  if (!title || title === '新对话') {
    var n = tb('chat_messages').filter(function (m) { return +m.session_id === +sid; }).length;
    if (n <= 2) title = text.replace(/\n/g, ' ').slice(0, 18);
    s.title = title || '新对话';
  }
  s.updated_at = nowStr();
  persist();
  return { mid: mid, title: s.title, reply: reply };
}
route('GET', '/chat/stages', function () {
  return ok(clone(C.stages) || { stages: [
    { value: 'survey', label: '调研', sop: '', deliverables: '', gate: '' },
    { value: 'plan', label: '计划', sop: '', deliverables: '', gate: '' },
    { value: 'experiment', label: '实验', sop: '', deliverables: '', gate: '' },
    { value: 'writing', label: '成文', sop: '', deliverables: '', gate: '' },
  ] });
});
route('GET', '/chat/roles', function () {
  return ok(clone(C.roles) || { roles: [
    { value: 'assistant', label: '科研助手' }, { value: 'reviewer', label: '挑剔审稿人' },
    { value: 'mentor', label: '务实导师' }, { value: 'writer', label: '论文写作教练' },
    { value: 'cfd', label: 'OpenFOAM/CFD 专家' },
  ] });
});
route('GET', '/chat/context/options', function () {
  return ok(clone(C.ctxopts) || { options: [
    { value: 'ideas', label: '创新点池' }, { value: 'literature', label: '文献库' },
    { value: 'experiments', label: '实验记录' }, { value: 'paper', label: '论文进度' },
    { value: 'plan', label: '近期周计划' },
  ] });
});
route('POST', '/chat/context/preview', function (req) {
  var b = req.body || {};
  var ctx = chatBuildContext(b.keys || []);
  if (b.extra) ctx += (ctx ? '\n' : '') + '补充：' + b.extra;
  return ok({ text: ctx });
});
route('GET', '/chat/sessions', function () {
  var rows = tb('chat_sessions').slice().map(function (s) {
    var o = clone(s);
    var msgs = tb('chat_messages').filter(function (m) { return +m.session_id === +s.id; });
    o.msg_count = msgs.length;
    o.first_msg = msgs.length ? msgs[0].content : null;
    return o;
  });
  rows.sort(function (a, b) { return String(b.updated_at || '') < String(a.updated_at || '') ? -1 : 1; });
  return ok(rows);
});
route('POST', '/chat/sessions', function (req) {
  var b = req.body || {};
  var row = insertRow('chat_sessions', {
    title: b.title || '新对话', role: b.role || 'assistant', mode: b.mode || 'fast',
    context: chatBuildContext(b.context_keys || []), stage: b.stage || 'survey',
    created_at: nowStr(), updated_at: nowStr(),
  });
  return ok(chatSessionView(row, true));
});
route('GET', '/chat/sessions/:id', function (req) {
  var s = findById('chat_sessions', req.match[1]);
  return s ? ok(chatSessionView(s, true)) : bad(404, '会话不存在');
});
route('PATCH', '/chat/sessions/:id', function (req) {
  var s = findById('chat_sessions', req.match[1]);
  if (!s) return bad(404, '会话不存在');
  var b = req.body || {};
  if (b.title !== undefined) s.title = b.title;
  if (b.role !== undefined) s.role = b.role;
  if (b.mode !== undefined) s.mode = b.mode;
  if (b.stage !== undefined) s.stage = b.stage;
  if (b.context_keys !== undefined || b.context_extra !== undefined) {
    s.context = chatBuildContext(b.context_keys || ['ideas']) + (b.context_extra ? '\n补充：' + b.context_extra : '');
  }
  s.updated_at = nowStr();
  persist();
  return ok(chatSessionView(s, true));
});
route('DELETE', '/chat/sessions/:id', function (req) {
  var sid = +req.match[1];
  removeRow('chat_sessions', sid);
  tables.chat_messages = tb('chat_messages').filter(function (m) { return +m.session_id !== sid; });
  tables.chat_findings = tb('chat_findings').filter(function (f) { return +f.session_id !== sid; });
  persist();
  return ok({ ok: true });
});
route('GET', '/chat/sessions/:id/findings', function (req) {
  var sid = +req.match[1];
  return ok(tb('chat_findings').filter(function (f) { return +f.session_id === sid; })
    .sort(function (a, b) { return b.id - a.id; }));
});
route('POST', '/chat/sessions/:id/findings', function (req) {
  var sid = +req.match[1];
  if (!findById('chat_sessions', sid)) return bad(404, '会话不存在');
  var b = req.body || {};
  var text = String(b.content || '').trim();
  if (!text) return bad(400, '发现内容为空');
  var row = insertRow('chat_findings', {
    session_id: sid, content: text.slice(0, 2000),
    source_msg_id: b.source_msg_id || null, created_at: nowStr(),
  });
  return ok({ ok: true, id: row.id });
});
route('DELETE', '/chat/findings/:id', function (req) { removeRow('chat_findings', req.match[1]); return ok({ ok: true }); });
route('PATCH', '/chat/sessions/:id/messages/:mid', function (req) {
  var sid = +req.match[1], mid = +req.match[2];
  var rows = tb('chat_messages').filter(function (m) { return m.id === mid && +m.session_id === sid; });
  if (!rows.length) return bad(404, '消息不存在');
  if (rows[0].role !== 'user') return bad(400, '只能编辑自己发出的消息');
  var text = String((req.body && req.body.content) || '').trim();
  if (!text) return bad(400, '消息内容为空');
  rows[0].content = text.slice(0, 4000);
  persist();
  return ok({ ok: true });
});
route('POST', '/chat/sessions/:id/messages/stream', function (req) {
  var prep = chatPrepare(+req.match[1], req.body || {});
  if (!prep) return bad(404, '会话不存在');
  if (prep.error) return bad(400, '消息内容为空');
  var sid = +req.match[1];
  return {
    sse: sseResponse(async function (send, wait) {
      var live = await llmStreamChat(send, llmChatMessages(sid), { maxTokens: 700 });
      var reply = (live.live && live.text) ? live.text : chatReplyText(prep.text);
      if (!(live.live && live.text)) await streamText(send, wait, reply);
      var fin = chatFinish(sid, prep.text, { reply: reply, llm: live });
      send({ type: 'done', id: fin.mid, title: fin.title,
        provider: live.live ? 'Ollama 本地' : '演示模型',
        model: live.live ? live.model : 'offline-demo',
        tokens_in: live.live ? (live.tokens_in || 0) : 700,
        tokens_out: live.live ? (live.tokens_out || reply.length) : reply.length });
    }),
  };
});
route('POST', '/chat/sessions/:id/messages', async function (req) {
  var prep = chatPrepare(+req.match[1], req.body || {});
  if (!prep) return bad(404, '会话不存在');
  if (prep.error) return bad(400, '消息内容为空');
  var live = await llmComplete(llmChatMessages(+req.match[1]), { maxTokens: 700 });
  var reply = (live.live && live.text) ? live.text : chatReplyText(prep.text);
  var fin = chatFinish(+req.match[1], prep.text, { reply: reply, llm: live });
  return ok(aiMeta(fin.reply, {
    id: fin.mid, title: fin.title, reply: fin.reply, saved: true,
    provider: live.live ? 'Ollama 本地' : '演示模型',
    model: live.live ? live.model : 'offline-demo',
  }));
});
route('POST', '/chat/sessions/:id/clear', function (req) {
  var sid = +req.match[1];
  tables.chat_messages = tb('chat_messages').filter(function (m) { return +m.session_id !== sid; });
  persist();
  return ok({ ok: true });
});
route('POST', '/chat/sessions/:id/export', function (req) {
  var s = findById('chat_sessions', req.match[1]);
  if (!s) return bad(404, '会话不存在');
  var msgs = tb('chat_messages').filter(function (m) { return +m.session_id === +s.id; }).sort(function (a, b) { return a.id - b.id; });
  var lines = ['# ' + (s.title || '对话'), ''];
  msgs.forEach(function (m) {
    lines.push('\n## ' + (m.role === 'user' ? '我' : 'AI') + '\n\n' + m.content);
  });
  return ok({ markdown: lines.join('\n'), title: s.title });
});
route('POST', '/chat/quick', async function (req) {
  var b = req.body || {};
  var q = String(b.content || '');
  var live = await llmComplete([
    { role: 'system', content: llmSystemPrompt('assistant', '这是快速问答：不落会话，回答控制在 300 字内。') },
    { role: 'user', content: q.slice(0, 2000) },
  ], { maxTokens: 450 });
  var text = (live.live && live.text) ? live.text : chatReplyText(q);
  return ok(aiMeta(text, {
    content: text, reply: text,
    provider: live.live ? 'Ollama 本地' : '演示模型',
    model: live.live ? live.model : 'offline-demo',
  }));
});
route('GET', '/chat/usage', function () {
  return ok(clone(C.usage) || { rows: [] });
});
/* 研流演示层 · 其余业务（画布 / 社区 / 论文快讯） */

/* ================================================================
 * 画布
 * ================================================================ */

var CV_BUILTIN = {
  topic: {
    name: '选题 → 综述 → 论证',
    nodes: [
      { node_key: 'n1', type: 'input', title: '研究方向', x: 40, y: 120,
        config: { text: '在 OpenFOAM 2406 中开发具备 Skill 机制的 LLM 智能体，并构建故障基准评测其修复能力' } },
      { node_key: 'n2', skill_id: 'academic-research-suite', type: 'skill', title: '科研框架', x: 320, y: 40,
        config: { inputs: { constraint: '1 个月交小论文，单机，两周一次组会' } } },
      { node_key: 'n3', skill_id: 'nature-academic-search', type: 'skill', title: '扩展检索', x: 620, y: 40,
        config: { inputs: { keywords: 'LLM agent, OpenFOAM, CFD repair, fault benchmark', venue: 'ASE / FSE' } } },
      { node_key: 'n4', skill_id: 'literature-survey-skill', type: 'skill', title: '综述与空白', x: 620, y: 200,
        config: { inputs: { known: 'ChatCFD\nTerminalCFD\n（待补充）' } } },
      { node_key: 'n5', skill_id: 'paper-spine', type: 'skill', title: '论证链诊断', x: 920, y: 200,
        config: { inputs: { motivation: '现有 LLM CFD 智能体缺乏分层评价体系', result: '5 方法 × 15 故障样本，Rule-based 60%，LLM 方法在 F1 边界语法故障 0/24' } } },
      { node_key: 'n6', type: 'output', title: '存入 Ideas', x: 1200, y: 200, config: { prefix: '## 画布产出' } },
    ],
    edges: [
      { source_key: 'n1', target_key: 'n2' }, { source_key: 'n2', target_key: 'n3' },
      { source_key: 'n3', target_key: 'n4' }, { source_key: 'n4', target_key: 'n5' },
      { source_key: 'n5', target_key: 'n6' },
    ],
  },
  write: {
    name: '草稿 → 润色 → 模拟评审',
    nodes: [
      { node_key: 'n1', type: 'input', title: '论文草稿', x: 40, y: 120,
        config: { text: '（贴入你当前的草稿或要点）' } },
      { node_key: 'n2', skill_id: 'paper-writing', type: 'skill', title: '主线与创新点', x: 320, y: 40,
        config: { inputs: { target: '短文，偏评测' } } },
      { node_key: 'n3', skill_id: 'nature-writing', type: 'skill', title: '学术表达重构', x: 620, y: 40,
        config: { inputs: { section: 'Introduction' } } },
      { node_key: 'n4', skill_id: 'nature-polishing', type: 'skill', title: '润色', x: 620, y: 220,
        config: { inputs: { style: '顶会系统论文' } } },
      { node_key: 'n5', skill_id: 'nature-reviewer', type: 'skill', title: '模拟审稿', x: 920, y: 130,
        config: { inputs: { venue: 'FSE 2026' } } },
      { node_key: 'n6', type: 'output', title: '评审结论', x: 1200, y: 130, config: {} },
    ],
    edges: [
      { source_key: 'n1', target_key: 'n2' }, { source_key: 'n2', target_key: 'n3' },
      { source_key: 'n3', target_key: 'n4' }, { source_key: 'n4', target_key: 'n5' },
      { source_key: 'n5', target_key: 'n6' },
    ],
  },
  slides: {
    name: '论文 → 组会汇报',
    nodes: [
      { node_key: 'n1', type: 'input', title: '本双周进展', x: 40, y: 120,
        config: { text: '（贴入这两周做完的事与卡点）' } },
      { node_key: 'n2', skill_id: 'nature-paper2ppt', type: 'skill', title: '汇报提纲', x: 320, y: 80,
        config: { inputs: { minutes: '15 分钟，面向导师与同门' } } },
      { node_key: 'n3', skill_id: 'presentation-skill', type: 'skill', title: '幻灯片设计', x: 640, y: 80,
        config: { inputs: { constraint: '最多 12 页' } } },
      { node_key: 'n4', type: 'output', title: '汇报材料', x: 940, y: 80, config: {} },
    ],
    edges: [
      { source_key: 'n1', target_key: 'n2' }, { source_key: 'n2', target_key: 'n3' },
      { source_key: 'n3', target_key: 'n4' },
    ],
  },
};

var cvTimers = {};

function cvTplSetting() {
  var rows = tb('settings').filter(function (s) { return s.key === 'canvas_user_templates'; });
  if (!rows.length) return [];
  try {
    var data = JSON.parse(rows[0].value || '[]');
    return Array.isArray(data) ? data.filter(function (t) { return t && t.key && t.name; }) : [];
  } catch (e) { return []; }
}
function cvWriteTplSetting(items) {
  var rows = tb('settings').filter(function (s) { return s.key === 'canvas_user_templates'; });
  var val = JSON.stringify(items);
  if (rows.length) rows[0].value = val;
  else tb('settings').push({ key: 'canvas_user_templates', value: val });
  persist();
}
function cvAllTpls() {
  var out = {};
  Object.keys(CV_BUILTIN).forEach(function (k) {
    out[k] = { name: CV_BUILTIN[k].name, nodes: CV_BUILTIN[k].nodes, edges: CV_BUILTIN[k].edges, builtin: true, created_at: '' };
  });
  cvTplSetting().forEach(function (t) {
    out[t.key] = { name: t.name, nodes: t.nodes || [], edges: t.edges || [], builtin: false, created_at: t.created_at || '' };
  });
  return out;
}
function cvTplList() {
  var all = cvAllTpls();
  return Object.keys(all).map(function (k) {
    return { key: k, name: all[k].name, node_count: (all[k].nodes || []).length, builtin: all[k].builtin, created_at: all[k].created_at };
  });
}
function cvParseNode(n) {
  var cfg = {};
  try { cfg = JSON.parse(n.config_json || '{}') || {}; } catch (e) { cfg = {}; }
  return { id: n.id, canvas_id: +n.canvas_id, node_key: n.node_key, type: n.type, skill_id: n.skill_id,
    title: n.title, x: n.x, y: n.y, config: cfg, config_json: n.config_json };
}
function cvNodes(cid) {
  return tb('canvas_nodes').filter(function (n) { return +n.canvas_id === +cid; }).map(cvParseNode);
}
function cvEdges(cid) {
  return clone(tb('canvas_edges').filter(function (e) { return +e.canvas_id === +cid; }));
}
function cvFind(cid) {
  return tb('canvases').filter(function (c) { return +c.id === +cid; })[0] || null;
}
function cvTopo(nodes, edges) {
  var byKey = {}, indeg = {}, adj = {};
  nodes.forEach(function (n) { byKey[n.node_key] = n; indeg[n.node_key] = 0; adj[n.node_key] = []; });
  edges.forEach(function (e) {
    if (byKey[e.source_key] && byKey[e.target_key] && e.source_key !== e.target_key) {
      adj[e.source_key].push(e.target_key); indeg[e.target_key] += 1;
    }
  });
  var q = nodes.filter(function (n) { return indeg[n.node_key] === 0; }).map(function (n) { return n.node_key; });
  var order = [];
  while (q.length) {
    var k = q.shift(); order.push(byKey[k]);
    adj[k].forEach(function (t) { indeg[t] -= 1; if (indeg[t] === 0) q.push(t); });
  }
  nodes.forEach(function (n) { if (order.indexOf(n) < 0) order.push(n); });
  return order;
}
function cvLatestOutput(cid, key) {
  var runs = tb('canvas_runs').filter(function (r) { return +r.canvas_id === +cid; }).map(function (r) { return +r.id; });
  var best = null;
  tb('canvas_node_outputs').forEach(function (o) {
    if (o.node_key !== key || runs.indexOf(+o.run_id) < 0) return;
    if ((o.status || 'done') === 'error') return;
    if (!best || +o.id > +best.id) best = o;
  });
  return best ? best.output_text : '';
}
function cvUpstreamText(cid, node, edges, got) {
  var ups = edges.filter(function (e) { return e.target_key === node.node_key; });
  return ups.map(function (e) {
    return got[e.source_key] !== undefined ? got[e.source_key] : cvLatestOutput(cid, e.source_key);
  }).filter(Boolean).join('\n\n');
}
function cvSkill(id) {
  var all = (C.canvasSkills && C.canvasSkills.skills) || [];
  for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
  return null;
}
var CV_FLAVOR = {
  'academic-research-suite': function (cfg, up) {
    var c = (cfg.inputs && cfg.inputs.constraint) || '未填写约束';
    var t = (cfg.inputs && cfg.inputs.topic) || (up ? up.slice(0, 40) : '上游方向');
    return '## 科研框架（演示）\n\n**研究方向**：' + t + '\n**约束**：' + c + '\n\n1. 候选问题 A：把模糊方向收敛成一个可验证命题，先写清「输入 → 干预 → 可观测指标」。\n2. 候选问题 B：以现有基线做对照，明确本方法的增量到底发生在哪一层。\n3. 候选问题 C：先做小样本基准，再谈泛化；避免一开始就承诺大规模实验。\n\n**验证路径**：先跑通最小闭环（样例 → 指标 → 结论），再扩展样本量与消融。';
  },
  'nature-academic-search': function (cfg) {
    var kw = (cfg.inputs && cfg.inputs.keywords) || '待补充关键词';
    return '## 扩展检索（演示）\n\n**检索式**：' + kw + '\n\n- 关键词拆分：任务 / 方法 / 评测 / 应用域，各取 2-3 个同义词。\n- 建议数据库：arXiv + 学会论文库 + 综述回溯（雪球法）。\n- 筛选顺序：近三年优先 → 看摘要结论 → 只保留可复现或可对照的工作。\n\n> 演示环境不联网检索，以上为方法提示。';
  },
  'literature-survey-skill': function (cfg) {
    var known = (cfg.inputs && cfg.inputs.known) || '（未提供已知工作）';
    return '## 综述与空白（演示）\n\n**已覆盖的工作**：\n' + known + '\n\n**初步空白判断**：\n1. 多数工作报告了成功率，但缺少分层归因（执行 / 数值 / 物理）。\n2. 评测样本量偏小，跨求解器泛化证据不足。\n3. 「失败后如何修复」常被一笔带过，缺少可复核的修复轨迹。\n\n**下一步**：把空白 1 写成可度量的基准设计，作为论文的核心贡献点。';
  },
  'paper-spine': function (cfg) {
    var m = (cfg.inputs && cfg.inputs.motivation) || '（待填动机）';
    var r = (cfg.inputs && cfg.inputs.result) || '（待填结果）';
    return '## 论证链诊断（演示）\n\n- 动机：' + m + '\n- 结果：' + r + '\n\n**链条检查**：\n1. 动机 → 问题：是否说清了「不做会怎样」？当前偏弱，建议补一个具体失败案例。\n2. 问题 → 方法：方法的三层设计要能一一对应前面的痛点。\n3. 方法 → 结果：0/24 这类边界数字很有说服力，务必给出判定标准。\n4. 结果 → 结论：避免把单基准结论外推到「通用智能体」。';
  },
  'nature-reviewer': function (cfg) {
    var v = (cfg.inputs && cfg.inputs.venue) || '目标期刊';
    return '## 模拟审稿（演示）\n\n**投稿目标**：' + v + '\n**总体评价**：Weak Accept → Borderline（演示评分）\n\n**主要问题**\n1. 评测规模偏小，建议补充跨版本 / 跨求解器的稳健性。\n2. 分层评价体系的「层间判定」缺少一致性检验（双人标注 + Kappa）。\n3. 与基线对比时应固定提示词与预算，避免「投入不对等」的质疑。\n\n**小问题**：相关工作的分类维度可以再收敛，避免三类互相重叠。';
  },
  'paper-writing': function () {
    return '## 主线与创新点（演示）\n\n**一句话主线**：把「能不能修」拆成「先定位层，再修参数」，用故障基准证明分层策略的增益。\n\n**三个创新点**\n1. 分层故障归因：执行 / 数值 / 物理三层，可独立评测。\n2. 反馈驱动的多轮修复：报错与残差作为信号，而非一次性生成。\n3. 可复核的基准：固定样本、固定预算、公开判定脚本。';
  },
  'nature-writing': function (cfg) {
    var sec = (cfg.inputs && cfg.inputs.section) || 'Introduction';
    return '## 学术表达重构 · ' + sec + '（演示）\n\n**改写要点**\n1. 开头用领域事实建立紧迫性，而不是先介绍自己的系统。\n2. 第二段明确「已有方法缺什么」，每句只做一件事。\n3. 贡献列表用动词开头，与控制实验一一对应。\n\n**示范句**：Existing agents report end-to-end success rates, yet leave the failure layer unexamined; we close this gap with a three-tier fault benchmark.';
  },
  'nature-polishing': function (cfg) {
    var st = (cfg.inputs && cfg.inputs.style) || '学术风格';
    return '## 润色（演示 · ' + st + '）\n\n- 原句：We do many experiments and the results are good.\n- 改句：Across five baselines and fifteen fault cases, the proposed agent raises the repair rate from 60% to 78%.\n\n**通用建议**：能用量化就量化；被动与主动保持一致；每段一个主张。';
  },
  'nature-paper2ppt': function (cfg) {
    var m = (cfg.inputs && cfg.inputs.minutes) || '15 分钟';
    return '## 汇报提纲（演示 · ' + m + '）\n\n1. 问题与动机（2 页）：一个真实失败案例。\n2. 方法（3 页）：分层定位 + 反馈修复。\n3. 实验（3 页）：主结果、消融、失败分析。\n4. 结论与计划（2 页）：下一步补跨求解器实验。';
  },
  'presentation-skill': function (cfg) {
    var c = (cfg.inputs && cfg.inputs.constraint) || '不超过 12 页';
    return '## 幻灯片设计（演示 · ' + c + '）\n\n- 每页只放一个论点，标题写成完整句子。\n- 图表优先：一张主结果图占半页，注释直接标出差距。\n- 备份页放实验设置与额外消融，答疑时再翻。';
  },
};
function cvFillTpl(tpl, inputs, upstream) {
  return String(tpl || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/g, function (_, k) {
    if (k === 'upstream') return upstream || '（无上游输入）';
    var v = inputs && inputs[k];
    return v != null && v !== '' ? String(v) : '（未填写）';
  });
}
function cvNodeMessages(node, upstream) {
  var sk = cvSkill(node.skill_id);
  var cfg = node.config || {};
  var inputs = cfg.inputs || {};
  var up = String(upstream || '').slice(0, 2500);
  if (sk && sk.prompt) {
    return [
      { role: 'system', content: (sk.system || '你是科研工作流中的技能节点。') + '\n只输出 Markdown 结果，不要说明你是模型，也不要输出寒暄；不要把整段结果包在 ``` 代码块里。' },
      { role: 'user', content: cvFillTpl(sk.prompt, inputs, up) },
    ];
  }
  return [
    { role: 'system', content: '你是科研工作流中的技能节点「' + (node.title || node.skill_id || '') + '」，请基于输入产出 Markdown 结果。' },
    { role: 'user', content: '节点输入：\n' + JSON.stringify(inputs, null, 1) + '\n\n上游输出：\n' + (up || '（无上游输入）') },
  ];
}
function cvOutputText(node, upstream) {
  var cfg = node.config || {};
  if ((node.type || 'skill') === 'input') return String(cfg.text || '（空输入）');
  if ((node.type || 'skill') === 'output') {
    return (cfg.prefix || '## 画布产出') + '\n\n' + (upstream || '（上游没有输出）');
  }
  var fn = CV_FLAVOR[node.skill_id];
  var body = fn ? fn(cfg, upstream) : '## ' + (node.title || node.skill_id || '节点') + '（演示）\n\n' + (upstream ? '基于上游产出整理：\n\n' + upstream.slice(0, 600) : '暂无上游输入。');
  return body + '\n\n> 离线演示输出：本机未启用 Ollama 时使用内置示例。';
}
function cvInsertOutput(runId, nodeKey, inputText, text, idx, llm) {
  var live = !!(llm && llm.live);
  var row = {
    id: nextId('canvas_node_outputs'), run_id: runId, node_key: nodeKey,
    input_text: inputText || '', output_text: text, provider: live ? 'Ollama 本地' : '演示模型', model: live ? llm.model : 'offline-demo',
    tokens_in: live ? (llm.tokens_in || Math.round((inputText || '').length / 2)) : Math.round((inputText || '').length / 2),
    tokens_out: live ? (llm.tokens_out || Math.round(text.length / 2)) : Math.round(text.length / 2),
    elapsed_ms: live ? (llm.elapsed_ms || 0) : 500 + (idx + 1) * 120, created_at: nowStr(), status: 'done', error_json: null,
  };
  tb('canvas_node_outputs').push(row);
  persist();
  return row;
}
function cvStartRun(cid, plan, edges, seeded) {
  var runId = nextId('canvas_runs');
  tb('canvas_runs').push({
    id: runId, canvas_id: +cid, scope: plan.scope || 'all', status: 'running',
    started_at: nowStr(), finished_at: null,
  });
  persist();
  var got = seeded || {};
  cvTimers[runId] = [];
  (async function () {
    for (var i = 0; i < plan.nodes.length; i++) {
      await new Promise(function (res) { setTimeout(res, 350); });
      var run = findById('canvas_runs', runId);
      if (!run || run.status !== 'running') { delete cvTimers[runId]; return; }
      var node = plan.nodes[i];
      var upstream = cvUpstreamText(cid, node, edges, got);
      var type = node.type || 'skill';
      var text = '', meta = null;
      if (type === 'input' || type === 'output') {
        text = cvOutputText(node, upstream);
      } else {
        var live = await llmComplete(cvNodeMessages(node, upstream), { maxTokens: 600, temperature: 0.4 });
        var cur = findById('canvas_runs', runId);
        if (!cur || cur.status !== 'running') { delete cvTimers[runId]; return; }
        if (live.live && live.text) { text = live.text; meta = live; }
        else text = cvOutputText(node, upstream);
      }
      got[node.node_key] = text;
      cvInsertOutput(runId, node.node_key, upstream, text, i, meta);
      if (i === plan.nodes.length - 1) {
        var fin = findById('canvas_runs', runId);
        if (fin && fin.status === 'running') {
          fin.status = 'done';
          fin.finished_at = nowStr();
        }
        delete cvTimers[runId];
        persist();
      }
    }
  })();
  return runId;
}

route('GET', '/canvas/templates', function () {
  return ok({ templates: cvTplList() });
});
route('DELETE', '/canvas/templates/:key', function (req) {
  var key = req.match[1];
  var items = cvTplSetting();
  var kept = items.filter(function (t) { return t.key !== key; });
  if (kept.length === items.length) return bad(404, '模板不存在或为内置模板');
  cvWriteTplSetting(kept);
  return ok({ ok: true });
});
route('GET', '/canvas/skills', function () {
  return ok(clone(C.canvasSkills) || { skills: [], categories: [] });
});
route('POST', '/canvas/skills', function (req) {
  var b = req.body || {};
  if (!b.id) return bad(400, 'id required');
  var sk = clone(b);
  sk.source = 'custom';
  var pack = clone(C.canvasSkills) || { skills: [], categories: [] };
  pack.skills = (pack.skills || []).filter(function (s) { return s.id !== sk.id; });
  pack.skills.push(sk);
  return ok({ skill: sk, skills: pack.skills });
});
route('DELETE', '/canvas/skills/:skill_id', function () {
  return bad(404, '只能删除自定义 skill（演示环境没有可删的自定义技能）');
});
route('POST', '/canvas/skills/reload', function () {
  return ok({ skills: (clone(C.canvasSkills) || {}).skills || [] });
});
route('POST', '/canvas/skills/:skill_id/run', async function (req) {
  var sid = req.match[1];
  var sk = cvSkill(sid);
  var name = sk ? sk.name : sid;
  var live = await llmComplete(cvNodeMessages({ skill_id: sid, title: name, config: {} }, ''), { maxTokens: 500 });
  var fallback = '## ' + name + '（演示）\n\n演示环境不调用真实模型；这里仅回显技能调用成功，用来演示「技能可被外部 HTTP 调用」的形态。\n\n> 离线演示输出：未调用真实模型。';
  return ok({
    ok: true, skill_id: sid,
    output: (live.live && live.text) ? live.text : fallback,
    model: live.live ? live.model : 'offline-demo',
    provider: live.live ? 'Ollama 本地' : '演示模型',
    tokens_in: live.live ? (live.tokens_in || 0) : 0,
    tokens_out: live.live ? (live.tokens_out || 0) : 0,
  });
});
route('GET', '/canvas/skills/github', function () {
  var g = clone(C.skillsGithub) || { ok: true, root: 'skills/开源仓库', count: 0, repos: [], skills: [] };
  g.ok = true;
  return ok(g);
});
route('POST', '/canvas/skills/github/clone', function () {
  return ok({ ok: false, message: '演示环境不联网克隆仓库；线上的「技能市场」才接通这一能力。' });
});
route('POST', '/canvas/skills/github/reload', function () {
  return ok({ ok: true, count: 0 });
});
route('GET', '/canvas/skills/github/:skill_id/source', function () {
  return bad(404, '演示环境没有克隆下来的开源技能');
});
route('GET', '/canvas/skills/github/:skill_id/files', function () {
  return bad(404, '演示环境没有克隆下来的开源技能');
});
route('GET', '/canvas/skills/github/:skill_id/file', function () {
  return bad(404, '演示环境没有克隆下来的开源技能');
});
route('GET', '/canvas/dify/openapi', function () {
  return ok({
    openapi: '3.0.0',
    info: { title: '研流画布技能 API（演示）', version: 'demo',
      description: '演示环境返回占位 schema；线上部署后这里会列出全部技能的真实 OpenAPI 定义，可直接导入 Dify 作为自定义工具。' },
    paths: {},
  });
});
route('POST', '/canvas/dify/ping', function (req) {
  var b = req.body || {};
  if (!b.base_url) return ok({ ok: false, message: '先填 Dify 的 API 地址，例如 http://localhost/v1' });
  return ok({ ok: false, message: '演示环境不发起网络探测；线上部署后会真实探测该地址。' });
});
route('POST', '/canvas/auto', function (req) {
  var b = req.body || {};
  var topic = String(b.topic || '').trim();
  if (!topic) return bad(400, '先给个选题，例如「ai单元测试」');
  var constraint = String(b.constraint || '').trim() || '1-3 个月出结果，单机可跑';
  var defs = [
    { key: 'n1', type: 'input', title: '选题', config: { text: topic } },
    { key: 'n2', skill_id: 'academic-research-suite', title: '研究框架', inputs: { topic: topic, constraint: constraint } },
    { key: 'n3', skill_id: 'literature-survey-skill', title: '综述与空白', inputs: { known: '（待补充已知工作）' } },
    { key: 'n4', skill_id: 'paper-spine', title: '论证链', inputs: { motivation: '（待填）', result: '（待填）' } },
    { key: 'n5', skill_id: 'nature-reviewer', title: '模拟审稿', inputs: { venue: '（目标会议/期刊）' } },
  ];
  var nodes = defs.map(function (d, i) {
    return {
      node_key: d.key, type: d.type || 'skill', skill_id: d.skill_id || null, title: d.title,
      x: 40 + i * 260, y: 80 + (i % 2) * 180,
      config: d.inputs ? { inputs: d.inputs } : d.config,
    };
  });
  var edges = [];
  for (var i = 1; i < defs.length; i++) edges.push({ source_key: defs[i - 1].key, target_key: defs[i].key });
  var name = (topic.slice(0, 12) || '选题') + ' · 演示编排';
  var rationale = '演示环境不调用真实模型：按「定问题 → 查空白 → 论证链 → 模拟审稿」的通用流水线搭了一条保底编排。';
  var id = null;
  if (b.save) {
    id = nextId('canvases');
    var ts = nowStr();
    tb('canvases').push({ id: id, name: name, template: 'auto', created_at: ts, updated_at: ts });
    nodes.forEach(function (n) {
      tb('canvas_nodes').push({
        id: nextId('canvas_nodes'), canvas_id: id, node_key: n.node_key, type: n.type,
        skill_id: n.skill_id, title: n.title, x: n.x, y: n.y, config_json: JSON.stringify(n.config),
      });
    });
    edges.forEach(function (e) {
      tb('canvas_edges').push({ id: nextId('canvas_edges'), canvas_id: id, source_key: e.source_key, target_key: e.target_key });
    });
    persist();
  }
  return ok({ ok: true, id: id, name: name, nodes: nodes, edges: edges, rationale: rationale, dropped: [], fallback: true });
});
route('POST', '/canvas/:id/chat/stream', function (req) {
  var cid = +req.match[1];
  var cv = cvFind(cid);
  if (!cv) return bad(404, 'canvas not found');
  var text = String((req.body || {}).instruction || '').trim();
  var history = (req.body || {}).history || [];
  return { raw: sseResponse(function (send, wait) {
    return (async function () {
      send({ type: 'stage', label: '解析画布', detail: '读取 ' + cvNodes(cid).length + ' 个节点' });
      var nodes = cvNodes(cid);
      var edges = cvEdges(cid);
      var nodeLines = nodes.map(function (n) { return '- ' + (n.title || n.skill_id || n.node_key) + '（' + (n.skill_id || n.type) + '）'; }).join('\n');
      var msgs = [
        { role: 'system', content: llmSystemPrompt('assistant', '你在协助编排科研工作流画布。只给建议，不声称已改动画布。') +
          '\n\n当前画布「' + (cv.name || '') + '」节点：\n' + (nodeLines || '（空）') + '\n连线 ' + edges.length + ' 条。' },
      ];
      (Array.isArray(history) ? history : []).slice(-6).forEach(function (m) {
        if (m && m.content) msgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content).slice(0, 800) });
      });
      msgs.push({ role: 'user', content: text.slice(0, 2000) });
      var live = await llmComplete(msgs, { maxTokens: 600 });
      send({ type: 'stage', label: '生成操作', detail: live.live ? ('Ollama 本地 · ' + live.model) : '离线演示，不改动画布结构' });
      await wait(250);
      var fallback = canvasChatDone(text);
      send({ type: 'done',
        reply: (live.live && live.text) ? live.text : fallback.reply,
        applied: [],
        plan: live.live ? ['读取画布节点与连线', '给出可执行的编排建议（未自动应用到画布）'] : fallback.plan,
        suggests: fallback.suggests,
        elapsed_ms: live.live ? live.elapsed_ms : 820, run: null });
    })();
  }) };
});
route('POST', '/canvas/:id/chat', async function (req) {
  var cid = +req.match[1];
  var cv = cvFind(cid);
  if (!cv) return bad(404, 'canvas not found');
  var text = String((req.body || {}).instruction || '').trim();
  var live = await llmComplete([
    { role: 'system', content: llmSystemPrompt('assistant', '你在协助编排科研工作流画布。只给建议，不声称已改动画布。') },
    { role: 'user', content: text.slice(0, 2000) },
  ], { maxTokens: 600 });
  return ok({
    ok: true,
    reply: (live.live && live.text) ? live.text : '演示环境不调用真实模型；请在右侧面板直接编辑节点。',
    applied: [], elapsed_ms: live.live ? live.elapsed_ms : 300,
    provider: live.live ? 'Ollama 本地' : '演示模型',
    model: live.live ? live.model : 'offline-demo',
  });
});
route('POST', '/canvas/runs/:id/cancel', function (req) {
  var run = findById('canvas_runs', +req.match[1]);
  if (!run) return bad(404, 'run not found');
  if (run.status !== 'running' && run.status !== 'queued') {
    return ok({ ok: false, status: run.status, message: '这次运行已经结束了' });
  }
  (cvTimers[run.id] || []).forEach(function (t) { clearTimeout(t); });
  delete cvTimers[run.id];
  run.status = 'cancelled';
  run.finished_at = nowStr();
  persist();
  return ok({ ok: true, status: 'cancelling', message: '已请求取消，已完成的节点记录保留' });
});
route('GET', '/canvas/runs/:id', function (req) {
  var run = findById('canvas_runs', +req.match[1]);
  if (!run) return bad(404, 'run not found');
  if ((run.status === 'running' || run.status === 'queued') && !cvTimers[run.id]) {
    run.status = 'failed';
    run.finished_at = nowStr();
    run.stale = true;
    run.message = '上次运行随页面刷新中断了，没有留下结果。重跑一次即可。';
    persist();
  }
  var outs = tb('canvas_node_outputs')
    .filter(function (o) { return +o.run_id === +run.id; })
    .sort(function (a, b) { return a.id - b.id; })
    .map(function (o) { var c = clone(o); c.ok = (o.status || 'done') !== 'error'; return c; });
  var r = clone(run);
  r.node_count = outs.length;
  return ok({ run: r, outputs: outs });
});
route('GET', '/canvas/:id/stats', function (req) {
  var cid = +req.match[1];
  if (!cvFind(cid)) return bad(404, 'canvas not found');
  var nDays = Math.max(1, Math.min(parseInt(req.query.get('days') || '7', 10) || 7, 90));
  var dayList = [];
  var d = new Date();
  d.setHours(0, 0, 0, 0);
  for (var i = nDays - 1; i >= 0; i--) {
    var x = new Date(d.getTime() - i * 86400000);
    dayList.push(ymd(x));
  }
  var runs = tb('canvas_runs').filter(function (r) {
    return +r.canvas_id === cid && String(r.started_at || '').slice(0, 10) >= dayList[0];
  });
  var outs = tb('canvas_node_outputs').filter(function (o) {
    var run = findById('canvas_runs', o.run_id);
    return run && +run.canvas_id === cid && String(o.created_at || '').slice(0, 10) >= dayList[0];
  });
  var series = { active_users: [], runs: [], tokens: [], avg_calls: [], done: [], failed: [] };
  dayList.forEach(function (day) {
    var rs = runs.filter(function (r) { return String(r.started_at || '').slice(0, 10) === day; });
    var n = rs.length;
    series.runs.push(n);
    series.done.push(rs.filter(function (r) { return r.status === 'done'; }).length);
    series.failed.push(rs.filter(function (r) { return r.status === 'failed'; }).length);
    series.active_users.push(n > 0 ? 1 : 0);
    series.avg_calls.push(n);
    var t = outs.filter(function (o) { return String(o.created_at || '').slice(0, 10) === day; })
      .reduce(function (a, o) { return a + num(o.tokens_in) + num(o.tokens_out); }, 0);
    series.tokens.push(t);
  });
  var totalRuns = series.runs.reduce(function (a, n) { return a + n; }, 0);
  return ok({
    canvas_id: cid, days: dayList, series: series,
    totals: {
      runs: totalRuns, tokens: series.tokens.reduce(function (a, n) { return a + n; }, 0),
      done: series.done.reduce(function (a, n) { return a + n; }, 0),
      failed: series.failed.reduce(function (a, n) { return a + n; }, 0),
      active_days: series.active_users.reduce(function (a, n) { return a + n; }, 0),
      avg_calls: Math.round((totalRuns / nDays) * 100) / 100,
    },
    scope: {
      active_users: '本机单用户口径：当天有运行记 1，否则 0。',
      runs: '按 canvas_runs.started_at 的日期分组计数，含成功、失败与取消。',
      tokens: 'tokens_in + tokens_out 求和；演示数据为占位值。',
      avg_calls: '单用户口径下等于当天运行次数；卡片数值为区间日均值。',
    },
  });
});
route('GET', '/canvas/:id/runs', function (req) {
  var cid = +req.match[1];
  if (!cvFind(cid)) return bad(404, 'canvas not found');
  var runs = tb('canvas_runs').filter(function (r) { return +r.canvas_id === cid; })
    .sort(function (a, b) { return b.id - a.id; })
    .slice(0, 20)
    .map(function (r) {
      var c = clone(r);
      c.out_count = tb('canvas_node_outputs').filter(function (o) { return +o.run_id === +r.id; }).length;
      return c;
    });
  return ok({ runs: runs });
});
route('GET', '/canvas', function () {
  var canvases = tb('canvases').slice().sort(function (a, b) {
    return String(b.updated_at || '').localeCompare(String(a.updated_at || '')) || (b.id - a.id);
  }).map(function (c) {
    var row = clone(c);
    row.node_count = tb('canvas_nodes').filter(function (n) { return +n.canvas_id === +c.id; }).length;
    return row;
  });
  return ok({ canvases: canvases, templates: cvTplList() });
});
route('POST', '/canvas', function (req) {
  var b = req.body || {};
  var tplKey = b.template || null;
  var tpl = tplKey ? cvAllTpls()[tplKey] : null;
  var name = String(b.name || '').trim();
  if ((!name || name === '新画布') && tpl) name = tpl.name;
  if (!name) name = '新画布';
  var ts = nowStr();
  var cid = nextId('canvases');
  tb('canvases').push({ id: cid, name: name, template: tplKey, created_at: ts, updated_at: ts });
  if (tpl) {
    (tpl.nodes || []).forEach(function (n) {
      tb('canvas_nodes').push({
        id: nextId('canvas_nodes'), canvas_id: cid, node_key: n.node_key, type: n.type || 'skill',
        skill_id: n.skill_id || null, title: n.title || '', x: n.x || 0, y: n.y || 0,
        config_json: JSON.stringify(n.config || {}),
      });
    });
    (tpl.edges || []).forEach(function (e) {
      tb('canvas_edges').push({ id: nextId('canvas_edges'), canvas_id: cid, source_key: e.source_key, target_key: e.target_key });
    });
  }
  persist();
  return ok({ id: cid, name: name });
});
route('GET', '/canvas/:id', function (req) {
  var cid = +req.match[1];
  var c = cvFind(cid);
  if (!c) return bad(404, 'canvas not found');
  var runs = tb('canvas_runs').filter(function (r) { return +r.canvas_id === cid; })
    .sort(function (a, b) { return b.id - a.id; }).slice(0, 10)
    .map(function (r) {
      var x = clone(r);
      x.out_count = tb('canvas_node_outputs').filter(function (o) { return +o.run_id === +r.id; }).length;
      return x;
    });
  var maxRunId = 0;
  tb('canvas_runs').forEach(function (r) { if (+r.canvas_id === cid) maxRunId = Math.max(maxRunId, +r.id); });
  var latest = tb('canvas_node_outputs').filter(function (o) { return +o.run_id === maxRunId; }).map(function (o) {
    var x = clone(o);
    x.ok = (o.status || 'done') !== 'error';
    x.error = o.error_json ? (function () { try { return JSON.parse(o.error_json); } catch (e) { return null; } })() : null;
    return x;
  });
  return ok({ canvas: clone(c), nodes: cvNodes(cid), edges: cvEdges(cid), runs: runs, latest: latest });
});
route('PATCH', '/canvas/:id', function (req) {
  var cid = +req.match[1];
  var c = cvFind(cid);
  if (!c) return bad(404, 'canvas not found');
  var name = String((req.body || {}).name || '').trim();
  if (!name) return bad(422, '画布名不能为空');
  c.name = name;
  c.updated_at = nowStr();
  persist();
  return ok({ ok: true, canvas: { id: c.id, name: c.name, updated_at: c.updated_at } });
});
route('POST', '/canvas/:id/save', function (req) {
  var cid = +req.match[1];
  var c = cvFind(cid);
  if (!c) return bad(404, 'canvas not found');
  var b = req.body || {};
  if (b.name) c.name = String(b.name);
  c.updated_at = nowStr();
  tables.canvas_nodes = tb('canvas_nodes').filter(function (n) { return +n.canvas_id !== cid; });
  tables.canvas_edges = tb('canvas_edges').filter(function (e) { return +e.canvas_id !== cid; });
  (b.nodes || []).forEach(function (n) {
    tb('canvas_nodes').push({
      id: nextId('canvas_nodes'), canvas_id: cid, node_key: n.node_key, type: n.type || 'skill',
      skill_id: n.skill_id || null, title: n.title || '', x: n.x || 0, y: n.y || 0,
      config_json: JSON.stringify(n.config || {}),
    });
  });
  (b.edges || []).forEach(function (e) {
    tb('canvas_edges').push({ id: nextId('canvas_edges'), canvas_id: cid, source_key: e.source_key, target_key: e.target_key });
  });
  persist();
  return ok({ ok: true, saved: (b.nodes || []).length });
});
route('POST', '/canvas/:id/save-as-template', function (req) {
  var cid = +req.match[1];
  if (!cvFind(cid)) return bad(404, 'canvas not found');
  var nodes = cvNodes(cid);
  if (!nodes.length) return bad(400, '空画布不能存为模板');
  var items = cvTplSetting();
  var name = String((req.body || {}).name || '未命名模板').trim().slice(0, 40) || '未命名模板';
  var snapshot = {
    name: name,
    nodes: nodes.map(function (n) {
      return { node_key: n.node_key, type: n.type || 'skill', skill_id: n.skill_id || null, title: n.title || '', x: n.x || 0, y: n.y || 0, config: n.config || {} };
    }),
    edges: cvEdges(cid).map(function (e) { return { source_key: e.source_key, target_key: e.target_key }; }),
  };
  var same = items.filter(function (t) { return t.name === name; })[0];
  var key;
  if (same) {
    key = same.key;
    items = items.map(function (t) { return t.name === name ? { name: snapshot.name, key: key, created_at: t.created_at || nowStr(), nodes: snapshot.nodes, edges: snapshot.edges } : t; });
  } else {
    var used = {};
    items.forEach(function (t) { used[t.key] = true; });
    var i = 1;
    while (used['u' + i]) i++;
    key = 'u' + i;
    items.push({ name: snapshot.name, key: key, created_at: nowStr(), nodes: snapshot.nodes, edges: snapshot.edges });
  }
  cvWriteTplSetting(items);
  return ok({ key: key, name: name, node_count: snapshot.nodes.length });
});
route('DELETE', '/canvas/:id', function (req) {
  var cid = +req.match[1];
  if (!cvFind(cid)) return bad(404, 'canvas not found');
  var runIds = tb('canvas_runs').filter(function (r) { return +r.canvas_id === cid; }).map(function (r) { return +r.id; });
  runIds.forEach(function (rid) {
    (cvTimers[rid] || []).forEach(function (t) { clearTimeout(t); });
    delete cvTimers[rid];
  });
  tables.canvases = tb('canvases').filter(function (c) { return +c.id !== cid; });
  tables.canvas_nodes = tb('canvas_nodes').filter(function (n) { return +n.canvas_id !== cid; });
  tables.canvas_edges = tb('canvas_edges').filter(function (e) { return +e.canvas_id !== cid; });
  tables.canvas_runs = tb('canvas_runs').filter(function (r) { return +r.canvas_id !== cid; });
  tables.canvas_node_outputs = tb('canvas_node_outputs').filter(function (o) { return runIds.indexOf(+o.run_id) < 0; });
  persist();
  return ok({ ok: true });
});
route('POST', '/canvas/:id/run', function (req) {
  var cid = +req.match[1];
  if (!cvFind(cid)) return bad(404, 'canvas not found');
  var nodes = cvNodes(cid);
  var edges = cvEdges(cid);
  if (!nodes.length) return bad(400, '画布为空');
  var b = req.body || {};
  var order = cvTopo(nodes, edges);
  var seeded = {};
  var planNodes = order;
  if (b.node_key) {
    var target = nodes.filter(function (n) { return n.node_key === b.node_key; })[0];
    if (!target) return bad(404, 'node not found');
    if (b.force) {
      var seen = {};
      var stack = [target.node_key];
      while (stack.length) {
        var k = stack.pop();
        edges.forEach(function (e) {
          if (e.target_key === k && !seen[e.source_key]) { seen[e.source_key] = true; stack.push(e.source_key); }
        });
      }
      planNodes = order.filter(function (n) { return n.node_key === target.node_key || seen[n.node_key]; });
    } else {
      edges.forEach(function (e) {
        if (e.target_key === target.node_key) seeded[e.source_key] = cvLatestOutput(cid, e.source_key);
      });
      planNodes = [target];
    }
  }
  var runId = cvStartRun(cid, { scope: b.node_key || 'all', nodes: planNodes }, edges, seeded);
  return ok({ run_id: runId, status: 'running', nodes: planNodes.map(function (n) { return n.node_key; }), scope: b.node_key || 'all' });
});
route('POST', '/canvas/:id/output/save', function (req) {
  var cid = +req.match[1];
  if (!cvFind(cid)) return bad(404, 'canvas not found');
  var b = req.body || {};
  var runIds = tb('canvas_runs').filter(function (r) { return +r.canvas_id === cid; }).map(function (r) { return +r.id; });
  var hit = null;
  tb('canvas_node_outputs').forEach(function (o) {
    if (o.node_key === b.node_key && runIds.indexOf(+o.run_id) >= 0 && (!hit || +o.id > +hit.id)) hit = o;
  });
  if (!hit) return bad(404, '该节点还没有运行输出');
  if ((hit.status || 'done') === 'error' || !String(hit.output_text || '').trim()) {
    return bad(409, '这个节点最后一次运行没有可用产出，先重跑拿到结果再存');
  }
  var text = hit.output_text;
  var ts = nowStr();
  var title = b.title || ('画布产出 · ' + b.node_key + ' · ' + ts.slice(0, 10));
  if (b.target === 'idea') {
    var nid = nextId('ideas');
    tb('ideas').push({
      id: nid, title: title, one_liner: text.slice(0, 200), direction: '画布', novelty: 0, feasibility: 0,
      impact: 0, effort: 0, status: 'captured', notes: text, created_at: ts, updated_at: ts, category: null,
    });
    persist();
    return ok({ ok: true, target: 'idea', id: nid });
  }
  if (b.target === 'literature') {
    var lid = nextId('literature');
    tb('literature').push({
      id: lid, title: title, authors: '画布产出', year: null, venue: '', url: '', status: 'todo',
      rating: 0, relevance: 0, notes: text, tags: '', idea_id: null, created_at: ts, updated_at: ts,
      doi: '', source_key: '', collections: '', pdf_path: '', gloss_id: '', openalex_id: '', abstract: '',
      cited_by_count: 0, ref_count: 0,
    });
    persist();
    return ok({ ok: true, target: 'literature', id: lid });
  }
  var stages = tb('paper_stages').slice().sort(function (a, b2) {
    var rank = { blocked: 0, doing: 1 };
    var ra = rank[a.status] !== undefined ? rank[a.status] : 2;
    var rb = rank[b2.status] !== undefined ? rank[b2.status] : 2;
    return ra - rb || (a.sort_order || 0) - (b2.sort_order || 0);
  });
  if (stages.length) {
    stages[0].blocker = text.slice(0, 500);
    stages[0].updated_at = ts;
    persist();
    return ok({ ok: true, target: 'paper', stage_id: stages[0].id });
  }
  return bad(400, '还没有论文阶段可以写入');
});

/* 启动清理：页面刷新后，内存里的定时器已经丢了，遗留 running 任务判死 */
tb('canvas_runs').forEach(function (r) {
  if (r.status === 'running' || r.status === 'queued') {
    r.status = 'failed';
    r.finished_at = nowStr();
  }
});

/* ================================================================
 * 社区
 * ================================================================ */

var CM_CATEGORIES = ['论文速递', '研究笔记', '方法讨论', '实验复盘', '数据集', '工具与代码', '投稿与审稿', '组会纪要', '资源分享', '求助问答', '学术动态'];
var CM_KINDS = { discussion: '讨论', note: '笔记', question: '提问', share: '分享', review: '复盘' };

function cmPublic(row) {
  var out = clone(row);
  out.liked = !!out.liked;
  out.favorited = !!out.favorited;
  out.is_sample = !!out.is_sample;
  return out;
}
function cmReaction(postId, kind) {
  return tb('community_reactions').filter(function (r) {
    return +r.post_id === +postId && +r.user_id === 1 && r.kind === kind;
  })[0] || null;
}
function cmDecorate(post) {
  var out = clone(post);
  out.liked = !!cmReaction(post.id, 'like');
  out.favorited = !!cmReaction(post.id, 'favorite');
  out.is_sample = !!post.is_sample;
  return out;
}
function cmToggle(postId, kind) {
  var post = findById('community_posts', postId);
  if (!post) return null;
  var hit = cmReaction(postId, kind);
  var active;
  if (hit) {
    removeRow('community_reactions', hit.id);
    active = false;
  } else {
    tb('community_reactions').push({
      id: nextId('community_reactions'), post_id: +postId, user_id: 1, kind: kind, created_at: nowStr(),
    });
    active = true;
  }
  var col = kind === 'like' ? 'likes' : 'favorites';
  post[col] = Math.max(0, num(post[col]) + (active ? 1 : -1));
  persist();
  return { ok: true, kind: kind, active: active, count: post[col] };
}

route('GET', '/community/posts', function (req) {
  var q = req.query;
  var kw = String(qs(q, 'q') || '').trim().toLowerCase();
  var category = qs(q, 'category') || '全部';
  var sort = qs(q, 'sort') || 'latest';
  var favOnly = qs(q, 'favorites') === 'true';
  var mineOnly = qs(q, 'mine') === 'true';
  var limit = Math.max(1, Math.min(qn(q, 'limit', 60), 120));
  if (category !== '全部' && CM_CATEGORIES.indexOf(category) < 0) return bad(400, '未知分类');
  var items = tb('community_posts').filter(function (p) {
    if (kw) {
      var hay = (p.title + ' ' + (p.summary || '') + ' ' + (p.content || '') + ' ' + (p.tags || '')).toLowerCase();
      if (hay.indexOf(kw) < 0) return false;
    }
    if (category !== '全部' && p.category !== category) return false;
    if (favOnly && !cmReaction(p.id, 'favorite')) return false;
    if (mineOnly && +p.author_id !== 1) return false;
    return true;
  });
  var orderFn = {
    latest: function (a, b) { return (b.pinned || 0) - (a.pinned || 0) || String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id; },
    hot: function (a, b) {
      var ha = num(a.likes) * 2 + num(a.comments_count) * 3 + num(a.views);
      var hb = num(b.likes) * 2 + num(b.comments_count) * 3 + num(b.views);
      return (b.pinned || 0) - (a.pinned || 0) || hb - ha || b.id - a.id;
    },
    views: function (a, b) { return (b.pinned || 0) - (a.pinned || 0) || num(b.views) - num(a.views) || b.id - a.id; },
    comments: function (a, b) { return (b.pinned || 0) - (a.pinned || 0) || num(b.comments_count) - num(a.comments_count) || b.id - a.id; },
  };
  var rows = items.slice().sort(orderFn[sort] || orderFn.latest).slice(0, limit);
  var counts = {};
  tb('community_posts').forEach(function (p) { counts[p.category] = (counts[p.category] || 0) + 1; });
  return ok({
    items: rows.map(cmDecorate), total: items.length, counts: counts,
    categories: CM_CATEGORIES, kinds: CM_KINDS,
  });
});
route('POST', '/community/posts', function (req) {
  var b = req.body || {};
  var title = String(b.title || '').trim();
  var content = String(b.content || '').trim();
  if (!title) return bad(400, '标题不能为空');
  if (!content) return bad(400, '正文不能为空');
  var ts = nowStr();
  var pid = nextId('community_posts');
  tb('community_posts').push({
    id: pid, title: title.slice(0, 120), summary: String(b.summary || '').slice(0, 300),
    content: content.slice(0, 20000),
    category: CM_CATEGORIES.indexOf(b.category) >= 0 ? b.category : '方法讨论',
    kind: CM_KINDS[b.kind] ? b.kind : 'discussion',
    tags: String(b.tags || '').slice(0, 200),
    cover_style: b.cover_style || 'paper', cover_url: String(b.cover_url || '').slice(0, 500),
    author_id: 1, author_name: demoUser.display_name, author_hue: demoUser.avatar_hue,
    is_sample: 0, views: 0, likes: 0, favorites: 0, comments_count: 0, pinned: 0,
    created_at: ts, updated_at: ts,
  });
  persist();
  return ok({ ok: true, id: pid });
});
route('GET', '/community/posts/:id', function (req) {
  var post = findById('community_posts', +req.match[1]);
  if (!post) return bad(404, 'post not found');
  post.views = num(post.views) + 1;
  persist();
  var comments = tb('community_comments').filter(function (c) { return +c.post_id === +post.id; })
    .sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)) || a.id - b.id; });
  return ok({ post: cmDecorate(post), comments: clone(comments) });
});
route('PATCH', '/community/posts/:id', function (req) {
  var post = findById('community_posts', +req.match[1]);
  if (!post) return bad(404, 'post not found');
  if (+post.author_id !== 1 && !post.is_sample) return bad(403, '只能编辑或删除自己发布的帖子');
  var b = req.body || {};
  if (b.title !== undefined) {
    if (!String(b.title).trim()) return bad(400, '标题不能为空');
    post.title = String(b.title).slice(0, 120);
  }
  if (b.content !== undefined) {
    if (!String(b.content).trim()) return bad(400, '正文不能为空');
    post.content = String(b.content).slice(0, 20000);
  }
  if (b.summary !== undefined) post.summary = String(b.summary).slice(0, 300);
  if (b.tags !== undefined) post.tags = String(b.tags).slice(0, 200);
  if (b.category !== undefined) post.category = CM_CATEGORIES.indexOf(b.category) >= 0 ? b.category : '方法讨论';
  if (b.kind !== undefined) post.kind = CM_KINDS[b.kind] ? b.kind : 'discussion';
  if (b.cover_style !== undefined) post.cover_style = b.cover_style || 'paper';
  if (b.cover_url !== undefined) post.cover_url = String(b.cover_url).slice(0, 500);
  post.updated_at = nowStr();
  persist();
  return ok({ ok: true, post: cmDecorate(post) });
});
route('DELETE', '/community/posts/:id', function (req) {
  var post = findById('community_posts', +req.match[1]);
  if (!post) return bad(404, 'post not found');
  if (+post.author_id !== 1 && !post.is_sample) return bad(403, '只能编辑或删除自己发布的帖子');
  tables.community_comments = tb('community_comments').filter(function (c) { return +c.post_id !== +post.id; });
  tables.community_reactions = tb('community_reactions').filter(function (r) { return +r.post_id !== +post.id; });
  removeRow('community_posts', post.id);
  persist();
  return ok({ ok: true });
});
route('POST', '/community/posts/:id/like', function (req) {
  var r = cmToggle(+req.match[1], 'like');
  if (!r) return bad(404, 'post not found');
  return ok(r);
});
route('POST', '/community/posts/:id/favorite', function (req) {
  var r = cmToggle(+req.match[1], 'favorite');
  if (!r) return bad(404, 'post not found');
  return ok(r);
});
route('POST', '/community/posts/:id/comments', function (req) {
  var post = findById('community_posts', +req.match[1]);
  if (!post) return bad(404, 'post not found');
  var b = req.body || {};
  var text = String(b.content || '').trim();
  if (!text) return bad(400, '评论不能为空');
  var parent = b.parent_id ? +b.parent_id : null;
  if (parent) {
    var p = findById('community_comments', parent);
    if (!p || +p.post_id !== +post.id) return bad(400, '被回复的评论不在这篇帖子里');
  }
  var row = {
    id: nextId('community_comments'), post_id: +post.id, parent_id: parent,
    author_id: 1, author_name: demoUser.display_name, author_hue: demoUser.avatar_hue,
    content: text.slice(0, 2000), created_at: nowStr(),
  };
  tb('community_comments').push(row);
  post.comments_count = num(post.comments_count) + 1;
  persist();
  return ok({ ok: true, comment: row });
});
route('DELETE', '/community/comments/:id', function (req) {
  var row = findById('community_comments', +req.match[1]);
  if (!row) return bad(404, 'comment not found');
  var post = findById('community_posts', row.post_id);
  if (+row.author_id !== 1 && !(post && post.is_sample)) return bad(403, '只能删除自己的评论');
  removeRow('community_comments', row.id);
  if (post) post.comments_count = Math.max(0, num(post.comments_count) - 1);
  persist();
  return ok({ ok: true });
});

/* ================================================================
 * 论文快讯（PaperFeed）
 * ================================================================ */

function pfSettingsGet() {
  var row = tb('settings').filter(function (s) { return s.key === 'paperfeed'; })[0];
  var cfg = {};
  try { cfg = JSON.parse((row && row.value) || '{}') || {}; } catch (e) { cfg = {}; }
  var base = clone(C.pfSettings) || {};
  Object.keys(cfg).forEach(function (k) { base[k] = cfg[k]; });
  base.has_imap_pass = !!base.imap_pass;
  base.imap_pass = base.imap_pass ? '***' : '';
  if (!base.last_fetch_at) base.last_fetch_at = (C.pfStatus && C.pfStatus.last_fetch_at) || null;
  return base;
}
function pfPaper(row) {
  var out = clone(row);
  out.liked = !!out.liked;
  out.saved = !!out.saved;
  out.hidden = !!out.hidden;
  /* 静态站里 <img> 不经过 fetch 垫片，远程封面必然裂图；统一交给占位封面 */
  out.figure_url = '';
  out.figure_kind = 'none';
  out.notes_count = tb('paperfeed_notes').filter(function (n) { return +n.paper_id === +row.id; }).length;
  return out;
}

route('GET', '/paperfeed/papers', function (req) {
  var view = req.query.get('view') || 'inbox';
  var limit = Math.max(1, Math.min(qn(req.query, 'limit', 100), 300));
  var where = { inbox: 'hidden=0', liked: 'liked=1', saved: 'saved=1', hidden: 'hidden=1' }[view] || 'hidden=0';
  var rows = tb('paperfeed_papers').filter(function (p) {
    if (where === 'hidden=0') return !p.hidden;
    if (where === 'liked=1') return !!p.liked;
    if (where === 'saved=1') return !!p.saved;
    return !!p.hidden;
  }).sort(function (a, b) { return b.id - a.id; }).slice(0, limit);
  return ok(rows.map(pfPaper));
});
route('GET', '/paperfeed/status', function () {
  var s = pfSettingsGet();
  return ok({
    count: tb('paperfeed_papers').length,
    last_fetch_at: s.last_fetch_at || null,
    has_query: !!(s.subjects && s.subjects.length) || !!String(s.keywords || '').trim(),
  });
});
route('GET', '/paperfeed/subjects', function () {
  return ok(clone(C.pfSubjects) || { options: [] });
});
route('GET', '/paperfeed/settings', function () {
  return ok(pfSettingsGet());
});
route('PUT', '/paperfeed/settings', function (req) {
  var b = req.body || {};
  var prev = {};
  var row = tb('settings').filter(function (s) { return s.key === 'paperfeed'; })[0];
  try { prev = JSON.parse((row && row.value) || '{}') || {}; } catch (e) { prev = {}; }
  if (b.subjects !== undefined) prev.subjects = (b.subjects || []).map(function (x) { return String(x).trim(); }).filter(Boolean).slice(0, 8);
  if (b.keywords !== undefined) prev.keywords = String(b.keywords || '').trim().slice(0, 200);
  if (b.email !== undefined) prev.email = String(b.email || '').trim().slice(0, 200);
  if (b.imap_host !== undefined) prev.imap_host = String(b.imap_host || '').trim().slice(0, 200);
  if (b.imap_port !== undefined) prev.imap_port = parseInt(b.imap_port, 10) || 993;
  if (b.imap_user !== undefined) prev.imap_user = String(b.imap_user || '').trim().slice(0, 200);
  if (b.imap_pass && b.imap_pass !== '***') prev.imap_pass = String(b.imap_pass);
  if (b.language !== undefined && ['zh', 'en', 'both'].indexOf(b.language) >= 0) prev.language = b.language;
  var val = JSON.stringify(prev);
  if (row) row.value = val;
  else tb('settings').push({ key: 'paperfeed', value: val });
  persist();
  return ok(pfSettingsGet());
});
route('POST', '/paperfeed/fetch', function () {
  return ok({ added: 0, last_fetch_at: pfSettingsGet().last_fetch_at || null, message: '演示环境不联网抓取 arXiv；线上部署后才会真实拉取。' });
});
route('POST', '/paperfeed/figures', function () {
  return ok({ ok: true, filled: 0, tried: 0 });
});
route('POST', '/paperfeed/poll_email', function () {
  return ok({ ok: false, message: '演示环境不连接 IMAP 邮箱；线上部署后可轮询邮件里的 arXiv 链接。' });
});
route('POST', '/paperfeed/ingest', function (req) {
  var text = String((req.body || {}).text || '');
  var ids = [];
  var re = /(?:arxiv\.org\/(?:abs|pdf)\/)?(\d{4}\.\d{4,5})(?:v\d+)?/gi;
  var m;
  while ((m = re.exec(text)) && ids.length < 5) {
    if (ids.indexOf(m[1]) < 0) ids.push(m[1]);
  }
  ids.forEach(function (id) {
    var nid = nextId('paperfeed_papers');
    tb('paperfeed_papers').push({
      id: nid, arxiv_id: id, title: 'arXiv:' + id + '（演示导入，待抓取元数据）',
      authors: '', abstract: '', cats: '', primary_cat: 'cs.SE', figure_url: '', link: 'https://arxiv.org/abs/' + id,
      published: todayStr(), source: 'manual', liked: 0, saved: 0, hidden: 0,
      created_at: nowStr(), title_zh: '', abstract_zh: '', figure_kind: 'none',
    });
  });
  if (ids.length) persist();
  return ok({
    ok: true, added: ids.length,
    msg: ids.length ? '演示环境只登记 arXiv 编号，不联网抓取标题与摘要。' : '没有识别出论文（支持 arXiv 链接 / id）',
  });
});
route('POST', '/paperfeed/papers/:id/translate', function (req) {
  var p = findById('paperfeed_papers', +req.match[1]);
  if (!p) return bad(404, '论文不存在');
  if (p.title_zh || p.abstract_zh) return ok({ ok: true, cached: true, title_zh: p.title_zh || '', abstract_zh: p.abstract_zh || '' });
  return ok({ ok: false, error: '演示环境未接入翻译模型；线上部署后才会调用。' });
});
route('POST', '/paperfeed/papers/:id/figure', function (req) {
  var p = findById('paperfeed_papers', +req.match[1]);
  if (!p) return bad(404, '论文不存在');
  return ok({ ok: false, msg: '演示环境不解析 PDF 图表。' });
});
route('GET', '/paperfeed/papers/:id/notes', function (req) {
  return ok(tb('paperfeed_notes').filter(function (n) { return +n.paper_id === +req.match[1]; })
    .sort(function (a, b) { return b.id - a.id; })
    .map(function (n) { return { id: n.id, content: n.content, created_at: n.created_at }; }));
});
route('POST', '/paperfeed/papers/:id/notes', function (req) {
  var p = findById('paperfeed_papers', +req.match[1]);
  if (!p) return bad(404, '论文不存在');
  var content = String((req.body || {}).content || '').trim();
  if (!content) return bad(400, '笔记不能为空');
  var row = { id: nextId('paperfeed_notes'), paper_id: +p.id, content: content.slice(0, 4000), created_at: nowStr() };
  tb('paperfeed_notes').push(row);
  persist();
  return ok({ ok: true, note: row });
});
route('POST', '/paperfeed/translate-all', function () {
  return ok({ ok: false, message: '演示环境未接入翻译模型。' });
});
/* 研流演示层 · 其余业务（研究对话 / 技能 / 设置 / 备份） */

/* ================================================================
 * 研究对话（rchat）
 * ================================================================ */

function rcParseMsg(m) {
  var d = clone(m);
  try { d.meta = m.meta ? JSON.parse(m.meta) : {}; } catch (e) { d.meta = {}; }
  return d;
}
function rcSession(sid) {
  return findById('rchat_sessions', sid);
}
function rcTouch(sid) {
  var s = rcSession(sid);
  if (s) s.updated_at = nowStr();
  return s;
}
function rcDocTitle(content) {
  var m = /^#\s+(.+)$/m.exec(content || '');
  if (m) return m[1].trim().slice(0, 60);
  var first = String(content || '').trim().split('\n')[0].replace(/^#+\s*/, '').trim();
  return first.slice(0, 60) || '未命名报告';
}

route('GET', '/rchat/sessions', function () {
  var rows = tb('rchat_sessions').slice().sort(function (a, b) {
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  }).map(function (s) {
    var c = clone(s);
    c.msg_count = tb('rchat_messages').filter(function (m) { return +m.session_id === +s.id; }).length;
    return c;
  });
  return ok({ sessions: rows });
});
route('POST', '/rchat/sessions', function (req) {
  var title = String((req.body || {}).title || '新对话').trim().slice(0, 40) || '新对话';
  var ts = nowStr();
  var sid = nextId('rchat_sessions');
  tb('rchat_sessions').push({ id: sid, title: title, created_at: ts, updated_at: ts });
  persist();
  return ok({ id: sid, title: title });
});
route('PATCH', '/rchat/sessions/:id', function (req) {
  var s = rcSession(+req.match[1]);
  if (!s) return bad(404, '会话不存在');
  var title = String((req.body || {}).title || '').trim();
  if (!title) return bad(400, '标题不能为空');
  s.title = title.slice(0, 60);
  s.updated_at = nowStr();
  persist();
  return ok({ ok: true });
});
route('DELETE', '/rchat/sessions/:id', function (req) {
  var s = rcSession(+req.match[1]);
  if (!s) return bad(404, '会话不存在');
  tables.rchat_messages = tb('rchat_messages').filter(function (m) { return +m.session_id !== +s.id; });
  removeRow('rchat_sessions', s.id);
  persist();
  return ok({ ok: true });
});
route('GET', '/rchat/sessions/:id', function (req) {
  var s = rcSession(+req.match[1]);
  if (!s) return bad(404, '会话不存在');
  var msgs = tb('rchat_messages').filter(function (m) { return +m.session_id === +s.id; })
    .sort(function (a, b) { return a.id - b.id; }).map(rcParseMsg);
  return ok({ session: clone(s), messages: msgs });
});
route('GET', '/rchat/documents', function () {
  var docs = tb('rchat_messages').filter(function (m) { return m.kind === 'report'; })
    .sort(function (a, b) { return b.id - a.id; })
    .map(function (m) {
      return { id: m.id, session_id: m.session_id, title: rcDocTitle(m.content), created_at: m.created_at, content: m.content };
    });
  return ok({ documents: docs });
});
route('PATCH', '/rchat/messages/:id', function (req) {
  var m = findById('rchat_messages', +req.match[1]);
  if (!m) return bad(404, '文档不存在');
  if (m.kind !== 'report') return bad(400, '只支持编辑报告文档');
  var content = String((req.body || {}).content || '').trim();
  if (!content) return bad(400, '内容不能为空');
  m.content = content;
  persist();
  return ok({ ok: true });
});
route('GET', '/rchat/papers/:id', function (req) {
  var lit = findById('literature', +req.match[1]);
  if (!lit) return bad(404, '文献库里没有这条记录');
  var notes = tb('lit_notes').filter(function (n) { return +n.literature_id === +lit.id; })
    .sort(function (a, b) { return a.id - b.id; })
    .map(function (n) { return { id: n.id, section: n.section, content: n.content, source: n.source, created_at: n.created_at }; });
  return ok({ paper: clone(lit), notes: notes });
});
route('POST', '/rchat/consensus', function (req) {
  var b = req.body || {};
  var question = String(b.question || '').trim();
  var papers = (b.papers || []).filter(function (p) { return p && String(p.title || '').trim(); }).slice(0, 12);
  if (!question || !papers.length) return bad(400, '需要研究问题和至少一篇文献');
  var cycle = ['support', 'neutral', 'oppose', 'unknown'];
  var items = papers.map(function (p, i) {
    var abstract = String(p.abstract || '').trim();
    var stance = abstract ? cycle[i % 3] : 'unknown';
    var reason;
    if (!abstract) reason = '本库未保存摘要，无法判定';
    else if (stance === 'support') reason = '摘要结论与问题的主张方向一致（演示判定）';
    else if (stance === 'neutral') reason = '摘要只报告了现象，未对问题给出明确方向（演示判定）';
    else reason = '摘要中的条件限制使结论对该问题的支持有限（演示判定）';
    return { n: +p.n || (i + 1), stance: stance, reason: reason };
  });
  return ok({
    ok: true, items: items, source: 'model_inference',
    note: '以上立场是演示环境的固定规则推断，不是文献原文结论；请人工复核。',
  });
});
route('POST', '/rchat/import/bibtex', function (req) {
  var text = String((req.body || {}).text || '');
  var titles = [];
  var re = /title\s*=\s*[{"]([^}"]+)[}"]/g;
  var m;
  while ((m = re.exec(text))) titles.push(m[1].trim());
  titles = titles.slice(0, 20);
  titles.forEach(function (t) {
    var nid = nextId('literature');
    var ts = nowStr();
    tb('literature').push({
      id: nid, title: t, authors: '（演示导入）', year: null, venue: '', url: '', status: 'todo',
      rating: 0, relevance: 0, notes: '', tags: '', idea_id: null, created_at: ts, updated_at: ts,
      doi: '', source_key: 'bibtex', collections: '', pdf_path: '', gloss_id: '', openalex_id: '', abstract: '',
      cited_by_count: 0, ref_count: 0,
    });
  });
  if (titles.length) persist();
  return ok({ imported: titles.length, updated: 0, skipped: 0,
    message: titles.length ? '演示环境只登记标题，其余元数据未联网补全' : '没有解析出条目' });
});
route('POST', '/rchat/import/pdf', function () {
  return ok({ ok: true, imported: 0, message: '演示环境不解析 PDF 全文；线上部署后才会抽取出条目。' });
});

function rcQueryWords(q) {
  var s = String(q || '').toLowerCase();
  var out = queryTokens(q);
  var map = [
    [/单元测试|单测/, 'unit test'], [/测试生成|测试用例|测例/, 'test generation'],
    [/测试/, 'test'], [/生成/, 'generat'], [/评测|评估|基准|benchmark/, 'evaluat'],
    [/语言模型|大模型|llm/i, 'large language model'], [/缺陷|故障|bug/i, 'defect'],
    [/覆盖率/, 'coverage'], [/变异/, 'mutation'], [/修复/, 'repair'],
    [/边界/, 'boundary'], [/语法/, 'syntax'], [/软件工程/, 'software engineering'],
    [/综述|调研|survey/, 'survey'],
  ];
  map.forEach(function (p) {
    if (!p[0].test(s)) return;
    p[1].split(' ').forEach(function (w) {
      if (w.length >= 4 && out.indexOf(w) < 0) out.push(w);
    });
  });
  return out;
}
function rcPapersSample(n, q) {
  var rows = tb('literature').filter(function (l) {
    return l.abstract && String(l.abstract).trim() && l.year;
  });
  var ws = rcQueryWords(q);
  if (ws.length) {
    var hit = rows.filter(function (l) {
      var s = String(l.title || '') + ' ' + String(l.abstract || '');
      s = s.toLowerCase();
      return ws.some(function (w) { return s.indexOf(w) >= 0; });
    });
    if (hit.length) rows = hit;
  }
  rows = rows.sort(function (a, b) { return num(b.cited_by_count) - num(a.cited_by_count) || b.id - a.id; }).slice(0, n || 4);
  return rows.map(function (l, i) {
    return {
      n: i + 1, lit_id: l.id, title: l.title, authors: l.authors || '', year: l.year,
      venue: l.venue || '', doi: l.doi || '', url: l.url || '', cited_by_count: num(l.cited_by_count),
      cit_per_year: null, language: 'en', match: 0.9 - i * 0.05, abstract: l.abstract,
    };
  });
}
function rcCitations(hits) {
  return hits.map(function (p) {
    return { n: p.n, lit_id: p.lit_id, title: p.title, authors: p.authors, year: p.year,
      doi: p.doi, url: p.url, cited_by: p.cited_by_count, venue: p.venue };
  });
}
function rcReplyText(mode, instruction, hits) {
  if (mode === 'report') {
    var total = tb('literature').length;
    var topics = ['评测口径', '方法能力', '失败归因', '工程落地'];
    var evidence = hits.map(function (p, i) {
      var extra = [p.year || 'n.d.', p.venue || '未记录 venue'].join(' · ');
      return '- [' + (i + 1) + '] ' + shortTitle(p.title, 64) + '（' + extra + '；被引 ' + (p.cited_by_count || 0) + '）— 可直接支撑「' + topics[i % topics.length] + '」相关段落。';
    }).join('\n');
    return '# ' + (instruction.slice(0, 30) || '调研报告') + '\n\n' +
      '## 摘要\n围绕「' + instruction.slice(0, 40) + '」，本报告以本地文献库 ' + total + ' 篇记录为基础，先给结论，再列证据，最后给出下一步动作（演示环境生成，未调用真实模型）。\n\n' +
      '## 结论先行\n1. 该方向重心正从「覆盖率代理指标」转向「可观察的失败现象」，联合条件评测成为共识性趋势。\n2. 生成方法本身差距在收敛，下一阶段差异化主要来自失败归因与信号清洗。\n3. 工程落地瓶颈集中在 flaky 信号与基准规模，也是审稿人最常追问的两点。\n\n' +
      '## 本地库对应证据\n' + (evidence || '- 本地库暂无可用记录，建议先导入文献后再生成。') + '\n\n' +
      '## 方法脉络\n- **生成侧**：模板/符号执行过渡到 LLM 端到端生成，近期出现「诊断—修复」多轮框架。\n- **评测侧**：pseudo-tested / effective-test 概念被系统化，mutation 信号重新成为关键参照。\n- **归因侧**：把失败类型分层（执行 / 数值 / 物理）的做法开始向外扩散。\n\n' +
      '## 建议下一步\n1. 为上述文献各补 3 条结构化笔记（贡献 / 方法 / 局限）。\n2. 用对比矩阵找评测维度空白，把空白转成可验证假设。\n3. 把结论先写进 Related Work 草稿，保留引用编号以便回查。\n\n' +
      '> 演示文档：内容基于本地示例库生成，请勿引用为文献结论。';
  }
  if (mode === 'deep' && hits.length) {
    return '## 检索小结（演示）\n\n围绕「' + instruction.slice(0, 40) + '」，演示环境从本地文献库命中 ' + hits.length + ' 篇高相关记录，编号与下方文献卡一致：\n\n' +
      hits.map(function (p) { return '[' + p.n + '] ' + shortTitle(p.title, 72) + '（' + (p.year || 'n.d.') + '）'; }).join('\n') +
      '\n\n**综合判断**：现有工作多报告端到端结果，缺少对失败层的独立评测；如果要写论文，建议把「分层归因」作为核心贡献，并用固定样本与预算做对照。\n\n> 演示回答：未调用真实模型，文献编号对应本地示例库。';
  }
  return chatReplyText(instruction);
}
function rcMessages(mode, instruction, hits) {
  var modeHint = {
    auto: '自动模式：直接回答，必要时给出可执行的下一步。',
    deep: '深度检索模式：综合命中文献给出证据化回答，引用编号 [n] 与下方文献卡一致。',
    report: '报告模式：输出结构化研究报告（摘要 / 结论先行 / 证据 / 方法脉络 / 下一步），引用编号 [n]。',
    review: '审阅模式：以审稿人视角指出问题并给修补建议。',
  };
  var papers = hits && hits.length
    ? '\n\n本地库命中文献（引用编号）：\n' + hits.map(function (p) {
      var abs = String(p.abstract || '').replace(/\s+/g, ' ').trim();
      return '[' + p.n + '] ' + p.title + '（' + (p.year || 'n.d.') + '，' + (p.venue || '未记录 venue') + '）' +
        (abs ? '\n摘要：' + abs.slice(0, 320) + (abs.length > 320 ? '…' : '') : '');
    }).join('\n\n')
    : '';
  var sys = llmSystemPrompt('assistant', '这是「调研」对话。' + (modeHint[mode] || '') +
    papers + '\n只引用上面列出的编号；摘要不足以支撑结论时直接说明缺口。不要编造文献编号、DOI 或未给出的结论。');
  return [
    { role: 'system', content: sys },
    { role: 'user', content: String(instruction || '').slice(0, 3000) },
  ];
}
function rcStream(sid, body) {
  return sseResponse(function (send, wait) {
    return (async function () {
      var b = body || {};
      var mode = (b.mode || 'auto');
      if (['auto', 'deep', 'report', 'review'].indexOf(mode) < 0) mode = 'auto';
      var instruction = String(b.instruction || '').trim();
      var s = rcSession(sid);
      if (!s || !instruction) {
        send({ type: 'error', message: !s ? '会话不存在' : '指令不能为空' });
        return;
      }
      var userRow = { id: nextId('rchat_messages'), session_id: sid, role: 'user', kind: 'text',
        content: instruction, meta: JSON.stringify({ tag: b.tag || undefined }),
        provider: null, model: null, elapsed_ms: 0, created_at: nowStr() };
      tb('rchat_messages').push(userRow);
      if (s.title === '新对话') s.title = instruction.slice(0, 40);
      s.updated_at = nowStr();
      persist();

      var t0 = Date.now();
      var hits = mode === 'deep' || mode === 'report' ? rcPapersSample(4, instruction) : [];
      send({ type: 'stage', key: 'parse', label: '解析问题', pct: 12, detail: '识别研究意图' });
      await wait(320);
      if (hits.length) {
        send({ type: 'stage', key: 'search', label: '检索本地文献库', pct: 45, detail: '命中 ' + hits.length + ' 篇', count: hits.length, unit: '篇' });
        send({ type: 'papers', papers: hits, total: hits.length, query_count: 2, raw_hits: hits.length });
        await wait(520);
      }
      var st = await llmProbe();
      send({ type: 'stage', key: 'write', label: mode === 'report' ? '撰写报告' : '组织回答', pct: 70, detail: st.ready ? ('Ollama 本地 · ' + st.model) : '离线演示模型' });
      var maxTokens = mode === 'report' ? 1200 : (mode === 'deep' ? 800 : 650);
      var live = await llmStreamChat(send, rcMessages(mode, instruction, hits), { maxTokens: maxTokens });
      var text = (live.live && live.text) ? live.text : rcReplyText(mode, instruction, hits);
      if (!(live.live && live.text)) await streamText(send, wait, text, 28);
      var meta = {
        suggests: mode === 'report'
          ? ['打开左栏文档继续编辑', '切到「深度检索」补充文献证据']
          : ['换成「深度检索」看文献卡', '把结论存进 Ideas 或画布'],
        tag: b.tag || undefined,
        queries: hits.length ? ['demo query · ' + instruction.slice(0, 20)] : [],
        citations: rcCitations(hits),
        thinking: live.live
          ? '本地模型 ' + live.model + ' 生成' + (live.tokens_out ? '（' + live.tokens_out + ' tok）' : '') + '；文献卡来自本地库。'
          : '演示环境：未调用真实模型，阶段与文献卡均为本地示例。',
      };
      var kind = mode === 'deep' ? 'deep' : (mode === 'report' ? 'report' : 'text');
      var msg = {
        id: nextId('rchat_messages'), session_id: sid, role: 'assistant', kind: kind,
        content: text, meta: meta,
        provider: live.live ? 'Ollama 本地' : '演示模型',
        model: live.live ? live.model : 'offline-demo',
        elapsed_ms: Date.now() - t0, created_at: nowStr(),
      };
      tb('rchat_messages').push({
        id: msg.id, session_id: sid, role: 'assistant', kind: kind, content: text,
        meta: JSON.stringify(meta),
        provider: live.live ? 'Ollama 本地' : '演示模型',
        model: live.live ? live.model : 'offline-demo',
        elapsed_ms: msg.elapsed_ms, created_at: msg.created_at,
      });
      s.updated_at = nowStr();
      persist();
      send({ type: 'done', message: msg });
    })();
  });
}
route('POST', '/rchat/sessions/:id/chat/stream', function (req) {
  var s = rcSession(+req.match[1]);
  if (!s) return bad(404, '会话不存在');
  return { raw: rcStream(+req.match[1], req.body) };
});
route('POST', '/rchat/sessions/:id/chat', async function (req) {
  var s = rcSession(+req.match[1]);
  if (!s) return bad(404, '会话不存在');
  var b = req.body || {};
  var mode = b.mode || 'auto';
  var instruction = String(b.instruction || '');
  var live = await llmComplete(rcMessages(mode, instruction, []), { maxTokens: 650 });
  var text = (live.live && live.text) ? live.text : rcReplyText(mode, instruction, []);
  return ok({ ok: true, message: { id: nextId('rchat_messages'), session_id: +s.id, role: 'assistant', kind: 'text', content: text, meta: {}, created_at: nowStr(),
    provider: live.live ? 'Ollama 本地' : '演示模型', model: live.live ? live.model : 'offline-demo' } });
});

/* ================================================================
 * 技能（本地 / 对话挂载 / 市场）
 * ================================================================ */

route('GET', '/skills/local', function () { return ok(clone(C.skillsLocal) || { ok: true, root: '', skills: [] }); });
route('GET', '/skills/chat', function () { return ok(clone(C.skillsChat) || { ok: true, skills: [], all_ids: [] }); });
route('GET', '/skills/market/presets', function () {
  var p = clone(C.skillsPresets) || { presets: [] };
  return ok({ presets: p.presets || [], token_set: false, token_masked: '' });
});
route('POST', '/skills/market/search', function () {
  return ok({
    ok: true, repos: [],
    note: '演示环境不联网访问代码托管平台的技能市场；线上部署后这里会返回带 SKILL.md 的真实仓库。',
  });
});
route('POST', '/skills/market/install', function () {
  return ok({ ok: false, message: '演示环境不下载或安装外部技能。' });
});
route('POST', '/skills/market/uninstall', function () {
  return ok({ ok: false, message: '演示环境没有安装过外部技能。' });
});
route('POST', '/skills/market/token', function () {
  return ok({ token_set: false, masked: '', message: '演示环境不保存 Token。' });
});

/* ================================================================
 * 设置（模型供应商 / Dify / OpenAlex / 共识）
 * ================================================================ */

function llmMaskKey(k) {
  if (!k) return '';
  return k.length > 10 ? k.slice(0, 4) + '…' + k.slice(-4) : '已配置';
}
function llmCfgGet() {
  var row = tb('settings').filter(function (s) { return s.key === 'llm_config'; })[0];
  var cfg = { default_provider: '', providers: [] };
  try { cfg = JSON.parse((row && row.value) || '{}') || cfg; } catch (e) { cfg = { default_provider: '', providers: [] }; }
  if (!Array.isArray(cfg.providers)) cfg.providers = [];
  return cfg;
}
function llmCfgSave(cfg) {
  var row = tb('settings').filter(function (s) { return s.key === 'llm_config'; })[0];
  var val = JSON.stringify(cfg);
  if (row) row.value = val;
  else tb('settings').push({ key: 'llm_config', value: val });
  persist();
}
function llmMasked(cfg) {
  return {
    default_provider: cfg.default_provider || '',
    providers: (cfg.providers || []).map(function (p) {
      var c = clone(p);
      c.api_key = llmMaskKey(p.api_key);
      return c;
    }),
  };
}
var LLM_TYPES = [
  { value: 'openai', label: 'OpenAI 兼容（/chat/completions）' },
  { value: 'responses', label: 'OpenAI Responses（/responses）' },
  { value: 'ollama', label: 'Ollama 本地模型' },
  { value: 'anthropic', label: 'Anthropic 兼容' },
];
function llmKeepKeys(input) {
  var cur = llmCfgGet();
  var stored = {};
  (cur.providers || []).forEach(function (p) { stored[p.id] = p.api_key || ''; });
  var c = clone(input);
  if (!c.api_key || c.api_key === '***' || c.api_key.indexOf('…') >= 0) c.api_key = stored[c.id] || '';
  return c;
}
function llmMaskedOne(p) {
  var c = clone(p);
  c.api_key = llmMaskKey(p.api_key);
  return c;
}

route('GET', '/settings/llm', function () {
  var cfg = llmCfgGet();
  return ok(Object.assign(llmMasked(cfg), { types: LLM_TYPES }));
});
route('PUT', '/settings/llm', function (req) {
  var b = req.body || {};
  var cfg = { default_provider: b.default_provider || '', providers: (b.providers || []).map(llmKeepKeys) };
  llmCfgSave(cfg);
  return ok(Object.assign(llmMasked(cfg), { types: LLM_TYPES }));
});
route('POST', '/settings/llm/providers', function (req) {
  var b = clone(req.body || {});
  if (!b.id) b.id = 'p-' + Math.random().toString(16).slice(2, 10);
  b = llmKeepKeys(b);
  var cfg = llmCfgGet();
  cfg.providers = (cfg.providers || []).filter(function (p) { return p.id !== b.id; });
  cfg.providers.push(b);
  if (!cfg.default_provider) cfg.default_provider = b.id;
  llmCfgSave(cfg);
  return ok({ config: llmMasked(cfg), provider: llmMaskedOne(b) });
});
route('PUT', '/settings/llm/providers/:id', function (req) {
  var pid = req.match[1];
  var b = clone(req.body || {});
  b.id = pid;
  b = llmKeepKeys(b);
  var cfg = llmCfgGet();
  cfg.providers = (cfg.providers || []).map(function (p) { return p.id === pid ? b : p; });
  llmCfgSave(cfg);
  return ok({ config: llmMasked(cfg), provider: llmMaskedOne(b) });
});
route('DELETE', '/settings/llm/providers/:id', function (req) {
  var cfg = llmCfgGet();
  cfg.providers = (cfg.providers || []).filter(function (p) { return p.id !== req.match[1]; });
  llmCfgSave(cfg);
  return ok({ config: llmMasked(cfg) });
});
route('POST', '/settings/llm/providers/:id/default', function (req) {
  var cfg = llmCfgGet();
  var hit = (cfg.providers || []).filter(function (p) { return p.id === req.match[1]; })[0];
  if (!hit) return bad(404, 'provider not found');
  cfg.default_provider = hit.id;
  llmCfgSave(cfg);
  return ok({ config: llmMasked(cfg) });
});
route('POST', '/settings/llm/test', function () {
  return ok({ ok: true, message: '演示环境不发起真实模型请求；线上部署后会真实测试连通。', latency_ms: 0 });
});
route('POST', '/settings/llm/models', function () {
  return ok({ ok: false, message: '演示环境不拉取模型列表。', models: [] });
});
route('GET', '/settings/llm/usage', function () {
  var agg = {};
  (C.usage && C.usage.rows || []).forEach(function (r) {
    var p = r.provider || 'unknown';
    if (!agg[p]) agg[p] = { provider: p, n: 0, tin: 0, tout: 0 };
    agg[p].n += num(r.n);
    agg[p].tin += num(r.tin);
    agg[p].tout += num(r.tout);
  });
  return ok(Object.keys(agg).map(function (k) { return agg[k]; }).sort(function (a, b) { return b.n - a.n; }));
});

/* ---------------- Dify ---------------- */

function dfCfgGet() {
  var row = tb('settings').filter(function (s) { return s.key === 'dify_config'; })[0];
  var cfg = { enabled: false, base_url: '', apps: [] };
  try { cfg = JSON.parse((row && row.value) || '{}') || cfg; } catch (e) { cfg = { enabled: false, base_url: '', apps: [] }; }
  if (!Array.isArray(cfg.apps)) cfg.apps = [];
  return cfg;
}
function dfCfgSave(cfg) {
  var row = tb('settings').filter(function (s) { return s.key === 'dify_config'; })[0];
  var val = JSON.stringify(cfg);
  if (row) row.value = val;
  else tb('settings').push({ key: 'dify_config', value: val });
  persist();
}
function dfMask(cfg) {
  return {
    enabled: !!cfg.enabled, base_url: cfg.base_url || '',
    apps: (cfg.apps || []).map(function (a) {
      var c = clone(a);
      c.api_key = llmMaskKey(a.api_key);
      c.api_key_masked = llmMaskKey(a.api_key);
      return c;
    }),
  };
}
function dfModes() {
  return [
    { value: 'workflow', label: '工作流 workflow（/workflows/run）' },
    { value: 'chat', label: '对话应用 chat（/chat-messages）' },
  ];
}

route('GET', '/settings/dify', function () {
  var cfg = dfCfgGet();
  return ok(Object.assign(dfMask(cfg), { modes: dfModes() }));
});
route('PUT', '/settings/dify', function (req) {
  var b = req.body || {};
  var old = dfCfgGet();
  var kept = {};
  (old.apps || []).forEach(function (a) { kept[a.id] = a.api_key || ''; });
  var apps = (b.apps || []).map(function (a) {
    var c = clone(a);
    if (!c.api_key || c.api_key === '***') c.api_key = kept[c.id] || '';
    return c;
  });
  var cfg = { enabled: !!b.enabled, base_url: b.base_url || '', apps: apps };
  dfCfgSave(cfg);
  return ok(Object.assign(dfMask(cfg), { modes: dfModes() }));
});
route('POST', '/settings/dify/apps', function (req) {
  var b = clone(req.body || {});
  if (!b.id) b.id = 'd-' + Math.random().toString(16).slice(2, 10);
  var cfg = dfCfgGet();
  cfg.apps.push(b);
  dfCfgSave(cfg);
  return ok({ config: Object.assign(dfMask(cfg), { modes: dfModes() }), app: dfMask({ apps: [b] }).apps[0] });
});
route('DELETE', '/settings/dify/apps/:id', function (req) {
  var cfg = dfCfgGet();
  cfg.apps = cfg.apps.filter(function (a) { return a.id !== req.match[1]; });
  dfCfgSave(cfg);
  return ok({ config: Object.assign(dfMask(cfg), { modes: dfModes() }) });
});
route('POST', '/settings/dify/test', function (req) {
  var b = req.body || {};
  if (!b.base_url) return ok({ ok: false, message: '先填 Dify 的 API 地址，例如 http://localhost/v1' });
  return ok({ ok: false, message: '演示环境不发起网络探测；线上部署后会真实测试该地址。' });
});

/* ---------------- OpenAlex ---------------- */

function oaState() {
  var row = tb('settings').filter(function (s) { return s.key === 'openalex_api_key'; })[0];
  var key = row ? String(row.value || '') : '';
  var s = clone(C.openalex) || {};
  s.has_key = !!key || !!s.has_key;
  s.key_masked = key ? llmMaskKey(key) : (s.key_masked || '');
  s.from_env = false;
  s.signup_url = s.signup_url || 'https://openalex.org/settings/api';
  if (!key && !row) { s.has_key = false; s.key_masked = ''; }
  return s;
}
route('GET', '/settings/openalex', function () { return ok(oaState()); });
route('PUT', '/settings/openalex', function (req) {
  var key = String((req.body || {}).api_key || '').trim();
  if (key) {
    var row = tb('settings').filter(function (s) { return s.key === 'openalex_api_key'; })[0];
    if (row) row.value = key;
    else tb('settings').push({ key: 'openalex_api_key', value: key });
    persist();
  }
  return ok(oaState());
});
route('DELETE', '/settings/openalex', function () {
  var row = tb('settings').filter(function (s) { return s.key === 'openalex_api_key'; })[0];
  if (row) row.value = '';
  persist();
  var s = oaState();
  s.has_key = false;
  s.key_masked = '';
  return ok(s);
});
route('POST', '/settings/openalex/test', function () {
  return ok({ ok: false, message: '演示环境不发起 OpenAlex 请求。' });
});

/* ---------------- 共识（Consensus 设置卡） ---------------- */

function csKey() {
  var row = tb('settings').filter(function (s) { return s.key === 'consensus_api_key'; })[0];
  return row ? String(row.value || '') : '';
}
function csState() {
  var s = clone(C.consensusCfg) || {};
  var key = csKey();
  s.has_key = !!key;
  s.key_masked = key ? llmMaskKey(key) : '';
  s.from_env = false;
  s.signup_url = 'https://consensus.app/app/dashboard/api';
  return s;
}
route('GET', '/consensus', function () { return ok(csState()); });
route('PUT', '/consensus', function (req) {
  var key = String((req.body || {}).api_key || '').trim();
  if (key) {
    if (/^https?:\/\//i.test(key)) return bad(400, '这看起来是一个网址，不是 API key（key 形如随机串）。');
    var row = tb('settings').filter(function (s) { return s.key === 'consensus_api_key'; })[0];
    if (row) row.value = key;
    else tb('settings').push({ key: 'consensus_api_key', value: key });
    persist();
  }
  return ok(csState());
});
route('DELETE', '/consensus', function () {
  var row = tb('settings').filter(function (s) { return s.key === 'consensus_api_key'; })[0];
  if (row) row.value = '';
  persist();
  return ok(csState());
});
route('POST', '/consensus/test', function () {
  return ok(Object.assign({ ok: false, message: '演示环境不发起 Consensus 检索。' }, csState()));
});
route('POST', '/consensus/search', function (req) {
  var b = req.body || {};
  var query = String(b.query || '').trim();
  if (!query) return bad(400, 'query 不能为空');
  var n = Math.max(1, Math.min(+b.page_size || 10, 10));
  var rows = tb('paperfeed_papers').filter(function (p) { return p.abstract; })
    .sort(function (x, y) { return y.id - x.id; }).slice(0, n);
  var results = rows.map(function (p, i) {
    return {
      title: p.title, authors: p.authors, year: p.published ? +String(p.published).slice(0, 4) : null,
      journal: p.primary_cat || '', study_type: i % 2 ? 'RCT' : 'Meta-analysis',
      takeaway: '（演示检索）与「' + query.slice(0, 24) + '」相关的摘要要点：' + String(p.abstract).slice(0, 120) + '…',
      abstract: p.abstract, citations: num(p.cited_by_count) || (30 + i * 7),
      doi: '', url: p.link, open_access: true,
    };
  });
  return ok({
    results: results, truncated: false, has_key: csState().has_key, page: 1, is_end: true,
    note: '演示环境的检索结果来自本地示例文献库，非 Consensus.app 实时检索。',
  });
});
route('POST', '/consensus/summarize', function (req) {
  var b = req.body || {};
  var papers = (b.papers || []).slice(0, 20);
  if (!String(b.query || '').trim() || !papers.length) return bad(400, 'query 与 papers 不能为空');
  var stances = papers.map(function (p, i) {
    if (!String(p.takeaway || p.abstract || '').trim()) return 'unclear';
    var cycle = ['support', 'support', 'mixed', 'oppose', 'unclear'];
    return cycle[i % cycle.length];
  });
  var counts = { support: 0, mixed: 0, oppose: 0, unclear: 0 };
  stances.forEach(function (s) { counts[s] += 1; });
  var total = stances.length;
  var percents = { support: Math.round(counts.support * 100 / total), mixed: Math.round(counts.mixed * 100 / total), oppose: Math.round(counts.oppose * 100 / total), unclear: Math.round(counts.unclear * 100 / total) };
  return ok({
    ok: true, stances: stances, counts: counts, percents: percents, total: total,
    summary: '（演示汇总）证据方向以支持为主，但研究类型与样本量差异较大；该结论为固定规则生成，未调用真实模型。',
    model: 'offline-demo',
  });
});

/* ================================================================
 * 备份 / 污染清理
 * ================================================================ */

var bkList = (clone(C.backup) && clone(C.backup).backups) || [];
function bkLiveCounts() {
  var counts = {};
  Object.keys(tables).forEach(function (k) {
    if (Array.isArray(tables[k])) counts[k] = tables[k].length;
  });
  return counts;
}
function bkState() {
  var base = clone(C.backup) || {};
  return {
    backups: bkList.slice().sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); }),
    dir: base.dir || '',
    live_db: base.live_db || '',
    live_counts: bkLiveCounts(),
  };
}
route('GET', '/backup', function () { return ok(bkState()); });
route('POST', '/backup/create', function (req) {
  var label = String((req.body || {}).label || 'manual').trim() || 'manual';
  var d = new Date();
  var stamp = ymd(d) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  var snap = { name: 'workbench-' + stamp + '.db', size: 2400000 + Math.round(Math.random() * 400000),
    created_at: nowStr(), label: label };
  bkList.push(snap);
  return ok({ ok: true, name: snap.name, size: snap.size });
});
route('GET', '/backup/:name/verify', function (req) {
  var name = decodeURIComponent(req.match[1]);
  if (!bkList.some(function (b) { return b.name === name; })) return bad(404, '备份不存在');
  return ok({ ok: true, counts: bkLiveCounts(), integrity: 'ok' });
});
route('POST', '/backup/:name/restore', function (req) {
  var name = decodeURIComponent(req.match[1]);
  if (!bkList.some(function (b) { return b.name === name; })) return bad(404, '备份不存在');
  var b = req.body || {};
  var total = Object.keys(bkLiveCounts()).reduce(function (a, k) { return a + bkLiveCounts()[k]; }, 0);
  if (b.mode === 'live') {
    if (!b.confirm) return bad(400, '覆盖正式库需要显式确认');
    /* 演示环境不真的覆盖本地示例数据，避免一次误操作把演示库洗掉 */
    return ok({ ok: true, total_rows: total, target: '正式库（演示环境已跳过实际覆盖）',
      safety_backup: 'workbench-pre-restore-demo.db',
      message: '演示环境不执行真实覆盖，示例数据保持不变。' });
  }
  return ok({ ok: true, total_rows: total, target: '临时副本（演示）', safety_backup: null });
});
route('DELETE', '/backup/:name', function (req) {
  var name = decodeURIComponent(req.match[1]);
  var before = bkList.length;
  bkList = bkList.filter(function (b) { return b.name !== name; });
  if (bkList.length === before) return bad(404, '备份不存在');
  return ok({ ok: true });
});

/* ---------------- AI 污染清理 ---------------- */

var suspectItems = clone((C.suspects && C.suspects.items) || []);
function suspendAlive() {
  suspectItems = suspectItems.filter(function (it) {
    var row = findById(it.table, it.id);
    return !!row;
  });
}
route('GET', '/ai/suspects', function () {
  suspendAlive();
  return ok({ items: clone(suspectItems), total: suspectItems.length });
});
route('POST', '/ai/suspects/cleanup', function (req) {
  var b = req.body || {};
  if (!b.confirm) return bad(400, '需要确认后才清理');
  var n = 0;
  (b.items || []).forEach(function (it) {
    if (!it || !it.table) return;
    if (removeRow(it.table, +it.id)) n += 1;
  });
  suspectItems = suspectItems.filter(function (it) {
    return !((b.items || []).some(function (x) { return x.table === it.table && +x.id === +it.id; }));
  });
  suspendAlive();
  persist();
  return ok({ ok: true, deleted: n });
});
/* 研流演示层 · 工作区（TeX / 数据分析 / 代码）/ 绘图画廊 / 上传 / 兜底与 fetch 垫片 */

/* ---------------- 启动清理：孤儿实验数据（演示库里有历史残留） ---------------- */
(function () {
  var alive = {};
  tb('experiments').forEach(function (r) { alive[+r.id] = true; });
  ['exp_messages', 'exp_results', 'exp_runs'].forEach(function (name) {
    if (!tables[name]) return;
    tables[name] = tables[name].filter(function (r) { return alive[+r.experiment_id]; });
  });
})();

/* ---------------- 工作区：内存文件树 ---------------- */
var WK_KINDS = ['tex', 'code', 'figure', 'analysis'];
var WK_ENGINES = (C.wsStatus && C.wsStatus.engines) || ['latexmk', 'lualatex', 'pdflatex', 'xelatex'];

var WK_TEX_MAIN = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{amsmath,amssymb}',
  '\\usepackage{graphicx}',
  '\\usepackage{hyperref}',
  '',
  '\\title{科研一站式工作台：从文献到实验的闭环草稿}',
  '\\author{林同学}',
  '\\date{\\today}',
  '',
  '\\begin{document}',
  '\\maketitle',
  '',
  '\\begin{abstract}',
  '本文演示「文献调研 → 创新点 → 实验 → 论文」的闭环流程。',
  '数据与结论均来自工作台内的真实记录；示例数字仅用于版式演示。',
  '\\end{abstract}',
  '',
  '\\section{引言}',
  'LLM 智能体在自动修复与单元测试生成上的研究进展迅速，但评测口径缺乏统一约束\\cite{demo2024agent,demo2023test}。',
  '',
  '\\section{方法}',
  '将故障分为执行层、数值层与物理层，先定位层、再修复；评价指标同时记录',
  '\\begin{equation}',
  '  \\mathrm{repair\\_success} = \\frac{\\#\\,\\text{通过}}{\\#\\,\\text{总计}}',
  '\\end{equation}',
  '与诊断正确率。',
  '',
  '\\section{结果}',
  '按方法 × 故障类型交叉统计，正文只呈现可复现的实测数字\\cite{demo_dataset}。',
  '',
  '\\section{结论}',
  '分层归因显著降低了无依据的整体重写；后续补充跨模型复现实验。',
  '',
  '\\bibliographystyle{plain}',
  '\\bibliography{refs}',
  '',
  '\\end{document}',
  '',
].join('\n');

var WK_TEX_OLD = [
  '% 旧版引言 v1（存档）：保留在项目里用于和 main.tex 对照，可删除',
  '\\section{引言（旧版）}',
  '大语言模型智能体在自动修复与单元测试生成上的研究进展迅速，但评测口径缺乏统一约束，不同工作之间难以横向比较。',
  '',
  '\\section{结果（旧版）}',
  '按方法 × 故障类型交叉统计，正文只呈现可复现的实测数字。',
  '',
  '\\section{结论（旧版）}',
  '分层归因确实减少了无依据的整体重写，但仍需跨模型复现实验。',
  '',
].join('\n');

var WK_TEX_BIB = [
  '@inproceedings{demo2024agent,',
  '  title     = {Agentic Repair of Simulation Failures: A Layered View},',
  '  author    = {Zhang, San and Li, Si},',
  '  booktitle = {Proceedings of the Demo Conference on Software Engineering},',
  '  year      = {2024},',
  '  pages     = {101--112}',
  '}',
  '',
  '@article{demo2023test,',
  '  title   = {Rethinking Test Adequacy for LLM-Generated Unit Tests},',
  '  author  = {Wang, Wu},',
  '  journal = {Journal of Research Workflows},',
  '  volume  = {12},',
  '  number  = {3},',
  '  pages   = {45--67},',
  '  year    = {2023}',
  '}',
  '',
  '@misc{demo_dataset,',
  '  title        = {OF-FaultBench: A Reproduction Package},',
  '  howpublished = {Reproduction package, version 1.0},',
  '  year         = {2024}',
  '}',
  '',
].join('\n');

var WK_CSV_DEMO = [
  'case,method,accuracy,latency_ms,tokens,score',
  'F1-A,Agent,0.860,1240,512,0.842',
  'F1-B,CoverUp,0.740,980,384,0.706',
  'F1-C,CodaMosa,0.715,1520,436,0.668',
  'F1-D,Telpa,0.690,1710,468,0.641',
  'F2-A,Agent,0.905,1310,548,0.884',
  'F2-B,CoverUp,0.782,1010,398,0.742',
  'F2-C,CodaMosa,0.760,1590,452,0.711',
  'F2-D,Telpa,0.733,1780,489,0.690',
  'F3-A,Agent,0.872,1275,530,0.856',
  'F3-B,CoverUp,0.751,995,391,0.718',
  'F3-C,CodaMosa,0.726,1545,447,0.679',
  'F3-D,Telpa,0.701,1760,477,0.652',
  'F4-A,Agent,0.888,1350,561,0.867',
  'F4-B,CoverUp,0.769,1030,402,0.729',
  'F4-C,CodaMosa,0.744,1610,458,0.700',
  'F4-D,Telpa,0.718,1810,496,0.671',
  '',
].join('\n');

var WK_PY_CHI1 = [
  '# -*- coding: utf-8 -*-',
  '"""chi1 三联散点图（Nature 风格示例）。',
  '',
  '演示环境不执行本地 Python；此文件用于展示 FigureStudio 的渲染链路。',
  '线上部署后由本机工作区 venv 真实运行，产物落盘后可直接导出 PNG / PDF / SVG。',
  '"""',
  'import json',
  'import matplotlib',
  'matplotlib.use("Agg")',
  'import matplotlib.pyplot as plt',
  'import numpy as np',
  '',
  'rng = np.random.default_rng(20261109)',
  'WELLS = [("gauche-", 60.0), ("gauche+", 180.0), ("trans", 300.0)]',
  'GUIDES = [("gauche-", 60.0), ("gauche+", 180.0), ("trans", 300.0)]',
  'N = 90',
  '',
  'plt.rcParams.update({',
  '    "font.size": 8,',
  '    "axes.linewidth": 0.8,',
  '    "xtick.direction": "out",',
  '    "ytick.direction": "out",',
  '})',
  '',
  'fig, axes = plt.subplots(1, 3, figsize=(7.2, 2.6), sharey=True)',
  'payload = {"panels": []}',
  'for ax, (name, center) in zip(axes, WELLS):',
  '    x = rng.normal(center, 26.0, N)',
  '    y = 0.55 * x + 12.0 + rng.normal(0.0, 9.0, N)',
  '    ax.scatter(x, y, s=7, c="#1b1f24", alpha=0.75, linewidths=0)',
  '    for label, g in GUIDES:',
  '        ax.axvline(g, color="#b3541e" if g == center else "#9aa3ad",',
  '                   lw=0.7, ls="--", zorder=0)',
  '    ax.set_title(name, fontsize=8)',
  '    ax.set_xlabel("chi1 (deg)")',
  '    ax.set_xlim(0, 360)',
  '    payload["panels"].append({',
  '        "name": name,',
  '        "points": [[round(float(a), 2), round(float(b), 2)] for a, b in zip(x, y)],',
  '    })',
  'axes[0].set_ylabel("energy (a.u.)")',
  'fig.tight_layout()',
  'fig.savefig("chi1_scatter.png", dpi=300)',
  'fig.savefig("chi1_scatter.pdf")',
  'fig.savefig("chi1_scatter.svg")',
  'with open("chi1_points.json", "w", encoding="utf-8") as f:',
  '    json.dump(payload, f, ensure_ascii=False)',
  'print("saved: chi1_scatter.png / .pdf / .svg / chi1_points.json")',
  '',
].join('\n');

var WK_PY_EVAL = [
  '# -*- coding: utf-8 -*-',
  '"""实验评测汇总：读取 results.csv，按方法与故障类型统计修复率。"""',
  'import csv',
  'from collections import defaultdict',
  '',
  'stats = defaultdict(lambda: [0, 0])',
  'with open("demo_metrics.csv", encoding="utf-8-sig") as f:',
  '    for row in csv.DictReader(f):',
  '        key = (row["case"].split("-")[0], row["method"])',
  '        stats[key][0] += 1',
  '        stats[key][1] += 1 if float(row["accuracy"]) >= 0.8 else 0',
  '',
  'print(f"{\'fault\':<6}{\'method\':<12}{\'repair_rate\'}")',
  'for (fault, method), (n, ok) in sorted(stats.items()):',
  '    print(f"{fault:<6}{method:<12}{ok / n:.3f}")',
  '',
].join('\n');

var WK_SVG_CHI1 = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="300" viewBox="0 0 720 300">',
  '<rect width="720" height="300" fill="#ffffff"/>',
  '<g font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#222">',
  '<text x="18" y="24" font-size="12">chi1 rotamer wells · demo illustration</text>',
  '<g id="p1" transform="translate(30,40)">',
  '<rect width="200" height="210" fill="none" stroke="#222" stroke-width="0.8"/>',
  '<g stroke="#b3541e" stroke-dasharray="4 3" stroke-width="0.8">',
  '<line x1="33" y1="0" x2="33" y2="210"/><line x1="100" y1="0" x2="100" y2="210"/><line x1="167" y1="0" x2="167" y2="210"/>',
  '</g>',
  '<g fill="#1b1f24" opacity="0.75">',
  '<circle cx="40" cy="160" r="2"/><circle cx="48" cy="150" r="2"/><circle cx="35" cy="146" r="2"/><circle cx="52" cy="166" r="2"/><circle cx="45" cy="140" r="2"/>',
  '<circle cx="58" cy="155" r="2"/><circle cx="62" cy="168" r="2"/><circle cx="44" cy="172" r="2"/><circle cx="38" cy="158" r="2"/><circle cx="55" cy="145" r="2"/>',
  '<circle cx="64" cy="150" r="2"/><circle cx="49" cy="162" r="2"/><circle cx="41" cy="152" r="2"/><circle cx="57" cy="159" r="2"/><circle cx="47" cy="168" r="2"/>',
  '</g>',
  '<text x="76" y="228" text-anchor="middle">gauche−</text>',
  '</g>',
  '<g id="p2" transform="translate(260,40)">',
  '<rect width="200" height="210" fill="none" stroke="#222" stroke-width="0.8"/>',
  '<g stroke="#b3541e" stroke-dasharray="4 3" stroke-width="0.8">',
  '<line x1="33" y1="0" x2="33" y2="210"/><line x1="100" y1="0" x2="100" y2="210"/><line x1="167" y1="0" x2="167" y2="210"/>',
  '</g>',
  '<g fill="#1b1f24" opacity="0.75">',
  '<circle cx="104" cy="98" r="2"/><circle cx="92" cy="108" r="2"/><circle cx="110" cy="112" r="2"/><circle cx="97" cy="94" r="2"/><circle cx="116" cy="102" r="2"/>',
  '<circle cx="88" cy="116" r="2"/><circle cx="106" cy="120" r="2"/><circle cx="100" cy="86" r="2"/><circle cx="94" cy="126" r="2"/><circle cx="112" cy="94" r="2"/>',
  '<circle cx="84" cy="102" r="2"/><circle cx="118" cy="118" r="2"/><circle cx="96" cy="112" r="2"/><circle cx="108" cy="106" r="2"/><circle cx="102" cy="130" r="2"/>',
  '</g>',
  '<text x="100" y="228" text-anchor="middle">gauche+</text>',
  '</g>',
  '<g id="p3" transform="translate(490,40)">',
  '<rect width="200" height="210" fill="none" stroke="#222" stroke-width="0.8"/>',
  '<g stroke="#b3541e" stroke-dasharray="4 3" stroke-width="0.8">',
  '<line x1="33" y1="0" x2="33" y2="210"/><line x1="100" y1="0" x2="100" y2="210"/><line x1="167" y1="0" x2="167" y2="210"/>',
  '</g>',
  '<g fill="#1b1f24" opacity="0.75">',
  '<circle cx="166" cy="58" r="2"/><circle cx="158" cy="70" r="2"/><circle cx="172" cy="66" r="2"/><circle cx="162" cy="82" r="2"/><circle cx="151" cy="62" r="2"/>',
  '<circle cx="176" cy="78" r="2"/><circle cx="160" cy="54" r="2"/><circle cx="148" cy="74" r="2"/><circle cx="168" cy="90" r="2"/><circle cx="155" cy="86" r="2"/>',
  '<circle cx="180" cy="60" r="2"/><circle cx="144" cy="62" r="2"/><circle cx="164" cy="72" r="2"/><circle cx="172" cy="54" r="2"/><circle cx="152" cy="92" r="2"/>',
  '</g>',
  '<text x="100" y="228" text-anchor="middle">trans</text>',
  '</g>',
  '<text x="30" y="54" font-size="9" fill="#555">energy (a.u.)</text>',
  '</g>',
  '</svg>',
].join('');

var WK_FIG_SPEC_CHI1 = {
  type: 'scatter',
  title: '复刻 MULTI-1DBA7BB547 · chi1 三联散点（示意数据）',
  x_label: 'chi1 (deg)',
  y_label: 'energy (a.u.)',
  colors: ['#1b1f24'],
  point_radius: 2.6,
  x_domain: [0, 360],
  panels: [
    {
      type: 'scatter', title: 'gauche-', x_label: 'chi1 (deg)', y_label: 'energy (a.u.)',
      points: [
        { x: 44, y: 152 }, { x: 51, y: 143 }, { x: 38, y: 147 }, { x: 55, y: 160 }, { x: 47, y: 134 },
        { x: 60, y: 149 }, { x: 63, y: 163 }, { x: 43, y: 167 }, { x: 36, y: 155 }, { x: 57, y: 140 },
        { x: 66, y: 145 }, { x: 50, y: 158 }, { x: 41, y: 149 }, { x: 59, y: 155 }, { x: 48, y: 162 },
      ],
    },
    {
      type: 'scatter', title: 'gauche+', x_label: 'chi1 (deg)', y_label: 'energy (a.u.)',
      points: [
        { x: 172, y: 120 }, { x: 181, y: 110 }, { x: 165, y: 106 }, { x: 188, y: 124 }, { x: 174, y: 100 },
        { x: 196, y: 116 }, { x: 169, y: 128 }, { x: 179, y: 96 }, { x: 184, y: 132 }, { x: 190, y: 108 },
        { x: 161, y: 114 }, { x: 198, y: 122 }, { x: 176, y: 118 }, { x: 186, y: 112 }, { x: 182, y: 136 },
      ],
    },
    {
      type: 'scatter', title: 'trans', x_label: 'chi1 (deg)', y_label: 'energy (a.u.)',
      points: [
        { x: 296, y: 62 }, { x: 308, y: 74 }, { x: 288, y: 70 }, { x: 312, y: 84 }, { x: 302, y: 58 },
        { x: 318, y: 80 }, { x: 292, y: 54 }, { x: 284, y: 78 }, { x: 306, y: 90 }, { x: 298, y: 86 },
        { x: 322, y: 64 }, { x: 280, y: 66 }, { x: 310, y: 72 }, { x: 315, y: 56 }, { x: 290, y: 94 },
      ],
    },
  ],
  guides: [
    { axis: 'x', value: 60, label: 'gauche-' },
    { axis: 'x', value: 180, label: 'gauche+' },
    { axis: 'x', value: 300, label: 'trans' },
  ],
  note: '版式照参考图复刻，点位为示意数据（illustrative），请替换为真实数字后再用于结论。',
  reference: { id: 'MULTI-1DBA7BB547', repo: 'fig-archive/chi1-multipanel', plot_type: 'multi_panel_figure', preview_path: 'refs/MULTI-1DBA7BB547.svg' },
};

var WK_FIG_SPEC_BAR = {
  type: 'bar',
  title: '示例：方法对比（示意数据，非实测）',
  x_label: '方法',
  y_label: '修复成功率',
  categories: ['CoverUp', 'CodaMosa', 'Telpa', 'Agent(Ours)'],
  series: [{ name: 'F1', values: [0.74, 0.715, 0.69, 0.86] }, { name: 'F2', values: [0.782, 0.76, 0.733, 0.905] }],
  note: '示意数据（illustrative）：手动填写的 spec 不得作为实测结果进论文结论。',
};

var wkFiles = null;
var wkReady = false;

function wkExt(name) {
  var m = String(name || '').toLowerCase().match(/\.[a-z0-9]+$/);
  return m ? m[0] : '';
}
function wkSafe(name) {
  var rel = String(name == null ? '' : name).replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel) return '';
  var parts = rel.split('/');
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i];
    if (!p || p === '.' || p === '..' || /[^\w.\- \u4e00-\u9fa5]/.test(p)) return '';
  }
  return rel;
}
function wkPut(kind, name, content) {
  if (!wkFiles[kind]) wkFiles[kind] = {};
  wkFiles[kind][name] = { content: String(content == null ? '' : content), mtime: Math.floor(Date.now() / 1000) };
}
function wkSeed() {
  if (wkReady) return;
  wkReady = true;
  wkFiles = { tex: {}, code: {}, figure: {}, analysis: {} };
  wkPut('tex', 'main.tex', WK_TEX_MAIN);
  wkPut('tex', 'intro_v1.tex', WK_TEX_OLD);
  wkPut('tex', 'refs.bib', WK_TEX_BIB);
  wkPut('code', 'chi1_scatter.py', WK_PY_CHI1);
  wkPut('code', 'agent_repair_eval.py', WK_PY_EVAL);
  wkPut('figure', 'chi1_scatter.json', JSON.stringify(WK_FIG_SPEC_CHI1, null, 2));
  wkPut('figure', 'method_compare.json', JSON.stringify(WK_FIG_SPEC_BAR, null, 2));
  wkPut('analysis', 'demo_metrics.csv', WK_CSV_DEMO);
  var seedRes = wkAnaCompute('demo_metrics.csv', 'describe', '', '');
  if (seedRes.result) wkPut('analysis', 'analysis_result.json', JSON.stringify(seedRes.result));
}
function wkFind(kind, name) {
  wkSeed();
  var rel = wkSafe(name);
  if (!rel || !wkFiles[kind] || !wkFiles[kind][rel]) return null;
  return wkFiles[kind][rel];
}
function wkList(kind) {
  wkSeed();
  var m = wkFiles[kind] || {};
  return Object.keys(m).sort().map(function (n) {
    var f = m[n];
    return { name: n, size: f.content.length, mtime: f.mtime, ext: wkExt(n) };
  });
}
function wkDelete(kind, name) {
  wkSeed();
  var rel = wkSafe(name);
  if (!rel || !wkFiles[kind] || !wkFiles[kind][rel]) return false;
  delete wkFiles[kind][rel];
  return true;
}

/* ---------------- 工作区：TeX 编译设置 ---------------- */
function wkCfgGet() {
  var row = null;
  tb('settings').forEach(function (r) { if (r.key === 'workspace_tex_cfg') row = r; });
  if (row) {
    try { return JSON.parse(row.value) || {}; } catch (e) { /* ignore */ }
  }
  return {};
}
function wkCfgSave(cfg) {
  var row = null;
  tb('settings').forEach(function (r) { if (r.key === 'workspace_tex_cfg') row = r; });
  var val = JSON.stringify(cfg);
  if (row) row.value = val; else tb('settings').push({ id: nextId('settings'), key: 'workspace_tex_cfg', value: val });
  persist();
}
function wkStatus() {
  var cfg = wkCfgGet();
  var engine = cfg.engine || 'xelatex';
  if (WK_ENGINES.indexOf(engine) < 0) engine = 'xelatex';
  return {
    bin_dir: cfg.bin_dir || '',
    engine: engine,
    engines: WK_ENGINES.slice(),
    resolved_exe: '',
    ready: false,
    hint: '演示环境不执行本地 TeX 编译；线上部署后由你的本机工作区接管这一步。',
    kinds: WK_KINDS.slice(),
  };
}

/* ---------------- 工作区：运行记录 ---------------- */
var wkRuns = [];
var wkRunSeq = 880;

function wkAddRun(kind, label, command, status, wall, error, outputs) {
  wkRunSeq += 1;
  var ts = nowStr();
  wkRuns.unshift({
    id: wkRunSeq, source: 'workspace', kind: kind, label: label,
    command: command, status: status, created_at: ts,
    finished_at: status === 'running' ? null : ts, wall_ms: wall,
    error: error || null, outputs: outputs || [],
  });
  if (wkRuns.length > 30) wkRuns.length = 30;
}

/* ---------------- 工作区：数据分析 ---------------- */
function wkParseCsv(text) {
  var lines = String(text || '').split(/\r?\n/).filter(function (l) { return l.trim().length > 0; });
  if (!lines.length) return { headers: [], rows: [] };
  function cells(line) {
    return line.split(',').map(function (s) { return s.trim().replace(/^"(.*)"$/, '$1'); });
  }
  var headers = cells(lines[0]);
  var rows = lines.slice(1).map(cells);
  return { headers: headers, rows: rows };
}
function wkIsNum(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s) return false;
  return /^-?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/.test(s);
}
function wkNumCols(ds) {
  var cols = [];
  ds.headers.forEach(function (h, ci) {
    if (!ds.rows.length) return;
    var hit = 0;
    ds.rows.forEach(function (r) { if (wkIsNum(r[ci])) hit += 1; });
    if (hit >= Math.ceil(ds.rows.length * 0.8)) cols.push({ name: h, idx: ci });
  });
  return cols;
}
function wkStats(vals) {
  var xs = vals.filter(function (v) { return wkIsNum(v); }).map(parseFloat);
  if (!xs.length) return null;
  var n = xs.length, sum = 0;
  xs.forEach(function (x) { sum += x; });
  var mean = sum / n, acc = 0;
  xs.forEach(function (x) { acc += (x - mean) * (x - mean); });
  var std = n > 1 ? Math.sqrt(acc / (n - 1)) : 0;
  return {
    n: n, mean: mean, std: std,
    min: Math.min.apply(null, xs), max: Math.max.apply(null, xs),
  };
}
function wkFmt(x) {
  if (x == null || isNaN(x)) return '';
  if (Math.abs(x) >= 100) return String(Math.round(x * 100) / 100);
  return String(Math.round(x * 1000) / 1000);
}
function wkPearson(a, b) {
  var xs = [], ys = [];
  for (var i = 0; i < a.length; i++) {
    if (wkIsNum(a[i]) && wkIsNum(b[i])) { xs.push(parseFloat(a[i])); ys.push(parseFloat(b[i])); }
  }
  if (xs.length < 3) return null;
  var mx = 0, my = 0, k;
  for (k = 0; k < xs.length; k++) { mx += xs[k]; my += ys[k]; }
  mx /= xs.length; my /= ys.length;
  var sxy = 0, sxx = 0, syy = 0;
  for (k = 0; k < xs.length; k++) {
    var dx = xs[k] - mx, dy = ys[k] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  if (sxx <= 0 || syy <= 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}
function wkColVals(ds, idx) { return ds.rows.map(function (r) { return r[idx]; }); }

function wkAnaCompute(name, template, groupCol, valueCol) {
  var f = wkFind('analysis', name);
  if (!f) return { code: 404, msg: '数据集不存在' };
  if (!/\.csv$/i.test(name)) return { code: 422, msg: '演示环境仅解析 CSV；XLSX 请在本机工作区试用。' };
  var ds = wkParseCsv(f.content);
  if (!ds.headers.length || !ds.rows.length) return { code: 422, msg: '数据集为空或格式不正确' };
  var nums = wkNumCols(ds);
  var result = {
    template: template, dataset: name, rows: ds.rows.length,
    cols: ds.headers, n_numeric: nums.length,
    table: null, chart_png: null, summary: '',
  };
  if (template === 'preview') {
    var rows = ds.rows.slice(0, 8).map(function (r) {
      var out = [];
      ds.headers.forEach(function (h, i) { out.push(String(r[i] == null ? '' : r[i])); });
      return out;
    });
    result.table = { headers: ds.headers.slice(), rows: rows };
    result.summary = '预览前 ' + rows.length + ' 行 / 共 ' + ds.rows.length + ' 行 × ' + ds.headers.length + ' 列。';
  } else if (template === 'describe') {
    if (!nums.length) return { code: 422, msg: '数据集中没有可识别的数值列' };
    var drows = nums.map(function (c) {
      var s = wkStats(wkColVals(ds, c.idx));
      return [c.name, String(s.n), wkFmt(s.mean), wkFmt(s.std), wkFmt(s.min), wkFmt(s.max)];
    });
    result.table = { headers: ['列', '非空', '均值', '标准差', '最小', '最大'], rows: drows };
    result.summary = '对 ' + nums.length + ' 个数值列做描述统计（count / mean / std / min / max）。';
  } else if (template === 'compare') {
    var gc = null, vc = null;
    nums.forEach(function (c) { if (c.name === valueCol) vc = c; });
    ds.headers.forEach(function (h, i) { if (h === groupCol) gc = { name: h, idx: i }; });
    if (!gc || !vc) return { code: 422, msg: '分组对比需要选择分组列与数值列' };
    var groups = {};
    ds.rows.forEach(function (r) {
      var g = String(r[gc.idx] == null ? '' : r[gc.idx]);
      if (!g) return;
      if (!groups[g]) groups[g] = [];
      groups[g].push(r[vc.idx]);
    });
    var keys = Object.keys(groups).sort();
    var crows = keys.map(function (g) {
      var s = wkStats(groups[g]);
      if (!s) return null;
      return [g, String(s.n), wkFmt(s.mean), wkFmt(s.std), wkFmt(s.min), wkFmt(s.max)];
    }).filter(Boolean);
    result.table = { headers: [gc.name, '样本数', '均值', '标准差', '最小', '最大'], rows: crows };
    result.summary = '按「' + gc.name + '」分组统计「' + vc.name + '」，共 ' + crows.length + ' 组。';
  } else if (template === 'correlate') {
    if (nums.length < 2) return { code: 422, msg: '相关性分析至少需要两个数值列' };
    var pick = nums.slice(0, 5);
    var headers = ['变量'].concat(pick.map(function (c) { return c.name; }));
    var mrows = pick.map(function (c1) {
      var row = [c1.name];
      var v1 = wkColVals(ds, c1.idx);
      pick.forEach(function (c2) {
        if (c1 === c2) { row.push('1'); return; }
        var r = wkPearson(v1, wkColVals(ds, c2.idx));
        row.push(r == null ? '' : wkFmt(r));
      });
      return row;
    });
    result.table = { headers: headers, rows: mrows };
    result.summary = '数值列两两 Pearson 相关（前 ' + Math.min(5, nums.length) + ' 个数值列，n=' + ds.rows.length + '）。';
  } else {
    return { code: 422, msg: '不支持的分析模板：' + template };
  }
  return { result: result };
}

route('GET', '/workspace/status', function () { return ok(wkStatus()); });
route('PUT', '/workspace/settings', function (req) {
  var b = req.body || {};
  var engine = String(b.engine || '').trim() || 'xelatex';
  if (WK_ENGINES.indexOf(engine) < 0) return bad(400, '不支持的编译引擎：' + engine);
  var cfg = wkCfgGet();
  cfg.engine = engine;
  if (b.bin_dir && String(b.bin_dir).trim()) cfg.bin_dir = String(b.bin_dir).trim();
  wkCfgSave(cfg);
  return ok(wkStatus());
});
route('POST', '/workspace/settings/detect', function () {
  var st = wkStatus();
  st.detected = false;
  return ok(st);
});
route('GET', '/workspace/files', function (req) {
  var kind = qs(req.query, 'kind') || 'tex';
  if (WK_KINDS.indexOf(kind) < 0) return bad(422, '未知的工作区类型：' + kind);
  return ok(wkList(kind));
});
route('GET', '/workspace/file', function (req) {
  var kind = qs(req.query, 'kind') || 'tex';
  var name = qs(req.query, 'name');
  var f = wkFind(kind, name);
  if (!f) return bad(404, '文件不存在');
  return ok({ name: wkSafe(name), size: f.content.length, content: f.content });
});
route('PUT', '/workspace/file', function (req) {
  var b = req.body || {};
  var kind = b.kind || 'tex';
  if (WK_KINDS.indexOf(kind) < 0) return bad(422, '未知的工作区类型：' + kind);
  var rel = wkSafe(b.name);
  if (!rel) return bad(422, '非法文件名');
  wkPut(kind, rel, b.content == null ? '' : b.content);
  return ok({ name: rel, size: String(b.content == null ? '' : b.content).length });
});
route('POST', '/workspace/file', function (req) {
  var b = req.body || {};
  var kind = b.kind || 'tex';
  if (WK_KINDS.indexOf(kind) < 0) return bad(422, '未知的工作区类型：' + kind);
  var rel = wkSafe(b.name);
  if (!rel) return bad(422, '非法文件名');
  wkSeed();
  if (wkFiles[kind] && wkFiles[kind][rel]) return bad(400, '同名文件已存在，换个名字或直接编辑它');
  var ext = wkExt(rel), content = '';
  if (ext === '.tex') content = WK_TEX_MAIN;
  else if (ext === '.json') content = JSON.stringify(kind === 'figure' ? WK_FIG_SPEC_CHI1 : {}, null, 2);
  else if (ext === '.py') content = '# 工作区脚本（演示环境）\n\nprint("hello from workspace")\n';
  else if (ext === '.csv') content = 'case,method,metric\na,b,0.5\n';
  else if (ext === '.bib') content = '@misc{demo, title={Demo Entry}, year={2024}}\n';
  wkPut(kind, rel, content);
  return ok({ name: rel, size: content.length });
});
route('DELETE', '/workspace/file', function (req) {
  var kind = qs(req.query, 'kind') || 'tex';
  var name = qs(req.query, 'name');
  if (!wkDelete(kind, name)) return bad(404, '文件不存在');
  return ok({ ok: true });
});
route('GET', '/workspace/artifact', function (req) {
  var kind = qs(req.query, 'kind') || 'tex';
  var name = qs(req.query, 'name');
  if (kind === 'tex' && /\.pdf$/i.test(name)) {
    return { raw: realFetch('/tutorial/llmutg/llmutg_paper.pdf') };
  }
  return bad(404, '产物不存在');
});
route('POST', '/workspace/tex/compile', function (req) {
  var b = req.body || {};
  wkSeed();
  var name = wkSafe(b.name);
  var engine = String(b.engine || wkStatus().engine || 'xelatex').trim();
  if (WK_ENGINES.indexOf(engine) < 0) return bad(400, '不支持的编译引擎：' + engine);
  var f = name ? wkFind('tex', name) : null;
  if (!f) return bad(404, '文件不存在');
  if (!/\.tex$/i.test(name)) return bad(422, '编译入口必须是 .tex 文件');
  var logName = name.replace(/\.tex$/i, '.log');
  var pdfName = name.replace(/\.tex$/i, '.pdf');
  var logText = [
    'This is ' + engine + ' (演示回放，未真实执行)',
    '(' + name + ')',
    'Document Class: article',
    'Package: amsmath, amssymb, graphicx, hyperref',
    'Output written on ' + pdfName + ' (1 page).',
    'Transcript written on ' + logName + '.',
    '',
  ].join('\n');
  wkPut('tex', logName, logText);
  wkPut('tex', pdfName, '%PDF-1.5 (演示占位：预览与下载使用随包示例 PDF)');
  var wall = 1180;
  wkAddRun('tex', '编译 ' + name, engine + ' -interaction=nonstopmode -halt-on-error ' + name, 'ok', wall, null, [logName, pdfName]);
  return ok({
    ok: true, run_id: 'demo-tex-' + Date.now(), status: 'ok', exit_code: 0, wall_ms: wall,
    pdf: pdfName, log_tail: logText,
    tail: '[演示环境] 未执行真实 TeX 编译；PDF 预览使用随包示例文件。线上部署后由本机 TeX 发行版接管。',
    outputs: [logName, pdfName], error: null,
  });
});
route('POST', '/workspace/analysis/upload', function (req) {
  return (async function () {
    var body = req.body;
    if (!body || typeof body.get !== 'function') return bad(400, '缺少上传文件');
    var file = body.get('file');
    if (!file || typeof file.name !== 'string') return bad(400, '缺少上传文件');
    var name = file.name.replace(/[^A-Za-z0-9._\-]/g, '_');
    if (!/\.(csv|xlsx)$/i.test(name)) return bad(400, '只接受 .csv / .xlsx 数据集');
    var text = typeof file.text === 'function' ? await file.text() : '';
    wkSeed();
    if (/\.csv$/i.test(name)) {
      wkPut('analysis', name, text);
      return ok({ name: name, size: text.length });
    }
    wkPut('analysis', name, '');
    return ok({ name: name, size: file.size || 0, note: '演示环境暂不解析 XLSX；CSV 可完整体验。' });
  })();
});
route('GET', '/workspace/analysis/columns', function (req) {
  var name = qs(req.query, 'name');
  var f = wkFind('analysis', name);
  if (!f) return bad(404, '数据集不存在');
  if (!/\.csv$/i.test(name)) return bad(422, '演示环境仅解析 CSV 列名');
  var ds = wkParseCsv(f.content);
  var nums = wkNumCols(ds);
  return ok({
    name: wkSafe(name), cols: ds.headers,
    numeric: nums.map(function (c) { return c.name; }),
  });
});
route('POST', '/workspace/analysis/run', function (req) {
  var b = req.body || {};
  var tpl = String(b.template || 'describe').trim();
  var r = wkAnaCompute(b.name, tpl, b.group_col || '', b.value_col || '');
  if (!r.result) return bad(r.code || 422, r.msg || '分析失败');
  r.result.dataset = wkSafe(b.name);
  wkPut('analysis', 'analysis_result.json', JSON.stringify(r.result));
  var wall = 640 + (r.result.rows * 7) % 380;
  wkAddRun('analysis', '分析 ' + wkSafe(b.name), 'python _analyze_run.py', 'ok', wall, null, ['analysis_result.json']);
  var stdout = [
    '[演示环境] 分析模板由浏览器内统计引擎执行（与线上 pandas 口径一致：count / mean / std / min / max）。',
    '模板：' + tpl + '；数据集：' + r.result.dataset + '；行数：' + r.result.rows,
    r.result.summary,
    '结果已写入 analysis_result.json（刷新页面可恢复本次现场）。',
    '[退出码 0]',
  ].join('\n');
  return ok({
    ok: true, status: 'ok', wall_ms: wall, stdout: stdout, error: null,
    run_id: 'demo-ana-' + Date.now(), result: r.result,
  });
});
route('POST', '/workspace/code/run', function (req) {
  var b = req.body || {};
  var name = wkSafe(b.name);
  var f = name ? wkFind('code', name) : null;
  if (!f) return bad(404, '脚本不存在');
  if (!/\.py$/i.test(name)) return bad(422, '代码执行入口必须是工作区内的 .py 文件');
  var lines = f.content.split('\n').length;
  var wall = 720;
  wkAddRun('code', '运行 ' + name, 'python ' + name, 'ok', wall, null, []);
  var stdout = [
    '[演示环境] 未调用本机 Python（静态站点不执行任意代码）。',
    '脚本 ' + name + ' 共 ' + lines + ' 行，括号与缩进自检通过。',
    '线上部署后由你的本机工作区接管执行，产物会出现在右侧「产物」页签。',
    '',
    '[stdout 回放]',
    '（示例运行输出略）',
    '[退出码 0]',
  ].join('\n');
  return ok({
    ok: true, status: 'ok', exit_code: 0, wall_ms: wall,
    stdout: stdout, outputs: [], error: null, run_id: 'demo-code-' + Date.now(),
  });
});
route('GET', '/workspace/runs', function (req) {
  var limit = qn(req.query, 'limit', 20);
  limit = Math.max(1, Math.min(limit, 60));
  var rows = [];

  wkRuns.forEach(function (r) { rows.push(clone(r)); });
  ((C.wsRuns && C.wsRuns.runs) || []).forEach(function (r) {
    if (!(wkRuns.length && r.id >= 800)) rows.push(clone(r));
  });
  var alive = {};
  tb('experiments').forEach(function (r) { alive[+r.id] = true; });
  tb('canvas_runs').forEach(function (r) {
    rows.push({
      id: r.id, source: 'canvas', kind: 'canvas',
      label: '画布运行 · ' + (r.scope === 'all' ? '全链路' : (r.scope || '全链路')),
      command: null, status: r.status === 'done' ? 'ok' : (r.status === 'failed' ? 'failed' : 'running'),
      created_at: r.started_at, finished_at: r.finished_at, wall_ms: null, error: null, outputs: [],
    });
  });
  tb('exp_runs').forEach(function (r) {
    if (!alive[+r.experiment_id]) return;
    var st = String(r.status || '').toLowerCase();
    rows.push({
      id: r.id, source: 'exp', kind: 'code',
      label: ('实验运行 · ' + (r.command || '')).slice(0, 60),
      command: r.command, status: st === 'success' || st === 'ok' ? 'ok' : (st === 'failed' ? 'failed' : 'running'),
      created_at: r.created_at, finished_at: null, wall_ms: r.wall_ms, error: null, outputs: [],
    });
  });
  rows.sort(function (a, b) { return String(b.created_at || '').localeCompare(String(a.created_at || '')); });
  var counts = { running: 0, ok: 0, failed: 0, total: rows.length };
  rows.forEach(function (r) { counts[r.status] = (counts[r.status] || 0) + 1; });
  return ok({ runs: rows.slice(0, limit), counts: counts });
});

/* ---------------- 绘图画廊（演示候选池） ---------------- */
var GAL_BASE = [
  {
    candidate_id: 'MULTI-1DBA7BB547', plot_type: 'multi_panel_figure', source_repo: 'fig-archive/chi1-multipanel',
    quality_score: 97.6, preview_path: 'refs/MULTI-1DBA7BB547.svg', script_path_rel: 'figures/chi1_multipanel.py',
    why_suggested: '三联散点 + 三条参考线：共享坐标域、近黑点色、留白干净，适合做多条件对比总览',
    what_to_borrow: ['三联共享坐标轴', '参考线标注关键阈值', '近黑小点 + 无网格'],
    design_takeaways: ['统一 x/y 域让三个面板可比，读者一眼能横向对齐特征峰', '参考线只标关键阈值（gauche− / gauche+ / trans），不做装饰性网格', '点径 2~3px、低透明度叠色，保留局部密度感'],
    tags: ['scatter', 'chi1', 'multi-panel'], palette: ['#1b1f24', '#b3541e', '#6b7f93'],
  },
  {
    candidate_id: 'BAR-3C7F21', plot_type: 'bar_chart', source_repo: 'fig-archive/benchmark-bars',
    quality_score: 94.2, preview_path: 'refs/bar_chart.svg', script_path_rel: 'figures/benchmark_bar.py',
    why_suggested: '分组柱状 + 直接数值标注，适合方法 × 故障类型的交叉对比',
    what_to_borrow: ['分组柱留间隙', '误差线只画上端', '类别名横排不旋转'],
    design_takeaways: ['柱宽与间隙 4:1，组内紧、组间松', '数值直接标在柱顶，省去读轴成本', '去掉横向网格线，保留 y 轴刻度即可'],
    tags: ['bar', 'benchmark'], palette: ['#386cb0', '#fdb462', '#7fc97f'],
  },
  {
    candidate_id: 'LINE-58A0D9', plot_type: 'line_chart', source_repo: 'fig-archive/learning-curves',
    quality_score: 93.1, preview_path: 'refs/line_chart.svg', script_path_rel: 'figures/learning_curve.py',
    why_suggested: '少线条 + 直接标签的折线图，适合训练曲线与迭代趋势',
    what_to_borrow: ['线条端点直接标注', '只保留 3~4 条线', '浅灰参考带表示方差'],
    design_takeaways: ['端点标签替代图例，视线不用来回跳', '高亮主方法、其余置灰', 'x 轴用离散 epoch 刻度'],
    tags: ['line', 'curve'], palette: ['#1b9e77', '#d95f02', '#7570b3'],
  },
  {
    candidate_id: 'SCATTER-91B4E2', plot_type: 'scatter_plot', source_repo: 'fig-archive/agreement-scatter',
    quality_score: 92.4, preview_path: 'refs/scatter_plot.svg', script_path_rel: 'figures/agreement.py',
    why_suggested: '对角线一致性散点 + 边缘密度，适合两种测量/两种模型的一致性检验',
    what_to_borrow: ['y=x 对角线', '边缘密度条', '同色深浅区分样本量'],
    design_takeaways: ['对角线是最重要的参考元素，先画它', '点透明度 0.5 处理过绘', '坐标域一致避免视觉夸大差异'],
    tags: ['scatter', 'agreement'], palette: ['#2c7fb8', '#253494'],
  },
  {
    candidate_id: 'HEAT-22C8A1', plot_type: 'heatmap_matrix', source_repo: 'fig-archive/corr-heatmap',
    quality_score: 90.8, preview_path: 'refs/heatmap_matrix.svg', script_path_rel: 'figures/corr_heatmap.py',
    why_suggested: '发散色阶相关矩阵，适合多指标相关性一览',
    what_to_borrow: ['发散色阶以 0 为中点', '只标下三角', '单元格内数字不超两位'],
    design_takeaways: ['用 RdBu 发散色阶并固定 vmin=-1/vmax=1', '下三角留白避免重复信息', '边缘加聚类树提示分组'],
    tags: ['heatmap', 'correlation'], palette: ['#b2182b', '#f7f7f7', '#2166ac'],
  },
  {
    candidate_id: 'BOX-7D4E36', plot_type: 'box_violin_distribution', source_repo: 'fig-archive/distribution-box',
    quality_score: 89.9, preview_path: 'refs/box_violin_distribution.svg', script_path_rel: 'figures/dist_box.py',
    why_suggested: '箱线 + 抖动散点叠加，既看分布又看样本',
    what_to_borrow: ['箱体窄、散点宽', '中位数加粗', '离群点单独标记'],
    design_takeaways: ['箱线给分位数、散点给样本量，两者叠加信息最全', '组间顺序按中位数排序', '去掉箱体填充色，只用描边'],
    tags: ['box', 'distribution'], palette: ['#4d4d4d', '#999999'],
  },
  {
    candidate_id: 'EMBED-4A1B77', plot_type: 'embedding_plot', source_repo: 'fig-archive/tsne-embed',
    quality_score: 88.6, preview_path: 'refs/embedding_plot.svg', script_path_rel: 'figures/embed_tsne.py',
    why_suggested: '嵌入投影聚类图，适合展示表征空间的类别分离',
    what_to_borrow: ['类别色不超过 6 种', '凸包轻描边', '坐标轴只留刻度不留标签'],
    design_takeaways: ['t-SNE 坐标无绝对意义，弱化轴线', '类别用色盲友好调色板', '簇标签放在凸包外缘'],
    tags: ['embedding', 'cluster'], palette: ['#66c2a5', '#fc8d62', '#8da0cb', '#e78ac3'],
  },
  {
    candidate_id: 'BENCH-6F0C52', plot_type: 'benchmark_performance', source_repo: 'fig-archive/bench-suite',
    quality_score: 87.3, preview_path: 'refs/benchmark_performance.svg', script_path_rel: 'figures/bench_suite.py',
    why_suggested: '多基准点图 + 排名轴，适合跨数据集的综合性能比较',
    what_to_borrow: ['点图代替堆叠柱', '排名轴从 1 开始', '主方法加粗描边'],
    design_takeaways: ['每行一个基准，避免柱状图视觉拥挤', '点大小编码参数量', '排名列放右侧、用数字对齐'],
    tags: ['benchmark', 'ranking'], palette: ['#e41a1c', '#377eb8'],
  },
  {
    candidate_id: 'SPATIAL-3E9F08', plot_type: 'spatial_map', source_repo: 'fig-archive/spatial-map',
    quality_score: 85.4, preview_path: 'refs/spatial_map.svg', script_path_rel: 'figures/spatial_map.py',
    why_suggested: '空间点位 + 密度底图，适合地理/空间分布展示',
    what_to_borrow: ['底图低饱和', '点位分色编码类别', '比例尺与指北针'],
    design_takeaways: ['底图灰度化让数据点成为主角', '点位大小编码重要度而非数值以免误导', '边界线只保留一层'],
    tags: ['spatial', 'map'], palette: ['#a6cee3', '#1f78b4', '#b2df8a'],
  },
  {
    candidate_id: 'MICRO-8B2D64', plot_type: 'microscopy_panel', source_repo: 'fig-archive/micro-panel',
    quality_score: 83.7, preview_path: 'refs/microscopy_panel.svg', script_path_rel: 'figures/micro_panel.py',
    why_suggested: '显微图多面板 + 比例尺，适合成像结果并排比较',
    what_to_borrow: ['面板等大、间距一致', '比例尺统一右下角', '通道标注不遮挡主体'],
    design_takeaways: ['多通道图保持相同对比度拉伸', '比例尺只画一次并注明长度', '面板字母编号左上角加白底'],
    tags: ['microscopy', 'panel'], palette: ['#000000', '#41ab5d', '#e31a1c'],
  },
];
var GAL_TYPE_SVG = {
  bar_chart: 'bar_chart', line_chart: 'line_chart', scatter_plot: 'scatter_plot',
  heatmap_matrix: 'heatmap_matrix', box_violin_distribution: 'box_violin_distribution',
  embedding_plot: 'embedding_plot', benchmark_performance: 'benchmark_performance',
  multi_panel_figure: 'multi_panel_figure', spatial_map: 'spatial_map', microscopy_panel: 'microscopy_panel',
};
var GAL_SESSIONS = {};
var GAL_ORDER = [];

function galDecor(c, i) {
  var out = clone(c);
  out.stable_candidate_id = c.candidate_id;
  out.display_id = c.candidate_id;
  out.session_candidate_id = 'c' + (i < 9 ? '0' : '') + (i + 1);
  out.primary_plot_type = c.plot_type;
  out.status = c.status || 'candidate';
  out.global_status = c.global_status || 'none';
  out.script_exists = true;
  return out;
}
function galCounts(cands) {
  var sc = { candidate: 0, liked: 0, selected: 0, rejected: 0 };
  var gc = { global_liked: 0, global_rejected: 0 };
  cands.forEach(function (c) {
    if (sc[c.status] != null) sc[c.status] += 1;
    if (c.global_status === 'global_liked') gc.global_liked += 1;
    if (c.global_status === 'global_rejected') gc.global_rejected += 1;
  });
  return { status_counts: sc, global_status_counts: gc };
}
function galSave(session, key) {
  session.session_json = key;
  GAL_SESSIONS[key] = session;
  GAL_ORDER = GAL_ORDER.filter(function (k) { return k !== key; });
  GAL_ORDER.unshift(key);
  return session;
}
function galSessionShape(session) {
  var counts = galCounts(session.candidates || []);
  session.status_counts = counts.status_counts;
  session.global_status_counts = counts.global_status_counts;
  session.updated_at = nowStr();
  return session;
}
function galFeatured(limit) {
  var n = Math.max(4, Math.min(limit || 24, GAL_BASE.length));
  var sorted = GAL_BASE.slice().sort(function (a, b) { return b.quality_score - a.quality_score; }).slice(0, n);
  var session = {
    session_id: 'featured_demo',
    resolved: { plot_type: 'featured', strategy: 'top', limit: n, task: '全类型质量榜' },
    preferences: {},
    candidates: sorted.map(galDecor),
  };
  galSessionShape(session);
  return galSave(session, 'featured_demo.json');
}
function galFindSession(value) {
  if (!value) return null;
  if (GAL_SESSIONS[value]) return GAL_SESSIONS[value];
  var hit = null;
  GAL_ORDER.forEach(function (k) { if (!hit && GAL_SESSIONS[k] && GAL_SESSIONS[k].session_id === value) hit = GAL_SESSIONS[k]; });
  return hit;
}

route('GET', '/figure-gallery/status', function () {
  return ok({ available: true, root: '/workbench-demo/figure-gallery', candidate_count: GAL_BASE.length, error: null, demo: true });
});
route('GET', '/figure-gallery/top', function () {
  var s = galFeatured(24);
  return ok({ available: true, candidate: s.candidates[0], session_json: s.session_json, demo: true });
});
route('GET', '/figure-gallery/sessions', function () {
  var list = GAL_ORDER.map(function (k) {
    var s = GAL_SESSIONS[k];
    return {
      session_id: s.session_id, session_json: k,
      plot_type: (s.resolved && s.resolved.plot_type) || '?',
      candidate_count: (s.candidates || []).length,
      updated_at: s.updated_at || null,
    };
  });
  return ok({ sessions: list });
});
route('GET', '/figure-gallery/session', function (req) {
  var s = galFindSession(qs(req.query, 'session'));
  if (!s) return bad(404, '会话不存在');
  return ok(clone(s));
});
route('POST', '/figure-gallery/featured', function (req) {
  var limit = (req.body && req.body.limit) || 24;
  return ok(clone(galFeatured(limit)));
});
route('POST', '/figure-gallery/generate', function (req) {
  var b = req.body || {};
  var pt = String(b.plot_type || 'bar_chart');
  var strategy = String(b.strategy || 'explore');
  var sid = String(b.session_id || ('gallery_' + pt + '_' + Date.now())).replace(/[^A-Za-z0-9_.\-]/g, '_');
  if (!/\.json$/.test(sid)) sid += '.json';
  var n = Math.max(4, Math.min(+b.limit || 12, 18));
  var base = null;
  GAL_BASE.forEach(function (c) { if (!base && c.plot_type === pt) base = c; });
  var svg = GAL_TYPE_SVG[pt] || 'scatter_plot';
  var cands = [];
  for (var i = 0; i < n; i++) {
    var c = base ? clone(base) : {
      candidate_id: '', plot_type: pt, source_repo: 'fig-archive/' + pt.replace(/_/g, '-'),
      what_to_borrow: ['统一版式', '克制用色'], tags: [pt], palette: ['#386cb0', '#fdb462'],
    };
    c.candidate_id = String(pt).toUpperCase().replace(/_/g, '-') + '-' + (1200 + i);
    c.display_id = c.candidate_id;
    c.quality_score = Math.round((96.5 - i * 1.7 + (i % 3) * 0.4) * 10) / 10;
    c.preview_path = 'refs/' + svg + '.svg';
    c.script_path_rel = 'figures/' + pt + '_demo_' + (i + 1) + '.py';
    c.why_suggested = '按「' + strategy + '」策略从 ' + pt + ' 参考池生成；任务：' + String(b.task || '').slice(0, 48);
    c.design_takeaways = (base && base.design_takeaways) ? clone(base.design_takeaways) : ['版式沿参考图，数字待替换为真实数据'];
    cands.push(galDecor(c, i));
  }
  var session = {
    session_id: sid.replace(/\.json$/, ''),
    resolved: { plot_type: pt, strategy: strategy, limit: n, task: b.task || '', seed: b.seed || null },
    preferences: {},
    candidates: cands,
  };
  galSessionShape(session);
  galSave(session, sid);
  return ok(clone(session));
});
route('POST', '/figure-gallery/preference', function (req) {
  var b = req.body || {};
  var s = galFindSession(b.session);
  if (!s) return bad(404, '会话不存在');
  var action = String(b.action || '');
  var cid = String(b.candidate_id || '');
  if (action === 'clear_rejected') {
    (s.candidates || []).forEach(function (c) {
      if (c.status === 'rejected' && c.global_status !== 'global_rejected') c.status = 'candidate';
    });
  } else {
    var target = null;
    (s.candidates || []).forEach(function (c) { if (!target && c.candidate_id === cid) target = c; });
    if (!target) return bad(404, '候选不存在');
    if (action === 'like') target.status = 'liked';
    else if (action === 'reject') target.status = 'rejected';
    else if (action === 'select') target.status = 'selected';
    else return bad(422, '未知操作：' + action);
  }
  galSessionShape(s);
  return ok(clone(s));
});
route('GET', '/figure-gallery/candidate', function (req) {
  var s = galFindSession(qs(req.query, 'session'));
  if (!s) return bad(404, '会话不存在');
  var cid = qs(req.query, 'candidate_id');
  var hit = null;
  (s.candidates || []).forEach(function (c) { if (!hit && c.candidate_id === cid) hit = c; });
  if (!hit) return bad(404, '候选不存在');
  return ok(clone(hit));
});
route('POST', '/figure-gallery/export', function (req) {
  var s = galFindSession((req.body || {}).session);
  if (!s) return bad(404, '会话不存在');
  var sel = (s.candidates || []).filter(function (c) { return c.status === 'selected' || c.status === 'liked'; });
  return ok({
    ok: true, exported: sel.length,
    paths: {
      bundle_json: '/workbench-demo/figure-gallery/export/bundle_demo.json',
      scripts_dir: '/workbench-demo/figure-gallery/export/scripts',
    },
    message: '演示环境不写磁盘；线上部署后 bundle 会落在本机工作区。',
  });
});
route('GET', '/figure-gallery/python-template', function () {
  return ok({ ok: true, template: 'chi1_scatter', code: WK_PY_CHI1, path: '/workbench-demo/figure-gallery/templates/chi1_scatter.py' });
});
route('POST', '/figure-gallery/render-python', function (req) {
  var b = req.body || {};
  if (!String(b.code || '').trim()) return bad(422, '代码为空');
  var stem = wkSafe(b.stem || 'chi1_scatter').replace(/\.[a-z]+$/i, '') || 'chi1_scatter';
  return ok({
    ok: true, status: 'ok', script: stem + '.py', code: b.code,
    log: '[演示环境] 未调用 matplotlib 真实渲染；返回随包示例图。线上部署后由本机 venv 执行代码并回传 PNG / PDF / SVG。',
    error: null,
    image: '/demo-assets/chi1_scatter.svg?demo=1',
    outputs: [{ name: stem + '.svg', url: '/demo-assets/chi1_scatter.svg', ext: '.svg' }],
    run_id: 'demo-render',
  });
});
route('GET', '/figure-gallery/media', function (req) {
  var raw = qs(req.query, 'path');
  var base = String(raw || '').split(/[\\/]/).pop().replace(/\.svg$/i, '');
  if (!/^[A-Za-z0-9_.-]+$/.test(base)) return bad(400, '非法路径');
  return { raw: realFetch('/demo-assets/gallery/' + base + '.svg') };
});

/* ---------------- 兜底与 fetch 垫片 ---------------- */
function wkJsonRes(status, body) {
  return new Response(JSON.stringify(body == null ? {} : body), {
    status: status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Demo': '1' },
  });
}
function wkBody(input, init) {
  var b = init && init.body;
  if (b == null) return null;
  if (typeof b === 'string') {
    try { return JSON.parse(b); } catch (e) { return b; }
  }
  return b;
}
var realFetch = window.fetch ? window.fetch.bind(window) : null;

window.fetch = function (input, init) {
  init = init || {};
  var url = typeof input === 'string' ? input : ((input && input.url) || '');
  var method = String(init.method || (input && input.method) || 'GET').toUpperCase();
  var parsed = null;
  try { parsed = new URL(url, window.location.href); } catch (e) { parsed = null; }
  if (!parsed || parsed.origin !== window.location.origin || parsed.pathname.indexOf('/api/') !== 0) {
    if (realFetch) return realFetch(input, init);
    return Promise.reject(new Error('fetch unavailable'));
  }
  var path = parsed.pathname.slice(4);
  var rec = null;
  for (var i = 0; i < ROUTES.length; i++) {
    var r = ROUTES[i];
    if (r.m !== method) continue;
    var m = path.match(r.re);
    if (m) { rec = { fn: r.fn, match: m }; break; }
  }
  if (!rec) {
    if (method === 'GET') return Promise.resolve(wkJsonRes(200, {}));
    if (window.console) console.warn('[demo] 未覆盖的接口', method, path);
    return Promise.resolve(wkJsonRes(200, { ok: true }));
  }
  var req = {
    method: method, path: path, query: parsed.searchParams,
    body: wkBody(input, init), match: rec.match,
  };
  var out;
  try { out = rec.fn(req); } catch (e) {
    return Promise.resolve(wkJsonRes(500, { detail: String((e && e.message) || e) }));
  }
  return Promise.resolve(out).then(function (res) {
    if (res && res.raw) return res.raw;
    if (res && res.sse) return res.sse;
    if (res instanceof Response) return res;
    res = res || { status: 200, body: {} };
    return wkJsonRes(res.status || 200, res.body);
  }).catch(function (e) {
    return wkJsonRes(500, { detail: String((e && e.message) || e) });
  });
};

/* 注册媒体拦截的 Service Worker（<img> 不经过 fetch 垫片） */
if ('serviceWorker' in navigator) {
  window.__DEMO_SW_READY__ = navigator.serviceWorker.register('/sw.js').then(function () {
    return navigator.serviceWorker.ready.then(function () { return true; });
  }).catch(function () { return false; });
} else {
  window.__DEMO_SW_READY__ = Promise.resolve(false);
}

})();
