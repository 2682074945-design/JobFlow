// JobFlow — 真实面试复盘（逐字稿 → 问答切分 → 逐题点评 → 复盘记录）
// 原生 ES Module，不依赖 web/lib/*，使用 ctx.api / ctx.getState / ctx.refresh / ctx.toast / ctx.confirm / ctx.params。
import {
  reverseIntentLabel,
  boundaryLabel,
  summarizeReversesForView,
} from './interview.js';

const DIMENSIONS = [
  ['content', '内容相关性'],
  ['structure', '逻辑结构'],
  ['evidence', '数据与证据'],
  ['depth', '思考深度'],
  ['clarity', '表达清晰度'],
];

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtDate(iso) {
  if (!iso) return '';
  const raw = String(iso);
  // 已经是 YYYY-MM-DD 形式的日期直接返回
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function clampScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function scoreTone(score) {
  if (score >= 80) return 'good';
  if (score >= 68) return 'mid';
  return 'low';
}

function radarSvg(dims) {
  const keys = DIMENSIONS.map(([k]) => k);
  const shortLabels = ['内容', '结构', '证据', '深度', '清晰'];
  const cx = 120;
  const cy = 112;
  const r = 78;
  const angle = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / 5;
  const point = (i, ratio) => [cx + Math.cos(angle(i)) * r * ratio, cy + Math.sin(angle(i)) * r * ratio];
  const polygon = (ratio) =>
    keys
      .map((_, i) => {
        const [x, y] = point(i, ratio);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  const values = keys.map((k, i) => {
    const v = clampScore(dims && dims[k]);
    const [x, y] = point(i, v / 100);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const rings = [1, 0.75, 0.5, 0.25]
    .map((ratio) => `<polygon points="${polygon(ratio)}" class="radar-grid"></polygon>`)
    .join('');
  const axes = keys
    .map((_, i) => {
      const [x, y] = point(i, 1);
      return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="radar-axis"></line>`;
    })
    .join('');
  const labels = keys
    .map((k, i) => {
      const [x, y] = point(i, 1.19);
      return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" class="radar-label">${shortLabels[i]} ${clampScore(dims && dims[k])}</text>`;
    })
    .join('');
  return `<svg class="review-radar" viewBox="0 0 240 230" role="img" aria-label="五维能力雷达图">${rings}${axes}<polygon points="${values.join(' ')}" class="radar-value"></polygon>${labels}</svg>`;
}

function dimBars(dims) {
  const rows = DIMENSIONS.map(([key, label]) => {
    const v = clampScore(dims && dims[key]);
    return `<div class="dim-row">
      <span class="dim-label">${esc(label)}</span>
      <span class="dim-track" role="img" aria-label="${esc(label)} ${v} 分"><span class="dim-fill dim-${scoreTone(v)}" style="width:${v}%"></span></span>
      <span class="dim-num">${v}</span>
    </div>`;
  }).join('');
  return `<div class="dim-bars">${rows}</div>`;
}

function bulletList(items) {
  const list = Array.isArray(items) ? items.map((x) => String(x || '').trim()).filter(Boolean) : [];
  if (!list.length) return '<p class="muted">暂无</p>';
  return `<ul class="review-bullets">${list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
}

function reverseItemHtml(item, { detail = false } = {}) {
  const boundaryTone = item.boundary === 'no_commitment' ? 'badge-warn' : item.boundary === 'needs_confirmation' ? 'badge-info' : 'badge-success';
  const cites = Array.isArray(item.citations) && item.citations.length
    ? `<div class="review-reverse-cites">${item.citations
        .map((c) => `<span class="review-reverse-cite">引用原句：「${esc(c && c.quote ? c.quote : '')}」</span>`)
        .join('')}</div>`
    : '';
  const links = [];
  if (item.interviewId) {
    links.push(
      `<a class="review-reverse-link" data-testid="${detail ? 'review-detail-reverse-open' : 'review-reverse-open'}" href="#/interview?id=${encodeURIComponent(item.interviewId)}">查看模拟面试报告</a>`
    );
  }
  if (item.jobId) {
    links.push(
      `<a class="review-reverse-link" href="#/interview?jobId=${encodeURIComponent(item.jobId)}&amp;from=review">用该岗位再练一场</a>`
    );
  }
  return `<article class="review-reverse-item" data-testid="${detail ? 'review-detail-reverse-item' : 'review-reverse-item'}" data-intent="${esc(item.intent || 'other')}">
    <div class="review-reverse-item-head">
      <span class="badge badge-muted">${esc(item.intentLabel || reverseIntentLabel(item.intent))}</span>
      <span class="badge ${boundaryTone}">${esc(boundaryLabel(item.boundary))}</span>
      ${item.at ? `<span class="muted review-reverse-time">${esc(fmtDateTime(item.at))}</span>` : ''}
    </div>
    <div class="review-reverse-q"><span class="muted">我问：</span>${esc(item.question || '')}</div>
    <div class="review-reverse-a"><span class="muted">面试官回答：</span>${esc(item.answer || '')}</div>
    ${cites}
    ${links.length ? `<div class="review-reverse-links">${links.join('')}</div>` : ''}
  </article>`;
}

/** 按岗位聚合展示模拟面试反问（按 interview.jobId 分组）。 */
export function renderReverseAggregateHtml(state = {}) {
  const interviews = Array.isArray(state.interviews) ? state.interviews : [];
  const jobs = Array.isArray(state.jobs) ? state.jobs : [];
  const summary = summarizeReversesForView({ interviews, jobs });
  if (!summary.total) {
    return `<section class="card review-reverse-section" data-testid="review-reverse-section">
      <div class="section-head"><h3 class="section-title">我的反问</h3><span class="muted">按岗位聚合 · 共 0 条</span></div>
      <div class="empty">还没有模拟面试反问记录。在模拟面试中提交反问后，会按岗位汇总到这里。</div>
    </section>`;
  }
  const groupsHtml = summary.groups
    .map((group) => `<div class="review-reverse-group" data-testid="review-reverse-group" data-job-id="${esc(group.jobId || '')}">
      <div class="review-reverse-group-head">
        <h4 class="mini-title">${esc(group.jobTitle)}${group.company ? ` · ${esc(group.company)}` : ''}</h4>
        <span class="muted">${group.count} 条</span>
      </div>
      <div class="review-reverse-list">${group.items.map((it) => reverseItemHtml({ ...it, jobId: group.jobId })).join('')}</div>
    </div>`)
    .join('');
  return `<section class="card review-reverse-section" data-testid="review-reverse-section">
    <div class="section-head"><h3 class="section-title">我的反问</h3><span class="muted">按岗位聚合 · 共 ${summary.total} 条</span></div>
    <div class="review-reverse-groups">${groupsHtml}</div>
  </section>`;
}

/** 复盘详情页内的“我的反问”区块（优先匹配同岗位，未匹配时展示全部反问）。 */
export function renderDetailReverseHtml(review, state = {}) {
  const interviews = Array.isArray(state.interviews) ? state.interviews : [];
  const jobs = Array.isArray(state.jobs) ? state.jobs : [];
  const summary = summarizeReversesForView({ interviews, jobs });
  const items = [];
  if (summary.total) {
    const company = String((review && review.company) || '').trim().toLowerCase();
    const role = String((review && review.role) || '').trim().toLowerCase();
    if (company || role) {
      const matchedJobIds = new Set();
      for (const job of jobs) {
        if (!job || !job.id) continue;
        const jc = String(job.company || '').trim().toLowerCase();
        const jt = String(job.title || '').trim().toLowerCase();
        const companyHit = Boolean(company && jc && (jc.includes(company) || company.includes(jc)));
        const roleHit = Boolean(role && jt && (jt.includes(role) || role.includes(jt)));
        const ok = company && role ? companyHit && roleHit : company ? companyHit : roleHit;
        if (ok) matchedJobIds.add(job.id);
      }
      for (const group of summary.groups) {
        if (group.jobId && matchedJobIds.has(group.jobId)) {
          items.push(...group.items.map((it) => ({ ...it, jobId: group.jobId })));
        }
      }
    }
  }
  if (!items.length) {
    for (const group of summary.groups) {
      items.push(...group.items.map((it) => ({ ...it, jobId: group.jobId })));
    }
  }
  const selected = items.slice(0, 8);
  const body = selected.length
    ? selected.map((it) => reverseItemHtml(it, { detail: true })).join('')
    : '<div class="empty">还没有模拟反问记录。在模拟面试结尾或过程中记录反问后，会显示在这里。</div>';
  return `<div class="review-detail-reverse" data-testid="review-detail-reverse">
    <h4 class="mini-title">我的反问</h4>
    <div class="review-detail-reverse-list">${body}</div>
  </div>`;
}

let activeCleanup = null;

export default {
  id: 'review',
  title: '面试复盘',
  icon: 'review',

  async mount(container, ctx) {
    let disposed = false;
    activeCleanup = () => {
      disposed = true;
    };

    let detail = null;
    let localOverride = null;
    let form = { title: '', company: '', role: '', at: '', transcript: '' };
    const ui = { analyzing: false, deletingId: '', loadingDetail: false };

    function safeToast(message, kind = 'info') {
      try {
        if (typeof ctx.toast === 'function') ctx.toast(message, kind);
      } catch {
        // ignore
      }
    }

    function getState() {
      try {
        return (typeof ctx.getState === 'function' ? ctx.getState() : null) || {};
      } catch {
        return {};
      }
    }

    function setHash(id) {
      try {
        const target = id ? `#/review?id=${encodeURIComponent(id)}` : '#/review';
        if (typeof location !== 'undefined' && location.hash !== target) {
          history.replaceState(null, '', target);
        }
      } catch {
        // ignore
      }
    }

    function getParam(name) {
      try {
        return ctx.params && typeof ctx.params.get === 'function' ? ctx.params.get(name) : null;
      } catch {
        return null;
      }
    }

    function currentReviews() {
      if (Array.isArray(localOverride)) return localOverride.slice();
      const state = getState();
      return Array.isArray(state.reviews) ? state.reviews.slice() : [];
    }

    function sortedReviews(list) {
      return list
        .filter((r) => r && typeof r === 'object')
        .slice()
        .sort((a, b) => String(b.createdAt || b.at || '').localeCompare(String(a.createdAt || a.at || '')));
    }

    async function refreshReviews(overrideList = null) {
      if (overrideList) localOverride = overrideList.slice();
      try {
        if (typeof ctx.refresh === 'function') await ctx.refresh();
        localOverride = null;
      } catch {
        // 刷新失败时保留本地乐观更新，避免列表丢失
      }
    }

    function render() {
      if (disposed) return;
      const reviews = sortedReviews(currentReviews());
      container.innerHTML = `<div class="review-view" data-testid="review-view">
        <div class="page-header review-page-head">
          <div>
            <h2 class="page-title">面试复盘</h2>
            <p class="page-sub">粘贴真实面试逐字稿，自动切分问答并逐题评估，沉淀可复用的改进建议。</p>
          </div>
        </div>
        <div class="review-layout">
          <div class="review-left">
            ${formHtml()}
            ${listHtml(reviews)}
          </div>
          <div class="review-right">
            ${detail ? detailHtml(detail) : ui.loadingDetail ? '<section class="card review-detail-empty"><div class="empty">正在加载复盘详情…</div></section>' : emptyDetailHtml()}
          </div>
        </div>
        ${renderReverseAggregateHtml(getState())}
      </div>`;
      bind();
    }

    function formHtml() {
      return `<section class="card review-form-card">
        <h3 class="section-title">复盘一场真实面试</h3>
        <div class="review-form-grid">
          <div class="field">
            <label class="label" for="review-title">标题（可选）</label>
            <input id="review-title" class="input" type="text" data-testid="review-title" value="${esc(form.title)}" placeholder="如：星河科技产品一面复盘" autocomplete="off">
          </div>
          <div class="field">
            <label class="label" for="review-company">公司（可选）</label>
            <input id="review-company" class="input" type="text" data-testid="review-company" value="${esc(form.company)}" placeholder="如：星河科技" autocomplete="off">
          </div>
          <div class="field">
            <label class="label" for="review-role">岗位（可选）</label>
            <input id="review-role" class="input" type="text" data-testid="review-role" value="${esc(form.role)}" placeholder="如：产品经理" autocomplete="off">
          </div>
          <div class="field">
            <label class="label" for="review-at">面试时间（可选）</label>
            <input id="review-at" class="input" type="text" data-testid="review-at" value="${esc(form.at)}" placeholder="如：2024-05-20" autocomplete="off">
          </div>
        </div>
        <div class="field">
          <label class="label" for="review-transcript">面试逐字稿</label>
          <textarea id="review-transcript" class="textarea review-transcript" data-testid="review-transcript" rows="12" placeholder="面试官：请先做一个自我介绍。&#10;候选人：我是……&#10;面试官：请讲一个你主导的项目。&#10;候选人：……">${esc(form.transcript)}</textarea>
        </div>
        <details class="review-format-help">
          <summary class="muted">逐字稿格式说明</summary>
          <p class="muted">支持「面试官：/候选人：」「问：/答：」、空行分段等格式；没有明显结构时也会按句子交替切分。</p>
        </details>
        <div class="review-form-actions">
          <span class="muted review-char-count" data-role="char-count">逐字稿 ${form.transcript.trim().length} 字</span>
          <button type="button" class="btn btn-primary" data-testid="review-analyze" ${ui.analyzing ? 'disabled' : ''}>
            ${ui.analyzing ? '正在分析逐字稿…' : '开始分析复盘'}
          </button>
        </div>
      </section>`;
    }

    function listHtml(reviews) {
      if (!reviews.length) {
        return `<section class="card review-list-card">
          <div class="section-head"><h3 class="section-title">复盘记录</h3><span class="muted">共 0 条</span></div>
          <div class="review-list" data-testid="review-list">
            <div class="empty">还没有复盘记录。在上方粘贴一段真实面试逐字稿，点击「开始分析复盘」，即可生成逐题点评与改进建议。</div>
          </div>
        </section>`;
      }
      const rows = reviews
        .map((r) => {
          const score = r.analysis ? clampScore(r.analysis.overallScore) : 0;
          const metaParts = [];
          if (r.company) metaParts.push(r.company);
          if (r.role) metaParts.push(r.role);
          const meta = metaParts.length ? metaParts.join(' · ') : '未填写公司/岗位';
          const active = detail && detail.id === r.id;
          return `<article class="review-list-item ${active ? 'active' : ''}" data-testid="review-list-item">
            <button type="button" class="review-list-main" data-action="open-review" data-id="${esc(r.id)}">
              <span class="review-list-title">${esc(r.title || '真实面试复盘')}</span>
              <span class="review-list-meta muted">${esc(meta)} · ${esc(fmtDate(r.at || r.createdAt))}</span>
            </button>
            <div class="review-list-side">
              <span class="review-score-badge score-${scoreTone(score)}" aria-label="总分 ${score}">${score} 分</span>
              <button type="button" class="btn btn-sm btn-ghost btn-danger-ghost" data-testid="review-delete" data-action="delete-review" data-id="${esc(r.id)}" ${ui.deletingId === r.id ? 'disabled' : ''}>${ui.deletingId === r.id ? '删除中…' : '删除'}</button>
            </div>
          </article>`;
        })
        .join('');
      return `<section class="card review-list-card">
        <div class="section-head"><h3 class="section-title">复盘记录</h3><span class="muted">共 ${reviews.length} 条</span></div>
        <div class="review-list" data-testid="review-list">${rows}</div>
      </section>`;
    }

    function emptyDetailHtml() {
      return `<section class="card review-detail-empty">
        <div class="empty">
          <strong>暂无复盘详情</strong>
          <p>选择一条复盘记录查看逐题分析；还没有记录时，先粘贴逐字稿开始新的复盘。</p>
        </div>
      </section>`;
    }

    function detailHtml(review) {
      const analysis = review.analysis && typeof review.analysis === 'object' ? review.analysis : {};
      const overall = clampScore(analysis.overallScore);
      const dims = analysis.dimensions && typeof analysis.dimensions === 'object' ? analysis.dimensions : {};
      const items =
        Array.isArray(analysis.items) && analysis.items.length
          ? analysis.items
          : (Array.isArray(review.extracted) ? review.extracted : []).map((it) => ({
              question: it.question,
              answer: it.answer,
              topic: it.topic,
              score: null,
              feedback: '',
              improvedAnswer: '',
            }));
      const metaParts = [];
      if (review.company) metaParts.push(review.company);
      if (review.role) metaParts.push(review.role);
      if (review.at) metaParts.push(fmtDate(review.at));
      const meta = metaParts.join(' · ');

      const itemsHtml = items.length
        ? items
            .map((it, idx) => {
              const hasScore = it && it.score !== null && it.score !== undefined && Number.isFinite(Number(it.score));
              const score = hasScore ? clampScore(it.score) : null;
              const topic = it && it.topic ? String(it.topic) : '综合';
              return `<article class="review-item" data-testid="review-detail-item">
                <header class="review-item-head">
                  <div class="review-item-tags">
                    <span class="badge">第 ${idx + 1} 题</span>
                    <span class="badge badge-muted">${esc(topic)}</span>
                  </div>
                  ${score !== null ? `<span class="review-item-score score-${scoreTone(score)}" aria-label="本题得分 ${score}">${score} 分</span>` : ''}
                </header>
                <div class="review-item-q"><span class="muted">面试官：</span>${esc(it.question || '')}</div>
                <div class="review-item-a"><span class="muted">我的回答：</span>${esc(it.answer || '')}</div>
                ${it.feedback ? `<div class="review-item-block review-feedback"><strong>点评：</strong>${esc(it.feedback)}</div>` : ''}
                ${it.improvedAnswer ? `<div class="review-item-block review-improved"><strong>参考改进回答：</strong><div class="review-improved-body">${esc(it.improvedAnswer)}</div></div>` : ''}
              </article>`;
            })
            .join('')
        : '<div class="empty">本次复盘没有提取到有效问答内容。</div>';

      return `<section class="card review-detail" data-testid="review-detail">
        <div class="review-detail-head">
          <div class="review-detail-title-wrap">
            <h3 class="section-title review-detail-title">${esc(review.title || '真实面试复盘')}</h3>
            <p class="muted review-detail-meta">${meta ? `${esc(meta)} · ` : ''}${review.createdAt ? `分析于 ${esc(fmtDateTime(review.createdAt))}` : ''}</p>
          </div>
          <div class="review-score-ring score-${scoreTone(overall)}" aria-label="复盘总分 ${overall}">
            <strong>${overall}</strong>
            <span>整体得分</span>
          </div>
        </div>
        ${analysis.summary ? `<p class="review-summary">${esc(analysis.summary)}</p>` : ''}
        <div class="review-detail-grid">
          <div class="review-detail-dims">
            <h4 class="mini-title">五维能力</h4>
            <div class="review-radar-wrap">${radarSvg(dims)}</div>
            ${dimBars(dims)}
          </div>
          <div class="review-detail-lists">
            <div class="review-list-block"><h4 class="mini-title">亮点</h4>${bulletList(analysis.strengths)}</div>
            <div class="review-list-block"><h4 class="mini-title">待提升</h4>${bulletList(analysis.weaknesses)}</div>
            <div class="review-list-block"><h4 class="mini-title">改进建议</h4>${bulletList(analysis.suggestions)}</div>
          </div>
        </div>
        <div class="review-detail-actions">
          <button type="button" class="btn btn-ghost" data-testid="review-print" data-action="print">打印 / 导出复盘</button>
          <button type="button" class="btn btn-ghost btn-danger-ghost" data-testid="review-delete-current" data-action="delete-review" data-id="${esc(review.id)}" ${ui.deletingId === review.id ? 'disabled' : ''}>${ui.deletingId === review.id ? '删除中…' : '删除此复盘'}</button>
        </div>
        <div class="review-items-wrap">
          <h4 class="mini-title">逐题回顾（${items.length} 题）</h4>
          <div class="review-items">${itemsHtml}</div>
        </div>
        ${renderDetailReverseHtml(review, getState())}
        ${review.transcript ? `<details class="review-transcript-origin"><summary>查看原始逐字稿</summary><div class="review-transcript-origin-body">${esc(review.transcript)}</div></details>` : ''}
      </section>`;
    }

    function bind() {
      const q = (sel) => container.querySelector(sel);
      const qa = (sel) => Array.from(container.querySelectorAll(sel));

      const bindInput = (testid, key) => {
        const el = q(`[data-testid="${testid}"]`);
        if (el) {
          el.addEventListener('input', (e) => {
            form[key] = e.target.value;
            if (key === 'transcript') {
              const counter = q('[data-role="char-count"]');
              if (counter) counter.textContent = `逐字稿 ${String(form.transcript || '').trim().length} 字`;
            }
          });
        }
      };
      bindInput('review-title', 'title');
      bindInput('review-company', 'company');
      bindInput('review-role', 'role');
      bindInput('review-at', 'at');
      bindInput('review-transcript', 'transcript');

      const analyzeBtn = q('[data-testid="review-analyze"]');
      if (analyzeBtn) analyzeBtn.addEventListener('click', analyze);

      qa('[data-action="open-review"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-id');
          if (id) openReview(id);
        });
      });
      qa('[data-action="delete-review"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-id');
          if (id) deleteReview(id);
        });
      });
      qa('[data-action="print"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          try {
            window.print();
          } catch {
            // ignore
          }
        });
      });
    }

    async function analyze() {
      if (ui.analyzing) return;
      const transcript = String(form.transcript || '').trim();
      if (!transcript) {
        safeToast('请先粘贴面试逐字稿，再开始分析', 'warn');
        const ta = container.querySelector('[data-testid="review-transcript"]');
        if (ta && typeof ta.focus === 'function') ta.focus();
        return;
      }
      ui.analyzing = true;
      render();
      try {
        const body = { transcript };
        if (String(form.title || '').trim()) body.title = String(form.title).trim();
        if (String(form.company || '').trim()) body.company = String(form.company).trim();
        if (String(form.role || '').trim()) body.role = String(form.role).trim();
        if (String(form.at || '').trim()) body.at = String(form.at).trim();
        const res = await ctx.api('POST', '/reviews', body);
        const review = res && res.review ? res.review : null;
        if (!review) throw new Error('分析失败：响应缺少复盘数据');
        detail = review;
        form = { title: '', company: '', role: '', at: '', transcript: '' };
        setHash(review.id);
        const existing = currentReviews().filter((r) => r && r.id !== review.id);
        await refreshReviews([review, ...existing]);
        safeToast('复盘分析完成，已生成逐题点评', 'success');
      } catch (err) {
        // 失败时保留表单与逐字稿内容
        safeToast((err && err.message) || '分析复盘失败，请稍后重试', 'error');
      } finally {
        ui.analyzing = false;
        render();
      }
    }

    async function openReview(id) {
      if (!id) return;
      let review = currentReviews().find((r) => r && r.id === id) || null;
      if (review) {
        detail = review;
        setHash(review.id);
        render();
        return;
      }
      ui.loadingDetail = true;
      render();
      try {
        const res = await ctx.api('GET', `/reviews/${encodeURIComponent(id)}`);
        review = res && res.review ? res.review : null;
        if (!review) throw new Error('未找到该复盘记录');
        detail = review;
        setHash(review.id);
      } catch (err) {
        safeToast((err && err.message) || '加载复盘详情失败', 'error');
      } finally {
        ui.loadingDetail = false;
        render();
      }
    }

    async function deleteReview(id) {
      if (!id || ui.deletingId) return;
      let ok = true;
      if (typeof ctx.confirm === 'function') {
        try {
          ok = await ctx.confirm({
            title: '删除复盘记录',
            message: '删除后无法恢复，确认删除这条面试复盘记录吗？',
            confirmText: '删除',
            danger: true,
          });
        } catch {
          ok = false;
        }
      }
      if (!ok || disposed) return;
      ui.deletingId = id;
      render();
      try {
        await ctx.api('DELETE', `/reviews/${encodeURIComponent(id)}`);
        const remaining = currentReviews().filter((r) => r && r.id !== id);
        await refreshReviews(remaining);
        if (detail && detail.id === id) {
          detail = null;
          setHash('');
        }
        safeToast('已删除复盘记录', 'success');
      } catch (err) {
        safeToast((err && err.message) || '删除失败，请稍后重试', 'error');
      } finally {
        ui.deletingId = '';
        render();
      }
    }

    // 初次渲染：支持 ?id= 直接打开某条复盘
    const initialId = getParam('id');
    if (initialId) {
      const found = currentReviews().find((r) => r && r.id === initialId) || null;
      if (found) {
        detail = found;
        render();
      } else {
        render();
        await openReview(initialId);
      }
    } else {
      render();
    }
  },

  unmount() {
    if (typeof activeCleanup === 'function') {
      try {
        activeCleanup();
      } finally {
        activeCleanup = null;
      }
    }
  },
};
