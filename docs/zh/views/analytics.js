// JobFlow — 求职分析视图（原生 ES Module，零构建）
// 全部图表使用本地 CSS / 手写 SVG，不依赖任何外部库或 CDN。

const STAGE_LABELS = {
  todo: '待投递',
  contacted: '已沟通',
  resume_sent: '已发简历',
  interviewing: '面试中',
  offer: 'Offer',
  rejected: '未通过'
};
const STAGE_BADGE = {
  todo: 'badge-muted',
  contacted: 'badge-info',
  resume_sent: 'badge-primary',
  interviewing: 'badge-warn',
  offer: 'badge-success',
  rejected: 'badge-danger'
};
const DIMENSION_KEYS = ['content', 'structure', 'evidence', 'depth', 'clarity'];
const DIMENSION_LABELS = {
  content: '内容完整度',
  structure: '结构逻辑',
  evidence: '论据支撑',
  depth: '思考深度',
  clarity: '表达清晰度'
};

let activeCleanup = null;

function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function fmtScore(value) {
  const n = num(value, 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function icon(ctx, name) {
  return (ctx && ctx.icons && ctx.icons[name]) || '';
}

function emptyLine(text) {
  return `<p class="muted an-empty-line">${esc(text)}</p>`;
}

function renderFunnel(data) {
  const funnel = asArray(data.funnel);
  const totalApps = Math.max(0, num(data.sample && data.sample.applications, num(data.totals && data.totals.applications, 0)));
  const rows = funnel
    .map((item) => {
      const stage = item && item.stage ? String(item.stage) : 'unknown';
      const label = (item && item.label) || STAGE_LABELS[stage] || stage;
      const ever = Math.max(0, num(item && item.ever, 0));
      const current = Math.max(0, num(item && item.current, 0));
      const rate = totalApps > 0 ? clamp(Math.round((ever / totalApps) * 100), 0, 100) : 0;
      const width = ever > 0 ? Math.max(rate, 3) : 0;
      return `
        <div class="an-funnel-row" data-testid="funnel-row-${esc(stage)}">
          <div class="an-funnel-label">
            <span class="an-stage-dot stage-${esc(stage)}" aria-hidden="true"></span>
            <span>${esc(label)}</span>
          </div>
          <div class="an-funnel-track" aria-hidden="true">
            <span class="an-funnel-fill stage-${esc(stage)}" style="width:${width}%"></span>
          </div>
          <div class="an-funnel-nums">
            <span class="an-funnel-ever">累计 <strong>${ever}</strong></span>
            <span class="an-funnel-current">当前 <strong>${current}</strong></span>
            <span class="an-funnel-pct">${rate}%</span>
          </div>
        </div>`;
    })
    .join('');
  return `
    <section class="card an-card" data-testid="analytics-funnel" aria-label="投递漏斗">
      <div class="section-title-row">
        <h2 class="section-title">投递漏斗</h2>
        <span class="muted an-card-sub" title="累计：曾到达过该阶段的投递去重计数（未通过单独统计）；当前：目前恰好处于该阶段的投递数。">累计 / 当前 · 以全部 ${totalApps} 条投递为基数</span>
      </div>
      <div class="an-funnel">${rows || emptyLine('暂无漏斗数据')}</div>
    </section>`;
}

function renderDirections(data) {
  const directions = asArray(data.directions);
  if (!directions.length) {
    return `
      <section class="card an-card" data-testid="analytics-directions" aria-label="投递方向">
        <div class="section-title-row"><h2 class="section-title">投递方向</h2></div>
        ${emptyLine('暂无投递方向数据，创建投递记录后会按岗位核心技能/关键词自动归类。')}
      </section>`;
  }
  const rows = directions
    .map((item) => {
      const label = item && (item.label || item.key) ? String(item.label || item.key) : '其他';
      const count = Math.max(0, num(item && item.count, 0));
      const interviewCount = Math.max(0, num(item && item.interviewCount, 0));
      const rate = clamp(Math.round(num(item && item.interviewRate, 0)), 0, 100);
      return `
        <tr>
          <td><span class="an-key">${esc(label)}</span></td>
          <td>${count}</td>
          <td>${interviewCount}</td>
          <td>
            <div class="an-rate">
              <span class="an-rate-track" aria-hidden="true"><span class="an-rate-fill" style="width:${rate}%"></span></span>
              <span class="an-rate-value">${rate}%</span>
            </div>
          </td>
        </tr>`;
    })
    .join('');
  return `
    <section class="card an-card" data-testid="analytics-directions" aria-label="投递方向">
      <div class="section-title-row">
        <h2 class="section-title">投递方向</h2>
        <span class="muted an-card-sub">按岗位首项技能/关键词分组</span>
      </div>
      <div class="an-table-wrap">
        <table class="an-table">
          <thead><tr><th scope="col">方向</th><th scope="col">申请数</th><th scope="col">面试数</th><th scope="col">面试转化率</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>`;
}

function renderResumeVersions(data) {
  const versions = asArray(data.resumeVersions);
  if (!versions.length) {
    return `
      <section class="card an-card" data-testid="analytics-resume-versions" aria-label="简历版本效果">
        <div class="section-title-row"><h2 class="section-title">简历版本效果</h2></div>
        ${emptyLine('暂无简历发送记录，把投递推进到「已发简历」后会按发送时快照统计各版本面试转化率。')}
      </section>`;
  }
  const rows = versions
    .map((item) => {
      const name = item && item.name ? String(item.name) : '未命名简历';
      const sentCount = Math.max(0, num(item && item.sentCount, 0));
      const interviewCount = Math.max(0, num(item && item.interviewCount, 0));
      const rate = clamp(Math.round(num(item && item.interviewRate, 0)), 0, 100);
      return `
        <tr>
          <td><span class="an-key">${esc(name)}</span></td>
          <td>${sentCount}</td>
          <td>${interviewCount}</td>
          <td>
            <div class="an-rate">
              <span class="an-rate-track" aria-hidden="true"><span class="an-rate-fill" style="width:${rate}%"></span></span>
              <span class="an-rate-value">${rate}%</span>
            </div>
          </td>
        </tr>`;
    })
    .join('');
  return `
    <section class="card an-card" data-testid="analytics-resume-versions" aria-label="简历版本效果">
      <div class="section-title-row">
        <h2 class="section-title">简历版本效果</h2>
        <span class="muted an-card-sub">发送数量与进入面试转化</span>
      </div>
      <div class="an-table-wrap">
        <table class="an-table">
          <thead><tr><th scope="col">简历版本</th><th scope="col">已发送</th><th scope="col">进入面试</th><th scope="col">面试转化率</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>`;
}

function renderGreetings(data) {
  const greetings = asArray(data.greetings);
  if (!greetings.length) {
    return `
      <section class="card an-card" data-testid="analytics-greetings" aria-label="打招呼话术推进">
        <div class="section-title-row"><h2 class="section-title">打招呼话术推进</h2></div>
        ${emptyLine('暂无打招呼记录。为岗位生成打招呼话术或创建投递后，这里会显示话术与推进情况。')}
      </section>`;
  }
  const generated = greetings.filter((item) => item && item.hasGreeting).length;
  const replied = greetings.filter((item) => item && item.replied).length;
  const rows = greetings
    .map((item) => {
      const stage = item && item.stage ? String(item.stage) : '';
      const stageHtml = stage
        ? `<span class="badge ${STAGE_BADGE[stage] || 'badge-muted'} an-stage-badge stage-${esc(stage)}">${esc(STAGE_LABELS[stage] || stage)}</span>`
        : '<span class="badge badge-muted">未投递</span>';
      return `
        <tr>
          <td>
            <span class="an-key">${esc(item && item.title ? item.title : '未知岗位')}</span>
            <span class="an-sub">${esc(item && item.company ? item.company : '未知公司')}</span>
          </td>
          <td>${stageHtml}</td>
          <td>${item && item.hasGreeting ? '<span class="badge badge-success">已生成话术</span>' : '<span class="badge badge-muted">未生成话术</span>'}</td>
          <td>${item && item.replied ? '<span class="badge badge-success">已推进</span>' : '<span class="badge badge-muted">未推进</span>'}</td>
        </tr>`;
    })
    .join('');
  return `
    <section class="card an-card" data-testid="analytics-greetings" aria-label="打招呼话术推进">
      <div class="section-title-row">
        <h2 class="section-title">打招呼话术推进</h2>
        <span class="muted an-card-sub">已生成话术 ${generated} 个 · 已推进 ${replied} 个</span>
      </div>
      <div class="an-table-wrap">
        <table class="an-table">
          <thead><tr><th scope="col">岗位</th><th scope="col">当前阶段</th><th scope="col">话术</th><th scope="col">推进情况</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>`;
}

function renderTrendSvg(trend) {
  const pointsData = trend
    .map((item, index) => ({
      date: item && item.date ? String(item.date) : '',
      score: clamp(num(item && item.score, 0), 0, 100),
      index
    }))
    .filter((item) => item.date);
  if (!pointsData.length) {
    return emptyLine('暂无已完成的模拟面试得分记录，完成一次模拟面试后这里会显示成长趋势。');
  }
  const width = 360;
  const height = 160;
  const padL = 34;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const n = pointsData.length;
  const pts = pointsData.map((item, i) => {
    const x = n === 1 ? padL + innerW / 2 : padL + (innerW * i) / (n - 1);
    const y = padT + innerH * (1 - item.score / 100);
    return { ...item, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  });
  const gridLines = [100, 50, 0]
    .map((value) => {
      const y = padT + innerH * (1 - value / 100);
      return `<line class="an-chart-grid" x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" />
        <text class="an-chart-axis" x="${padL - 6}" y="${y + 3}" text-anchor="end">${value}</text>`;
    })
    .join('');
  const polyline = pts.map((p) => `${p.x},${p.y}`).join(' ');
  const lineHtml = n > 1 ? `<polyline class="an-chart-line" points="${polyline}" fill="none" />` : '';
  const step = n > 5 ? Math.ceil(n / 5) : 1;
  const dotsAndLabels = pts
    .map((p, i) => {
      const showLabel = i === 0 || i === n - 1 || i % step === 0;
      const dateText = p.date.length >= 10 ? p.date.slice(5) : p.date;
      return `
        <circle class="an-chart-dot" cx="${p.x}" cy="${p.y}" r="4"><title>${esc(p.date)}：${fmtScore(p.score)} 分</title></circle>
        <text class="an-chart-point-label" x="${p.x}" y="${p.y - 9}" text-anchor="middle">${fmtScore(p.score)}</text>
        ${showLabel ? `<text class="an-chart-axis" x="${p.x}" y="${height - 8}" text-anchor="middle">${esc(dateText)}</text>` : ''}`;
    })
    .join('');
  return `
    <div class="an-trend">
      <svg class="an-trend-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="模拟面试综合得分成长趋势">
        ${gridLines}
        ${lineHtml}
        ${dotsAndLabels}
      </svg>
    </div>`;
}

function renderInterview(data, ctx) {
  const itv = data.interview && typeof data.interview === 'object' ? data.interview : {};
  const count = Math.max(0, num(itv.count, 0));
  const practiceRaw = itv.practice && typeof itv.practice === 'object' ? itv.practice : {};
  const practiceCount = Math.max(0, num(practiceRaw.count, 0));
  const practiceScored = Math.max(0, num(practiceRaw.scoredCount, 0));
  const practiceAvg = clamp(num(practiceRaw.avgScore, 0), 0, 100);
  const practiceNoteHtml = practiceCount > 0
    ? `<p class="an-practice-note" data-testid="analytics-practice">专项训练 ${practiceCount} 次${practiceScored > 0 ? `（已评分 ${practiceScored} 次，平均 ${fmtScore(practiceAvg)} 分）` : ''}，单独统计，不计入真实模拟面试能力与投递进度。</p>`
    : '';
  const dims = itv.avgByDimension && typeof itv.avgByDimension === 'object' ? itv.avgByDimension : {};
  const dimRows = DIMENSION_KEYS.map((key) => {
    const raw = clamp(num(dims[key], 0), 0, 100);
    const label = DIMENSION_LABELS[key] || key;
    return `
      <div class="an-dim-row" data-testid="interview-dim-${key}">
        <span class="an-dim-label">${esc(label)}</span>
        <span class="an-dim-track" aria-hidden="true"><span class="an-dim-fill" style="width:${raw}%"></span></span>
        <span class="an-dim-value">${fmtScore(raw)}</span>
      </div>`;
  }).join('');

  const trend = asArray(itv.trend);
  const weakTopics = asArray(itv.weakTopics).slice(0, 5);
  const maxWeak = Math.max(1, ...weakTopics.map((item) => num(item && item.count, 0)));
  const weakHtml = weakTopics.length
    ? `<ul class="an-weak-list">${weakTopics
        .map((item) => {
          const topic = item && item.topic ? String(item.topic) : '未命名薄弱项';
          const c = Math.max(0, num(item && item.count, 0));
          const width = clamp(Math.round((c / maxWeak) * 100), c > 0 ? 8 : 0, 100);
          return `
            <li class="an-weak-item">
              <span class="an-weak-topic">${esc(topic)}</span>
              <span class="an-weak-track" aria-hidden="true"><span class="an-weak-fill" style="width:${width}%"></span></span>
              <span class="an-weak-count">${c} 次</span>
            </li>`;
        })
        .join('')}</ul>`
    : '<p class="muted">暂无薄弱项记录。</p>';

  return `
    <section class="card an-card an-interview-card" data-testid="analytics-interview" aria-label="模拟面试能力">
      <div class="section-title-row">
        <h2 class="section-title">模拟面试能力</h2>
        <span class="muted an-card-sub">已完成 ${count} 次模拟面试${practiceCount > 0 ? ` · 专项训练 ${practiceCount} 次` : ''}</span>
      </div>
      ${practiceNoteHtml}
      ${count === 0
        ? `<div class="an-interview-empty">
            ${emptyLine('还没有已完成的模拟面试。完成一次模拟面试后，这里会显示五维能力均分、成长趋势与薄弱项。')}
            <a class="btn btn-sm btn-ghost" href="#/interview">${icon(ctx, 'interview')}<span>去模拟面试</span></a>
          </div>`
        : `
          <div class="an-interview-grid">
            <div class="an-dims" data-testid="analytics-interview-dims">
              <h3 class="an-subtitle">五维能力均分</h3>
              ${dimRows}
            </div>
            <div class="an-trend-wrap">
              <h3 class="an-subtitle">得分成长趋势</h3>
              ${renderTrendSvg(trend)}
            </div>
          </div>
          <div class="an-weak" data-testid="analytics-weak-topics">
            <h3 class="an-subtitle">高频薄弱项</h3>
            ${weakHtml}
          </div>`}
    </section>`;
}

function renderWeekly(data, ctx) {
  const weekly = data.weekly && typeof data.weekly === 'object' ? data.weekly : {};
  const limited = weekly.limited === true;
  const sampleSize = Math.max(0, num(weekly.sampleSize, num(data.sample && data.sample.applications, 0)));
  const suggestions = asArray(weekly.suggestions).filter((item) => typeof item === 'string' && item.trim());
  const fallbackSummary = limited
    ? `样本较少（${sampleSize} 条），结论仅供参考。`
    : '暂无周报总结，请稍后刷新重试。';
  const summary = typeof weekly.summary === 'string' && weekly.summary.trim() ? weekly.summary.trim() : fallbackSummary;
  const limitationHtml = limited
    ? `<div class="an-limitation" data-testid="analytics-limitation" role="note">
        <span class="an-limitation-icon" aria-hidden="true">!</span>
        <div>
          <strong>样本较少：</strong>仅基于 ${sampleSize} 条投递记录，结论仅供参考；建议积累到 3 条投递后再参考方向与转化率。
        </div>
      </div>`
    : '';
  return `
    <section class="card an-card an-weekly-card" data-testid="analytics-weekly" aria-label="AI 求职周报">
      <div class="section-title-row">
        <h2 class="section-title">${icon(ctx, 'sparkles')} AI 求职周报</h2>
        <span class="badge ${limited ? 'badge-warn' : 'badge-success'}">${limited ? `样本不足（${sampleSize} 条）· 仅供参考` : `基于 ${sampleSize} 条投递记录`}</span>
      </div>
      ${limitationHtml}
      <p class="an-weekly-summary">${esc(summary)}</p>
      <div class="an-weekly-suggestions">
        <h3 class="an-subtitle">下周行动建议</h3>
        ${suggestions.length
          ? `<ol class="an-suggestion-list">${suggestions.map((item) => `<li>${esc(item)}</li>`).join('')}</ol>`
          : '<p class="muted">暂无建议。</p>'}
      </div>
    </section>`;
}

export default {
  id: 'analytics',
  title: '求职分析',
  icon: 'analytics',

  async mount(container, ctx) {
    if (activeCleanup) {
      try { activeCleanup(); } catch { /* ignore */ }
      activeCleanup = null;
    }

    let alive = true;
    let loading = true;
    let errorText = '';
    let data = null;

    function render() {
      if (!alive) return;
      if (loading) {
        container.innerHTML = `
          <div class="view-page analytics-view" data-testid="analytics-view">
            <div class="an-loading" role="status" aria-live="polite">
              <span class="an-spinner" aria-hidden="true"></span>
              <span>正在汇总求职数据…</span>
            </div>
          </div>`;
        return;
      }
      if (errorText && !data) {
        container.innerHTML = `
          <div class="view-page analytics-view" data-testid="analytics-view">
            <div class="card an-error" role="alert">
              <div class="empty-icon" aria-hidden="true">${icon(ctx, 'alert')}</div>
              <h2 class="section-title">求职分析加载失败</h2>
              <p class="muted an-error-msg">${esc(errorText)}</p>
              <button type="button" class="btn btn-primary btn-sm" data-testid="analytics-retry">${icon(ctx, 'refresh')}<span>重新加载</span></button>
            </div>
          </div>`;
        return;
      }

      const raw = data && typeof data === 'object' ? data : {};
      const sample = raw.sample && typeof raw.sample === 'object' ? raw.sample : {};
      const totals = raw.totals && typeof raw.totals === 'object' ? raw.totals : {};
      const interview = raw.interview && typeof raw.interview === 'object' ? raw.interview : {};
      const practice = interview.practice && typeof interview.practice === 'object' ? interview.practice : {};
      const totalApps = Math.max(0, num(sample.applications, num(totals.applications, 0)));
      const totalJobs = Math.max(0, num(sample.jobs, num(totals.jobs, 0)));
      const totalInterviews = Math.max(0, num(interview.count, num(sample.interviews, 0)));
      const totalPractice = Math.max(0, num(practice.count, 0));
      const isEmpty = totalApps === 0 && totalJobs === 0 && totalInterviews === 0 && totalPractice === 0;
      const updatedAt = raw.generatedAt || raw.updatedAt || '';

      const emptyHtml = isEmpty
        ? `<section class="card an-empty" data-testid="analytics-empty">
            <div class="empty-icon" aria-hidden="true">${icon(ctx, 'chart')}</div>
            <div class="an-empty-text">
              <h2 class="section-title">还没有可分析的求职数据</h2>
              <p class="muted">先在岗位中心添加目标岗位并创建投递记录，完成模拟面试后，这里会展示漏斗、投递方向、简历版本转化与能力成长趋势。</p>
              <div class="row an-empty-actions">
                <a class="btn btn-primary btn-sm" href="#/jobs" data-testid="analytics-empty-jobs">${icon(ctx, 'jobs')}<span>去岗位中心</span></a>
                <a class="btn btn-ghost btn-sm" href="#/applications" data-testid="analytics-empty-applications">${icon(ctx, 'applications')}<span>去投递看板</span></a>
              </div>
            </div>
          </section>`
        : '';

      container.innerHTML = `
        <div class="view-page analytics-view" data-testid="analytics-view">
          <header class="page-header analytics-header">
            <div>
              <h1 class="page-title">求职分析</h1>
              <p class="page-sub">从投递漏斗、方向与简历版本转化，到模拟面试五维能力与 AI 周报，全面复盘你的求职进展。</p>
            </div>
            <div class="analytics-header-side">
              ${isEmpty ? '' : `<span class="an-sample muted">岗位 ${totalJobs} · 投递 ${totalApps} · 模拟面试 ${totalInterviews}${totalPractice > 0 ? ` · 专项训练 ${totalPractice}` : ''}</span>`}
              <button type="button" class="btn btn-ghost btn-sm" data-testid="analytics-refresh">${icon(ctx, 'refresh')}<span>刷新分析</span></button>
            </div>
          </header>

          ${errorText ? `<p class="an-inline-error" role="alert">${esc(errorText)}</p>` : ''}
          ${emptyHtml}

          ${isEmpty ? '' : `
          <div class="an-grid">
            ${renderFunnel(raw)}
            ${renderWeekly(raw, ctx)}
            ${renderDirections(raw)}
            ${renderResumeVersions(raw)}
            ${renderGreetings(raw)}
            ${renderInterview(raw, ctx)}
          </div>
          <details class="an-method">
            <summary class="muted">统计口径${updatedAt ? ` · 更新于 ${esc(fmtDateTime(updatedAt))}` : ''}</summary>
            <p class="muted">漏斗累计数按投递去重；简历快照用于保证发送时的内容参与统计。简历版本效果与话术推进仅为阶段记录，不代表真实回复。</p>
          </details>`}
        </div>`;
    }

    async function load(showToast) {
      loading = true;
      render();
      try {
        const res = await ctx.api('GET', '/analytics');
        if (!alive) return;
        data = res && typeof res === 'object' ? res : {};
        errorText = '';
        loading = false;
        render();
      } catch (err) {
        if (!alive) return;
        loading = false;
        errorText = (err && err.message) || '加载求职分析失败，请稍后重试';
        render();
        if (showToast && ctx.toast) ctx.toast(errorText, 'error');
      }
    }

    function findActionTarget(event) {
      let node = event.target;
      while (node && node !== container) {
        if (node.getAttribute) {
          const testid = node.getAttribute('data-testid');
          if (testid) return node;
        }
        node = node.parentNode;
      }
      return null;
    }

    function onClick(event) {
      if (!alive) return;
      const target = findActionTarget(event);
      if (!target) return;
      const testid = target.getAttribute('data-testid');
      if (testid === 'analytics-retry') {
        event.preventDefault();
        data = null;
        load(true);
      } else if (testid === 'analytics-refresh') {
        event.preventDefault();
        load(true);
      }
    }

    container.addEventListener('click', onClick);
    activeCleanup = () => {
      alive = false;
      container.removeEventListener('click', onClick);
    };

    await load(true);
  },

  unmount() {
    if (activeCleanup) {
      try { activeCleanup(); } catch { /* ignore */ }
      activeCleanup = null;
    }
  }
};
