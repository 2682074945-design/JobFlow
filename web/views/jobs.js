// JobFlow 2.0 — 岗位中心视图（原生 ES Module，零构建）
// 只通过 ctx 提供的能力与后端交互，不直接 import web/lib/*。

const PRIORITY_LABELS = { high: '高优先级', medium: '中优先级', low: '低优先级' };
const PRIORITY_BADGE = { high: 'badge-danger', medium: 'badge-warn', low: 'badge-muted' };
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
  contacted: 'badge-warn',
  resume_sent: 'badge-info',
  interviewing: 'badge-warn',
  offer: 'badge-success',
  rejected: 'badge-danger'
};
const SOURCE_LABELS = { manual: '手动添加', paste: '粘贴 JD', extension: '浏览器扩展', demo: '示例数据' };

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

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fmtDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function icon(ctx, name) {
  return (ctx && ctx.icons && ctx.icons[name]) || '';
}

function safeHttpUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch {
    /* ignore */
  }
  return /^https?:\/\//i.test(raw) ? raw : '';
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function jobStatusLabel(job, app) {
  if (app && app.stage) return STAGE_LABELS[app.stage] || app.stage;
  return job && job.analysis ? '待投递' : '未分析';
}

function splitListInput(value) {
  return String(value || '')
    .split(/[、,，;；\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function splitLinesInput(value) {
  return String(value || '')
    .split(/\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

async function copyText(text) {
  const value = String(text || '');
  if (!value) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      /* fall through to legacy copy */
    }
  }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    if (ta.setSelectionRange) ta.setSelectionRange(0, value.length);
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function renderScoreRing(score) {
  const safe = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const dash = (circumference * safe) / 100;
  return `
    <div class="jobs-score" data-testid="job-score">
      <svg class="jobs-score-ring" viewBox="0 0 88 88" role="img" aria-label="岗位匹配度 ${safe} 分">
        <circle class="jobs-score-ring-bg" cx="44" cy="44" r="${radius}"></circle>
        <circle class="jobs-score-ring-fg" cx="44" cy="44" r="${radius}"
          stroke-dasharray="${dash.toFixed(1)} ${(circumference - dash).toFixed(1)}"
          transform="rotate(-90 44 44)"></circle>
        <text class="jobs-score-ring-text" x="44" y="44" text-anchor="middle" dominant-baseline="central">${safe}</text>
      </svg>
      <div class="jobs-score-meta">
        <strong class="jobs-score-num">${safe}<span>分</span></strong>
        <span class="muted">岗位匹配度</span>
      </div>
    </div>`;
}

function renderAnalysis(analysis) {
  const matched = asArray(analysis.matched);
  const gaps = asArray(analysis.gaps);
  const suggestions = asArray(analysis.suggestions);
  const matchedHtml = matched.length
    ? `<ul class="jobs-tags" data-testid="job-matched">${matched.map((item) => `<li class="jobs-tag jobs-tag-match">${esc(item)}</li>`).join('')}</ul>`
    : `<p class="muted" data-testid="job-matched">暂未匹配到岗位明确列出的技能，可在简历中补充相关经历。</p>`;
  const gapsHtml = gaps.length
    ? `<ul class="jobs-tags" data-testid="job-gaps">${gaps.map((item) => `<li class="jobs-tag jobs-tag-gap">${esc(item)}</li>`).join('')}</ul>`
    : `<p class="muted" data-testid="job-gaps">岗位关键要求均已覆盖，暂无明显差距。</p>`;
  const suggestionsHtml = suggestions.length
    ? `<ol class="jobs-suggestions" data-testid="job-suggestions">${suggestions.map((item) => `<li>${esc(item)}</li>`).join('')}</ol>`
    : `<p class="muted" data-testid="job-suggestions">暂无建议。</p>`;
  return `
    <div class="jobs-analysis-body">
      <div class="jobs-analysis-top">
        ${renderScoreRing(analysis.score)}
        <p class="jobs-analysis-summary" data-testid="job-analysis-summary">${esc(analysis.summary || '已完成匹配分析。')}</p>
      </div>
      <div class="jobs-analysis-grid">
        <div class="jobs-analysis-block">
          <h4 class="jobs-subtitle">已匹配优势</h4>
          ${matchedHtml}
        </div>
        <div class="jobs-analysis-block">
          <h4 class="jobs-subtitle">待补强差距</h4>
          ${gapsHtml}
        </div>
      </div>
      <div class="jobs-analysis-block">
        <h4 class="jobs-subtitle">行动建议</h4>
        ${suggestionsHtml}
      </div>
      ${analysis.updatedAt ? `<p class="muted jobs-updated">分析更新于 ${esc(fmtDateTime(analysis.updatedAt))}</p>` : ''}
    </div>`;
}

function renderAddBasics(draft) {
  const value = (key) => esc((draft && draft[key]) || '');
  return `
    <div class="jobs-form-grid">
      <div class="field">
        <label class="label" for="job-add-title">岗位名称</label>
        <input id="job-add-title" class="input" type="text" data-testid="job-add-title" data-add-field="title" value="${value('title')}" placeholder="如：前端开发工程师" />
      </div>
      <div class="field">
        <label class="label" for="job-add-company">公司名称</label>
        <input id="job-add-company" class="input" type="text" data-testid="job-add-company" data-add-field="company" value="${value('company')}" placeholder="如：示例科技有限公司" />
      </div>
      <div class="field">
        <label class="label" for="job-add-location">工作地点</label>
        <input id="job-add-location" class="input" type="text" data-testid="job-add-location" data-add-field="location" value="${value('location')}" placeholder="如：杭州（可选）" />
      </div>
      <div class="field">
        <label class="label" for="job-add-salary">薪资范围</label>
        <input id="job-add-salary" class="input" type="text" data-testid="job-add-salary" data-add-field="salary" value="${value('salary')}" placeholder="如：20k-35k（可选）" />
      </div>
      <div class="field jobs-field-wide">
        <label class="label" for="job-add-url">岗位链接</label>
        <input id="job-add-url" class="input" type="url" data-testid="job-add-url" data-add-field="url" value="${value('url')}" placeholder="https://example.com/job/123（可选）" />
      </div>
    </div>`;
}

function renderExtrasEditor(extras) {
  return `
    <div class="jobs-parsed" data-testid="job-add-parsed">
      <p class="jobs-parsed-tip">AI 已解析出以下内容，可按需修改后保存：</p>
      <div class="field">
        <label class="label" for="job-field-keywords">关键词（用顿号或逗号分隔）</label>
        <input id="job-field-keywords" class="input" type="text" data-testid="job-field-keywords" data-extra-field="keywords" value="${esc(asArray(extras.keywords).join('、'))}" placeholder="如：React、TypeScript、前端开发" />
      </div>
      <div class="field">
        <label class="label" for="job-field-skills">核心技能（用顿号或逗号分隔）</label>
        <input id="job-field-skills" class="input" type="text" data-testid="job-field-skills" data-extra-field="skills" value="${esc(asArray(extras.skills).join('、'))}" placeholder="如：React、JavaScript" />
      </div>
      <div class="field">
        <label class="label" for="job-field-responsibilities">岗位职责（每行一条）</label>
        <textarea id="job-field-responsibilities" class="textarea" rows="3" data-testid="job-field-responsibilities" data-extra-field="responsibilities">${esc(asArray(extras.responsibilities).join('\n'))}</textarea>
      </div>
      <div class="field">
        <label class="label" for="job-field-requirements">任职要求（每行一条）</label>
        <textarea id="job-field-requirements" class="textarea" rows="3" data-testid="job-field-requirements" data-extra-field="requirements">${esc(asArray(extras.requirements).join('\n'))}</textarea>
      </div>
    </div>`;
}

function renderJobList(jobs, appByJob, selectedId, ctx) {
  if (!jobs.length) {
    return `<div class="empty jobs-list-empty">
      <div class="empty-icon" aria-hidden="true">${icon(ctx, 'jobs')}</div>
      <p>还没有岗位</p>
      <p class="muted">在左侧粘贴岗位 JD，点击「AI 解析 JD」后保存，即可开始匹配分析。</p>
    </div>`;
  }
  return jobs
    .map((job) => {
      const app = appByJob.get(job.id) || null;
      const active = job.id === selectedId;
      const score = job.analysis && typeof job.analysis.score === 'number' ? job.analysis.score : null;
      const priority = PRIORITY_LABELS[job.priority] ? job.priority : 'medium';
      const status = jobStatusLabel(job, app);
      const metaParts = [job.location, job.salary].filter(Boolean);
      return `
        <button type="button" class="job-item${active ? ' active' : ''}" data-testid="job-item" data-id="${esc(job.id)}" data-priority="${esc(job.priority || 'medium')}" aria-pressed="${active ? 'true' : 'false'}">
          <span class="job-item-main">
            <span class="job-item-title">${esc(job.title || '未命名岗位')}</span>
            <span class="job-item-company">${esc(job.company || '目标公司')}</span>
            <span class="job-item-meta">
              ${metaParts.length ? `<span class="job-item-meta-text">${esc(metaParts.join(' · '))}</span>` : '<span class="muted">地点/薪资待补充</span>'}
            </span>
          </span>
          <span class="job-item-side">
            <span class="badge ${PRIORITY_BADGE[priority] || 'badge-muted'}">${esc(PRIORITY_LABELS[priority] || '中优先级')}</span>
            <span class="job-item-score" title="岗位匹配度">${score === null ? '未分析' : `匹配 ${esc(score)} 分`}</span>
            <span class="job-item-status">${esc(status)}</span>
          </span>
        </button>`;
    })
    .join('');
}

function renderEditForm(job, draftInput) {
  const draft = draftInput || {};
  const value = (key) => esc(draft[key] !== undefined ? draft[key] : job[key] || '');
  return `
    <form class="jobs-edit-form" data-testid="job-edit-form" onsubmit="return false">
      <div class="jobs-form-grid">
        <div class="field">
          <label class="label" for="job-edit-title">岗位名称</label>
          <input id="job-edit-title" class="input" type="text" data-edit-field="title" data-testid="job-edit-title" value="${value('title')}" />
        </div>
        <div class="field">
          <label class="label" for="job-edit-company">公司名称</label>
          <input id="job-edit-company" class="input" type="text" data-edit-field="company" data-testid="job-edit-company" value="${value('company')}" />
        </div>
        <div class="field">
          <label class="label" for="job-edit-location">工作地点</label>
          <input id="job-edit-location" class="input" type="text" data-edit-field="location" data-testid="job-edit-location" value="${value('location')}" />
        </div>
        <div class="field">
          <label class="label" for="job-edit-salary">薪资范围</label>
          <input id="job-edit-salary" class="input" type="text" data-edit-field="salary" data-testid="job-edit-salary" value="${value('salary')}" />
        </div>
        <div class="field jobs-field-wide">
          <label class="label" for="job-edit-url">岗位链接</label>
          <input id="job-edit-url" class="input" type="url" data-edit-field="url" data-testid="job-edit-url" value="${value('url')}" />
        </div>
      </div>
      <div class="row jobs-edit-actions">
        <button type="button" class="btn btn-primary btn-sm" data-testid="job-edit-save">保存修改</button>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="job-edit-cancel">取消</button>
      </div>
    </form>`;
}

function renderDetailEmpty(ctx) {
  return `
    <section class="card jobs-detail-card" aria-label="岗位详情">
      <div class="empty jobs-detail-empty">
        <div class="empty-icon" aria-hidden="true">${icon(ctx, 'jobs')}</div>
        <p>请选择或新增一个岗位</p>
        <p class="muted">选中左侧岗位后，可查看 JD 解析、进行 AI 匹配分析、生成定制简历与打招呼话术。</p>
      </div>
    </section>`;
}

export default {
  id: 'jobs',
  title: '岗位中心',
  icon: 'jobs',

  async mount(container, ctx) {
    if (activeCleanup) {
      try { activeCleanup(); } catch { /* ignore */ }
      activeCleanup = null;
    }

    let alive = true;
    let selectedId = '';
    try {
      selectedId = ctx.params && typeof ctx.params.get === 'function' ? ctx.params.get('id') || '' : '';
    } catch {
      selectedId = '';
    }
    let addDraft = { title: '', company: '', location: '', salary: '', url: '' };
    let parsedExtras = null;
    let draftJdText = '';
    let parseError = '';
    let saveError = '';
    let busy = '';
    let editOpen = false;
    let editingDraft = null;

    function getState() {
      try {
        return (ctx.getState && ctx.getState()) || {};
      } catch {
        return {};
      }
    }

    function jobsNow() {
      const s = getState();
      return asArray(s.jobs);
    }

    function selectedJobNow() {
      const jobs = jobsNow();
      if (selectedId) {
        const found = jobs.find((job) => job && job.id === selectedId);
        if (found) return found;
      }
      return jobs.length ? jobs[0] : null;
    }

    function readAddBasicsFromDom() {
      const basics = { title: '', company: '', location: '', salary: '', url: '' };
      for (const key of Object.keys(basics)) {
        const node = container.querySelector(`[data-add-field="${key}"]`);
        basics[key] = node ? String(node.value || '').trim() : String(addDraft[key] || '').trim();
      }
      addDraft = basics;
      return addDraft;
    }

    function readExtrasFromDom() {
      if (!parsedExtras) return null;
      const q = (name) => container.querySelector(`[data-extra-field="${name}"]`);
      const fieldValue = (name) => {
        const node = q(name);
        return node ? String(node.value || '') : '';
      };
      parsedExtras = {
        keywords: splitListInput(fieldValue('keywords')),
        skills: splitListInput(fieldValue('skills')),
        responsibilities: splitLinesInput(fieldValue('responsibilities')),
        requirements: splitLinesInput(fieldValue('requirements'))
      };
      return parsedExtras;
    }

    function syncDraftFromDom() {
      readAddBasicsFromDom();
      if (parsedExtras) readExtrasFromDom();
    }

    function render() {
      if (!alive) return;
      const state = getState();
      const jobs = asArray(state.jobs);
      const apps = asArray(state.applications);
      const resumes = asArray(state.resumes);
      const appByJob = new Map();
      for (const app of apps) {
        if (app && app.jobId && !appByJob.has(app.jobId)) appByJob.set(app.jobId, app);
      }
      if (selectedId && !jobs.some((job) => job && job.id === selectedId)) {
        selectedId = '';
      }
      if (!selectedId && jobs.length) selectedId = jobs[0].id;
      const job = jobs.find((item) => item && item.id === selectedId) || null;
      const app = job ? appByJob.get(job.id) || null : null;
      const parseBusy = busy === 'parse';
      const saveBusy = busy === 'save';

      // 为详情区块提供当前 busy 状态（通过局部变量拼接，避免把状态散落到各渲染函数）
      const detailHtml = (() => {
        if (!job) return renderDetailEmpty(ctx);
        const analysis = job.analysis && typeof job.analysis === 'object' ? job.analysis : null;
        const greeting = job.greeting && typeof job.greeting === 'object' ? job.greeting : null;
        const parsed = job.parsed && typeof job.parsed === 'object' ? job.parsed : {};
        const priority = PRIORITY_LABELS[job.priority] ? job.priority : 'medium';
        const url = safeHttpUrl(job.url);
        const tailored = job.tailoredResumeId ? resumes.find((resume) => resume && resume.id === job.tailoredResumeId) || null : null;
        const keywords = asArray(parsed.keywords);
        const skills = asArray(parsed.skills);
        const responsibilities = asArray(parsed.responsibilities);
        const requirements = asArray(parsed.requirements);
        const greetingText = greeting && typeof greeting.text === 'string' ? greeting.text.trim() : '';
        const greetingTips = asArray(greeting && greeting.tips);
        const disabled = busy ? 'disabled' : '';
        const label = (key, idle, loading) => (busy === key ? loading : idle);
        return `
    <section class="card jobs-detail-card" aria-label="岗位详情">
      <div class="jobs-detail-head">
        <div class="jobs-detail-title-wrap">
          <h2 class="jobs-detail-title">${esc(job.title || '未命名岗位')}</h2>
          <p class="jobs-detail-company">${esc(job.company || '目标公司')}</p>
        </div>
        <div class="jobs-detail-badges">
          <span class="badge ${PRIORITY_BADGE[priority] || 'badge-muted'}">${esc(PRIORITY_LABELS[priority] || '中优先级')}</span>
          ${app ? `<span class="badge ${STAGE_BADGE[app.stage] || 'badge-muted'}">${esc(STAGE_LABELS[app.stage] || app.stage)}</span>` : ''}
        </div>
      </div>

      <div class="jobs-meta">
        <span class="jobs-meta-item"><span class="muted">地点</span><strong>${esc(job.location || '待补充')}</strong></span>
        <span class="jobs-meta-item"><span class="muted">薪资</span><strong>${esc(job.salary || '待补充')}</strong></span>
        <span class="jobs-meta-item"><span class="muted">来源</span><strong>${esc(SOURCE_LABELS[job.source] || job.source || '手动添加')}</strong></span>
        <span class="jobs-meta-item"><span class="muted">创建</span><strong>${esc(fmtDate(job.createdAt))}</strong></span>
        ${url ? `<span class="jobs-meta-item"><span class="muted">链接</span><a class="jobs-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">查看原岗位</a></span>` : ''}
      </div>

      <div class="jobs-toolbar">
        <div class="jobs-toolbar-main">
          <button type="button" class="btn btn-primary btn-sm" data-testid="job-analyze" ${disabled}>${icon(ctx, 'target')}<span>${label('analyze', 'AI 匹配分析', '分析中…')}</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="job-tailor" ${disabled}>${icon(ctx, 'sparkles')}<span>${label('tailor', '生成定制简历', '生成中…')}</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="job-greeting" ${disabled}>${icon(ctx, 'send')}<span>${label('greeting', '生成打招呼话术', '生成中…')}</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="job-edit" ${disabled}>${icon(ctx, 'edit')}<span>编辑信息</span></button>
          <button type="button" class="btn btn-danger btn-sm" data-testid="job-delete" ${disabled}>${icon(ctx, 'trash')}<span>删除</span></button>
        </div>
        <label class="jobs-priority-edit" for="job-priority-select">
          <span class="label">优先级</span>
          <select id="job-priority-select" class="select jobs-priority-select" data-testid="job-priority" data-id="${esc(job.id)}" aria-label="修改岗位优先级" ${disabled}>
            ${['high', 'medium', 'low'].map((p) => `<option value="${p}" ${priority === p ? 'selected' : ''}>${esc(PRIORITY_LABELS[p])}</option>`).join('')}
          </select>
        </label>
      </div>
      ${busy === 'analyze' ? '<p class="jobs-busy-note" role="status">正在结合简历分析岗位匹配度…</p>' : ''}

      ${editOpen ? renderEditForm(job, editingDraft) : ''}

      <div class="jobs-section" data-testid="job-analysis">
        <div class="section-title-row">
          <h3 class="section-title">匹配分析</h3>
          ${analysis ? `<span class="muted jobs-updated">更新于 ${esc(fmtDateTime(analysis.updatedAt))}</span>` : ''}
        </div>
        ${analysis ? renderAnalysis(analysis) : `<p class="muted jobs-placeholder">尚未分析。点击「AI 匹配分析」，结合经历库或简历给出匹配分、优势、差距与行动建议。</p>`}
      </div>

      ${tailored || job.tailoredResumeId ? `
      <div class="jobs-section jobs-tailored" data-testid="job-tailored-info">
        <div class="section-title-row"><h3 class="section-title">定制简历</h3></div>
        <p class="jobs-tailored-row">
          <span>已生成定制简历${tailored && tailored.name ? `：<strong>${esc(tailored.name)}</strong>` : ''}</span>
          <a class="btn btn-sm btn-ghost" href="#/resume?id=${encodeURIComponent(job.tailoredResumeId)}" data-testid="job-tailor-link">${icon(ctx, 'resume')}<span>到简历页查看</span></a>
        </p>
      </div>` : ''}

      <div class="jobs-section" data-testid="job-greeting-section">
        <div class="section-title-row">
          <h3 class="section-title">打招呼话术</h3>
          ${greetingText ? `<button type="button" class="btn btn-sm btn-ghost" data-testid="job-greeting-copy" ${disabled}>${icon(ctx, 'copy')}<span>复制话术</span></button>` : ''}
        </div>
        ${greetingText ? `
          <blockquote class="jobs-greeting-text" data-testid="job-greeting-text">${esc(greetingText)}</blockquote>
          ${greetingTips.length ? `<div class="jobs-greeting-tips"><h4 class="jobs-subtitle">发送建议</h4><ul>${greetingTips.map((tip) => `<li>${esc(tip)}</li>`).join('')}</ul></div>` : ''}
          ${greeting && greeting.updatedAt ? `<p class="muted jobs-updated">生成于 ${esc(fmtDateTime(greeting.updatedAt))}</p>` : ''}
        ` : `<p class="muted jobs-placeholder">尚未生成打招呼话术。点击「生成打招呼话术」，结合岗位与简历生成开场白和发送建议。</p>`}
      </div>

      <div class="jobs-section jobs-parsed-view">
        <div class="section-title-row"><h3 class="section-title">JD 解析</h3></div>
        ${keywords.length || skills.length ? `
          <div class="jobs-chip-groups">
            ${keywords.length ? `<div class="jobs-chip-group"><span class="jobs-chip-label muted">关键词</span>${keywords.map((item) => `<span class="jobs-chip">${esc(item)}</span>`).join('')}</div>` : ''}
            ${skills.length ? `<div class="jobs-chip-group"><span class="jobs-chip-label muted">技能</span>${skills.map((item) => `<span class="jobs-chip jobs-chip-skill">${esc(item)}</span>`).join('')}</div>` : ''}
          </div>` : `<p class="muted jobs-placeholder">暂无解析出的关键词，可编辑岗位信息后重新保存 JD。</p>`}
        <div class="jobs-jd-columns">
          <div>
            <h4 class="jobs-subtitle">岗位职责</h4>
            ${responsibilities.length ? `<ul class="jobs-jd-list">${responsibilities.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>` : '<p class="muted">暂无岗位职责。</p>'}
          </div>
          <div>
            <h4 class="jobs-subtitle">任职要求</h4>
            ${requirements.length ? `<ul class="jobs-jd-list">${requirements.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>` : '<p class="muted">暂无任职要求。</p>'}
          </div>
        </div>
        ${job.jdText ? `<details class="jobs-jd-details"><summary>查看 JD 原文</summary><pre class="jobs-jd-text">${esc(job.jdText)}</pre></details>` : ''}
      </div>
    </section>`;
      })();

      container.innerHTML = `
        <div class="view-page jobs-view" data-testid="jobs-view">
          <header class="page-header jobs-header">
            <div>
              <h1 class="page-title">岗位中心</h1>
              <p class="page-sub">粘贴岗位 JD，让 AI 解析关键词与要求，并逐岗进行匹配分析、定制简历与打招呼话术准备。</p>
            </div>
            <div class="jobs-header-stats">
              <span class="badge badge-muted">共 ${jobs.length} 个岗位</span>
              <span class="badge badge-muted">已分析 ${jobs.filter((item) => item && item.analysis).length} 个</span>
            </div>
          </header>

          <div class="jobs-layout">
            <div class="jobs-left">
              <section class="card jobs-add-card" aria-label="新增岗位">
                <div class="section-title-row">
                  <h2 class="section-title">新增岗位</h2>
                  <span class="muted jobs-hint">粘贴 JD 可自动解析标题、公司与关键词</span>
                </div>
                <form class="jobs-add-form" onsubmit="return false">
                  <div class="field">
                    <label class="label" for="job-add-text">岗位描述（JD）</label>
                    <textarea id="job-add-text" class="textarea jobs-jd-input" data-testid="job-add-text" rows="6" placeholder="把招聘网站上的岗位描述粘贴到这里…" aria-label="岗位描述 JD">${esc(draftJdText)}</textarea>
                  </div>
                  ${renderAddBasics(addDraft)}
                  <div class="row jobs-add-actions">
                    <button type="button" class="btn btn-ghost" data-testid="job-add-parse" ${parseBusy ? 'disabled' : ''}>${icon(ctx, 'sparkles')}<span>${parseBusy ? '解析中…' : 'AI 解析 JD'}</span></button>
                    <button type="button" class="btn btn-primary" data-testid="job-add-save" ${saveBusy ? 'disabled' : ''}>${icon(ctx, 'plus')}<span>${saveBusy ? '保存中…' : '保存岗位'}</span></button>
                  </div>
                  ${parseBusy ? '<p class="jobs-busy-note" role="status">正在解析 JD，请稍候…</p>' : ''}
                  ${parseError ? `<p class="jobs-error" role="alert" data-testid="job-add-parse-error">${esc(parseError)}</p>` : ''}
                  ${saveError ? `<p class="jobs-error" role="alert" data-testid="job-add-error">${esc(saveError)}</p>` : ''}
                  ${parsedExtras ? renderExtrasEditor(parsedExtras) : ''}
                </form>
              </section>

              <section class="card jobs-list-card" aria-label="岗位列表">
                <div class="section-title-row">
                  <h2 class="section-title">岗位列表</h2>
                  <span class="muted jobs-hint">点击切换查看详情</span>
                </div>
                <div class="job-list" data-testid="job-list" role="list">
                  ${renderJobList(jobs, appByJob, selectedId, ctx)}
                </div>
              </section>
            </div>
            <div class="jobs-right">${detailHtml}</div>
          </div>
        </div>`;
    }

    async function refreshAndRender() {
      try {
        if (ctx.refresh) await ctx.refresh();
      } catch {
        /* keep current state */
      }
      if (alive) render();
    }

    async function handleParse() {
      if (busy) return;
      const textEl = container.querySelector('[data-testid="job-add-text"]');
      const text = textEl ? String(textEl.value || '') : draftJdText;
      draftJdText = text;
      readAddBasicsFromDom();
      parseError = '';
      saveError = '';
      if (!text.trim()) {
        parseError = '请先粘贴岗位 JD 文本，再点击解析。';
        if (ctx.toast) ctx.toast(parseError, 'error');
        render();
        return;
      }
      busy = 'parse';
      render();
      try {
        const res = await ctx.api('POST', '/jobs/parse', { text });
        if (!alive) return;
        const fields = res && res.fields && typeof res.fields === 'object' ? res.fields : {};
        addDraft = {
          title: String(fields.title || addDraft.title || ''),
          company: String(fields.company || addDraft.company || ''),
          location: String(fields.location || addDraft.location || ''),
          salary: String(fields.salary || addDraft.salary || ''),
          url: addDraft.url || ''
        };
        parsedExtras = {
          keywords: asArray(fields.keywords).map((s) => String(s)),
          skills: asArray(fields.skills).map((s) => String(s)),
          responsibilities: asArray(fields.responsibilities).map((s) => String(s)),
          requirements: asArray(fields.requirements).map((s) => String(s))
        };
        if (ctx.toast) ctx.toast('JD 解析完成，请确认或修改后保存', 'success');
      } catch (err) {
        if (!alive) return;
        parseError = (err && err.message) || 'JD 解析失败，请稍后重试';
        if (ctx.toast) ctx.toast(parseError, 'error');
      } finally {
        busy = '';
        if (alive) render();
      }
    }

    async function handleSave() {
      if (busy) return;
      const textEl = container.querySelector('[data-testid="job-add-text"]');
      const jdText = (textEl ? String(textEl.value || '') : draftJdText).trim();
      draftJdText = textEl ? String(textEl.value || '') : draftJdText;
      const basics = readAddBasicsFromDom();
      const extras = readExtrasFromDom();
      saveError = '';
      parseError = '';
      if (!jdText) {
        saveError = '请先粘贴岗位 JD 文本后再保存。';
        if (ctx.toast) ctx.toast(saveError, 'error');
        render();
        return;
      }
      const payload = { jdText, source: 'paste' };
      for (const key of ['title', 'company', 'location', 'salary', 'url']) {
        if (basics[key]) payload[key] = basics[key];
      }
      if (extras) {
        payload.parsed = {
          keywords: extras.keywords,
          skills: extras.skills,
          responsibilities: extras.responsibilities,
          requirements: extras.requirements
        };
      }
      busy = 'save';
      render();
      try {
        const res = await ctx.api('POST', '/jobs', payload);
        const job = res && res.job ? res.job : null;
        if (!alive) return;
        if (job && job.id) selectedId = job.id;
        parsedExtras = null;
        addDraft = { title: '', company: '', location: '', salary: '', url: '' };
        draftJdText = '';
        parseError = '';
        saveError = '';
        editOpen = false;
        editingDraft = null;
        if (ctx.toast) ctx.toast('岗位已保存', 'success');
        busy = '';
        await refreshAndRender();
      } catch (err) {
        if (!alive) return;
        saveError = (err && err.message) || '保存岗位失败，请稍后重试';
        if (ctx.toast) ctx.toast(saveError, 'error');
      } finally {
        busy = '';
        if (alive) render();
      }
    }

    async function handleAnalyze() {
      const job = selectedJobNow();
      if (!job || busy) return;
      syncDraftFromDom();
      busy = 'analyze';
      render();
      try {
        await ctx.api('POST', `/jobs/${encodeURIComponent(job.id)}/analyze`, {});
        if (!alive) return;
        if (ctx.toast) ctx.toast('匹配分析完成', 'success');
        busy = '';
        await refreshAndRender();
      } catch (err) {
        if (alive && ctx.toast) ctx.toast((err && err.message) || '匹配分析失败，请稍后重试', 'error');
      } finally {
        busy = '';
        if (alive) render();
      }
    }

    async function handleTailor() {
      const job = selectedJobNow();
      if (!job || busy) return;
      syncDraftFromDom();
      busy = 'tailor';
      render();
      try {
        const res = await ctx.api('POST', `/jobs/${encodeURIComponent(job.id)}/tailor`, {});
        if (!alive) return;
        const resume = res && res.resume ? res.resume : null;
        if (ctx.toast) {
          ctx.toast(
            resume && resume.name
              ? `已生成定制简历「${resume.name}」，可点击「到简历页查看」继续编辑`
              : '已生成定制简历，可到简历页查看',
            'success'
          );
        }
        busy = '';
        await refreshAndRender();
      } catch (err) {
        if (alive && ctx.toast) ctx.toast((err && err.message) || '生成定制简历失败，请稍后重试', 'error');
      } finally {
        busy = '';
        if (alive) render();
      }
    }

    async function handleGreeting() {
      const job = selectedJobNow();
      if (!job || busy) return;
      syncDraftFromDom();
      busy = 'greeting';
      render();
      try {
        await ctx.api('POST', `/jobs/${encodeURIComponent(job.id)}/greeting`, {});
        if (!alive) return;
        if (ctx.toast) ctx.toast('已生成打招呼话术', 'success');
        busy = '';
        await refreshAndRender();
      } catch (err) {
        if (alive && ctx.toast) ctx.toast((err && err.message) || '生成打招呼话术失败，请稍后重试', 'error');
      } finally {
        busy = '';
        if (alive) render();
      }
    }

    async function handleCopyGreeting() {
      const job = selectedJobNow();
      const text = job && job.greeting && typeof job.greeting.text === 'string' ? job.greeting.text : '';
      if (!text) {
        if (ctx.toast) ctx.toast('还没有可复制的话术', 'warn');
        return;
      }
      const ok = await copyText(text);
      if (!alive) return;
      if (ok) {
        if (ctx.toast) ctx.toast('话术已复制到剪贴板', 'success');
      } else if (ctx.toast) {
        ctx.toast('自动复制失败，请手动选择话术文本复制', 'error');
      }
    }

    async function handleDelete() {
      const job = selectedJobNow();
      if (!job || busy) return;
      const title = `${job.company || '目标公司'} · ${job.title || '未命名岗位'}`;
      let ok = false;
      try {
        if (typeof ctx.confirm === 'function') {
          ok = await ctx.confirm({
            title: '删除岗位',
            message: `确定删除岗位「${title}」吗？该操作不可撤销。`,
            confirmText: '删除',
            danger: true
          });
        } else if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
          ok = window.confirm(`确定删除岗位「${title}」吗？`);
        }
      } catch {
        ok = false;
      }
      if (!alive || !ok) return;
      syncDraftFromDom();
      busy = 'delete';
      render();
      try {
        await ctx.api('DELETE', `/jobs/${encodeURIComponent(job.id)}`);
        if (!alive) return;
        selectedId = '';
        editOpen = false;
        editingDraft = null;
        if (ctx.toast) ctx.toast('岗位已删除', 'success');
        busy = '';
        await refreshAndRender();
      } catch (err) {
        if (alive && ctx.toast) ctx.toast((err && err.message) || '删除岗位失败，请稍后重试', 'error');
      } finally {
        busy = '';
        if (alive) render();
      }
    }

    async function handlePriorityChange(select) {
      const job = selectedJobNow();
      if (!job || busy) return;
      const value = select && select.value;
      if (!['high', 'medium', 'low'].includes(value) || value === job.priority) return;
      syncDraftFromDom();
      busy = 'priority';
      try {
        await ctx.api('PUT', `/jobs/${encodeURIComponent(job.id)}`, { priority: value });
        if (!alive) return;
        if (ctx.toast) ctx.toast('优先级已更新', 'success');
        busy = '';
        await refreshAndRender();
      } catch (err) {
        if (alive && ctx.toast) ctx.toast((err && err.message) || '更新优先级失败', 'error');
      } finally {
        busy = '';
        if (alive) render();
      }
    }

    async function handleEditSave() {
      const job = selectedJobNow();
      if (!job || busy) return;
      const q = (name) => container.querySelector(`[data-edit-field="${name}"]`);
      const fieldValue = (name) => (q(name) ? String(q(name).value || '').trim() : '');
      const next = {
        title: fieldValue('title'),
        company: fieldValue('company'),
        location: fieldValue('location'),
        salary: fieldValue('salary'),
        url: fieldValue('url')
      };
      editingDraft = next;
      if (!next.title || !next.company) {
        if (ctx.toast) ctx.toast('岗位名称与公司名称不能为空', 'error');
        return;
      }
      syncDraftFromDom();
      busy = 'edit';
      render();
      try {
        await ctx.api('PUT', `/jobs/${encodeURIComponent(job.id)}`, next);
        if (!alive) return;
        editOpen = false;
        editingDraft = null;
        if (ctx.toast) ctx.toast('岗位信息已更新', 'success');
        busy = '';
        await refreshAndRender();
      } catch (err) {
        if (alive && ctx.toast) ctx.toast((err && err.message) || '更新岗位信息失败', 'error');
      } finally {
        busy = '';
        if (alive) render();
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
      switch (testid) {
        case 'job-item': {
          const id = target.getAttribute('data-id') || '';
          if (!id) return;
          syncDraftFromDom();
          selectedId = id;
          editOpen = false;
          editingDraft = null;
          render();
          break;
        }
        case 'job-add-parse':
          event.preventDefault();
          handleParse();
          break;
        case 'job-add-save':
          event.preventDefault();
          handleSave();
          break;
        case 'job-analyze':
          event.preventDefault();
          handleAnalyze();
          break;
        case 'job-tailor':
          event.preventDefault();
          handleTailor();
          break;
        case 'job-greeting':
          event.preventDefault();
          handleGreeting();
          break;
        case 'job-greeting-copy':
          event.preventDefault();
          handleCopyGreeting();
          break;
        case 'job-delete':
          event.preventDefault();
          handleDelete();
          break;
        case 'job-edit': {
          const job = selectedJobNow();
          if (!job || busy) return;
          syncDraftFromDom();
          editOpen = !editOpen;
          editingDraft = editOpen
            ? { title: job.title || '', company: job.company || '', location: job.location || '', salary: job.salary || '', url: job.url || '' }
            : null;
          render();
          break;
        }
        case 'job-edit-save':
          event.preventDefault();
          handleEditSave();
          break;
        case 'job-edit-cancel':
          event.preventDefault();
          editOpen = false;
          editingDraft = null;
          render();
          break;
        default:
          break;
      }
    }

    function onChange(event) {
      if (!alive) return;
      const target = findActionTarget(event);
      if (!target) return;
      const testid = target.getAttribute('data-testid');
      if (testid === 'job-priority') {
        handlePriorityChange(target);
      }
    }

    function onInput(event) {
      if (!alive) return;
      const target = event.target;
      if (!target || !target.getAttribute) return;
      const testid = target.getAttribute('data-testid');
      if (testid === 'job-add-text') {
        draftJdText = String(target.value || '');
      } else if (target.getAttribute('data-add-field')) {
        addDraft = addDraft || {};
        addDraft[target.getAttribute('data-add-field')] = String(target.value || '');
      } else if (editOpen && target.getAttribute('data-edit-field')) {
        editingDraft = editingDraft || {};
        editingDraft[target.getAttribute('data-edit-field')] = String(target.value || '');
      }
    }

    container.addEventListener('click', onClick);
    container.addEventListener('change', onChange);
    container.addEventListener('input', onInput);

    activeCleanup = () => {
      alive = false;
      container.removeEventListener('click', onClick);
      container.removeEventListener('change', onChange);
      container.removeEventListener('input', onInput);
    };

    render();
    try {
      if (ctx.refresh) await ctx.refresh();
      if (alive) render();
    } catch {
      /* keep initial state render */
    }
  },

  unmount() {
    if (activeCleanup) {
      try { activeCleanup(); } catch { /* ignore */ }
      activeCleanup = null;
    }
  }
};
