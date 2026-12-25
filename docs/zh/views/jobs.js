// JobFlow — 岗位中心视图（原生 ES Module，零构建）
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
const JOB_STATUS_LABELS = { new: '新岗位', greeted: '已发送打招呼语' };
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

function resumeIndex(resumes) {
  return new Map(asArray(resumes).filter(Boolean).map((resume) => [resume.id, resume]));
}

function linkedResume(job, resumeById) {
  if (typeof job?.id !== 'string' || !job.id.trim() ||
      typeof job.tailoredResumeId !== 'string' || !job.tailoredResumeId.trim()) return null;
  const resume = resumeById.get(job.tailoredResumeId);
  return resume?.jobId === job.id ? resume : null;
}

export function defaultResumeIdForJob(job, resumes) {
  if (job?.useTailoredResume !== true) return '';
  return linkedResume(job, resumeIndex(resumes))?.id || '';
}

function jobStatusLabel(job, app) {
  if (app && app.stage) return STAGE_LABELS[app.stage] || app.stage;
  if (job && job.status === 'greeted') return JOB_STATUS_LABELS.greeted;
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

function asStringList(value, mode) {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item === null || item === undefined ? '' : item).trim())
      .filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return mode === 'lines' ? splitLinesInput(value) : splitListInput(value);
  }
  return [];
}

function jobsSignature(state) {
  // 简历可能单独改名或删除。只比较关联版本的可见字段，避免序列化简历正文。
  const resumeById = resumeIndex(state.resumes);
  return JSON.stringify(asArray(state.jobs).map((job) => {
    const resume = linkedResume(job, resumeById);
    return [job, resume && [resume.name, resume.createdAt]];
  }));
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    let reader;
    try {
      reader = new FileReader();
    } catch {
      reject(new Error('当前浏览器不支持读取本地文件，请更换浏览器后重试'));
      return;
    }
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取截图文件失败，请重新选择图片'));
    reader.onabort = () => reject(new Error('读取截图已取消，请重新选择图片'));
    try {
      reader.readAsDataURL(file);
    } catch {
      reject(new Error('读取截图文件失败，请重新选择图片'));
    }
  });
}

function isSupportedScreenshotFile(file) {
  const type = String((file && file.type) || '').toLowerCase();
  if (['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(type)) return true;
  const name = String((file && file.name) || '').toLowerCase();
  return /\.(png|jpe?g|webp|gif)$/.test(name);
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

function renderAddBasics(draft, locked) {
  const value = (key) => esc((draft && draft[key]) || '');
  const disabled = locked ? 'disabled' : '';
  return `
    <div class="jobs-form-grid">
      <div class="field">
        <label class="label" for="job-add-title">岗位名称</label>
        <input id="job-add-title" class="input" type="text" data-testid="job-add-title" data-add-field="title" value="${value('title')}" placeholder="如：前端开发工程师" ${disabled} />
      </div>
      <div class="field">
        <label class="label" for="job-add-company">公司名称</label>
        <input id="job-add-company" class="input" type="text" data-testid="job-add-company" data-add-field="company" value="${value('company')}" placeholder="如：示例科技有限公司" ${disabled} />
      </div>
      <div class="field">
        <label class="label" for="job-add-location">工作地点</label>
        <input id="job-add-location" class="input" type="text" data-testid="job-add-location" data-add-field="location" value="${value('location')}" placeholder="如：杭州（可选）" ${disabled} />
      </div>
      <div class="field">
        <label class="label" for="job-add-salary">薪资范围</label>
        <input id="job-add-salary" class="input" type="text" data-testid="job-add-salary" data-add-field="salary" value="${value('salary')}" placeholder="如：20k-35k（可选）" ${disabled} />
      </div>
      <div class="field jobs-field-wide">
        <label class="label" for="job-add-url">岗位链接</label>
        <input id="job-add-url" class="input" type="url" data-testid="job-add-url" data-add-field="url" value="${value('url')}" placeholder="https://example.com/job/123（可选）" ${disabled} />
      </div>
    </div>`;
}

function renderExtrasEditor(extras, locked) {
  const disabled = locked ? 'disabled' : '';
  return `
    <div class="jobs-parsed" data-testid="job-add-parsed">
      <p class="jobs-parsed-tip">AI 已解析出以下内容，可按需修改后保存：</p>
      <div class="field">
        <label class="label" for="job-field-keywords">关键词（用顿号或逗号分隔）</label>
        <input id="job-field-keywords" class="input" type="text" data-testid="job-field-keywords" data-extra-field="keywords" value="${esc(asArray(extras.keywords).join('、'))}" placeholder="如：React、TypeScript、前端开发" ${disabled} />
      </div>
      <div class="field">
        <label class="label" for="job-field-skills">核心技能（用顿号或逗号分隔）</label>
        <input id="job-field-skills" class="input" type="text" data-testid="job-field-skills" data-extra-field="skills" value="${esc(asArray(extras.skills).join('、'))}" placeholder="如：React、JavaScript" ${disabled} />
      </div>
      <div class="field">
        <label class="label" for="job-field-responsibilities">岗位职责（每行一条）</label>
        <textarea id="job-field-responsibilities" class="textarea" rows="3" data-testid="job-field-responsibilities" data-extra-field="responsibilities" ${disabled}>${esc(asArray(extras.responsibilities).join('\n'))}</textarea>
      </div>
      <div class="field">
        <label class="label" for="job-field-requirements">任职要求（每行一条）</label>
        <textarea id="job-field-requirements" class="textarea" rows="3" data-testid="job-field-requirements" data-extra-field="requirements" ${disabled}>${esc(asArray(extras.requirements).join('\n'))}</textarea>
      </div>
    </div>`;
}

function renderHeaderStats(jobs) {
  const list = asArray(jobs);
  return `
    <span class="badge badge-muted">共 ${list.length} 个岗位</span>
    <span class="badge badge-muted">已分析 ${list.filter((item) => item && item.analysis).length} 个</span>`;
}

function screenshotSupport(ctx) {
  const state = ctx && typeof ctx.getState === 'function' ? (ctx.getState() || {}) : {};
  const isDemo = !!(ctx && ctx.isDemo);
  const ai = state.ai && typeof state.ai === 'object' ? state.ai : {};
  const mode = isDemo ? 'demo' : (ai.mode || (state.settings && state.settings.mode) || 'mock');
  const caps = ai.caps && typeof ai.caps === 'object' ? ai.caps : null;
  const available = !isDemo && mode === 'live' && Boolean(caps && caps.vision === true);
  const reason = isDemo
    ? '演示模式暂不支持截图识别'
    : mode !== 'live'
      ? '模拟模式暂不支持截图识别'
      : '当前未配置可用的图片理解模型';
  return { available, reason, mode };
}

const EXTENSION_LIVE_SEEN_KEY = 'jobflow_extension_live_seen';

function readExtensionLiveSeen() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(EXTENSION_LIVE_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markExtensionLiveSeen() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(EXTENSION_LIVE_SEEN_KEY, '1');
  } catch {
    /* ignore */
  }
}

function renderPluginPanelContent(state, ctx, { live = false } = {}) {
  const jobs = asArray(state && state.jobs);
  const extensionJobs = jobs.filter((job) => job && job.source === 'extension');
  const recent = extensionJobs
    .slice()
    .sort((a, b) => {
      const ta = new Date(a && a.createdAt ? a.createdAt : 0).getTime() || 0;
      const tb = new Date(b && b.createdAt ? b.createdAt : 0).getTime() || 0;
      return tb - ta;
    })
    .slice(0, 3);
  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
  const isDemo = !!(ctx && ctx.isDemo);
  const hasHistory = extensionJobs.length > 0;
  const summaryMain = live
    ? `<span class="muted">已导入 <strong class="jobs-plugin-count" data-testid="plugin-job-count">${extensionJobs.length}</strong> 个岗位</span>`
    : hasHistory
      ? `<span class="muted">历史导入 <strong class="jobs-plugin-count" data-testid="plugin-job-count">${extensionJobs.length}</strong> 个岗位</span>`
      : `<span class="muted">已导入 <strong class="jobs-plugin-count" data-testid="plugin-job-count">0</strong> 个岗位</span>`;
  const toggleLabel = live ? '管理 / 安装说明' : (hasHistory ? '查看安装 / 管理' : '查看安装步骤');
  const stateNote = live
    ? '<p class="muted jobs-plugin-sync-note">打开岗位页时会自动显示扩展新导入的岗位。</p>'
    : hasHistory
      ? '<p class="muted jobs-plugin-history-note" data-testid="plugin-history-note">以上为历史导入记录，不代表当前浏览器扩展在线；连接后新导入的岗位会自动显示在这里。</p>'
      : '<p class="muted jobs-plugin-first-note" data-testid="plugin-first-note">首次使用？按上方步骤安装扩展后，导入的岗位会自动显示在这里。</p>';
  const recentHtml = recent.length
    ? `<div class="jobs-plugin-recent">
        <span class="jobs-plugin-label">最近导入</span>
        <div class="jobs-plugin-recent-list">
          ${recent.map((job) => `
            <button type="button" class="jobs-plugin-recent-item" data-testid="plugin-recent-job" data-id="${esc(job.id)}" title="查看岗位详情">
              <span class="jobs-plugin-recent-title">${esc(job.title || '未命名岗位')}</span>
              <span class="jobs-plugin-recent-company">${esc(job.company || '目标公司')}</span>
              <span class="jobs-plugin-recent-time muted">${esc(fmtDateTime(job.createdAt) || '时间未知')}</span>
            </button>`).join('')}
        </div>
      </div>`
    : '<p class="muted jobs-plugin-empty">尚未通过插件导入岗位。安装扩展后点击插件保存的岗位会自动出现在这里。</p>';
  return `
    <details class="jobs-plugin-details" data-live="${live ? 'true' : 'false'}">
      <summary class="jobs-plugin-summary">
        <span class="jobs-plugin-summary-main">
          <strong>浏览器扩展</strong>
          ${summaryMain}
        </span>
        <span class="jobs-plugin-summary-toggle">${toggleLabel}</span>
      </summary>
      <div class="jobs-plugin-body">
        <div class="jobs-plugin-steps-wrap">
          <p class="jobs-plugin-desc">在 Chrome 安装扩展后，可在招聘网站读取当前岗位并同步到本工作台（来源标记「浏览器扩展」）。</p>
          <span class="jobs-plugin-label">安装步骤</span>
          <ol class="jobs-plugin-steps">
            <li>打开浏览器地址栏输入 <code class="jobs-code">chrome://extensions</code></li>
            <li>开启开发者模式（右上角开关）</li>
            <li>点击「加载已解压的扩展程序」</li>
            <li>选择项目里的 <code class="jobs-code">apps/extension</code> 目录</li>
          </ol>
        </div>
        <div class="jobs-plugin-info">
          <div class="jobs-plugin-row">
            <span class="jobs-plugin-label">当前工作台地址</span>
            <code class="jobs-plugin-url" data-testid="plugin-workbench-url">${esc(origin)}</code>
            <span class="muted jobs-plugin-url-tip">在浏览器侧边栏顶部连接状态或「04 简历与 API」中填写此地址（默认 127.0.0.1:4173；如端口不同请改为此地址）</span>
          </div>
          ${recentHtml}
          ${isDemo ? '<p class="jobs-plugin-demo-note" data-testid="plugin-demo-note">演示模式不连接真实浏览器扩展，本地运行时可联动</p>' : ''}
          ${stateNote}
        </div>
      </div>
    </details>`;
}

function renderPluginPanelSection(state, ctx, { live = false } = {}) {
  return `<section class="card jobs-plugin-card" data-testid="plugin-panel" data-placement="${live ? 'bottom' : 'top'}" data-live="${live ? 'true' : 'false'}" aria-label="浏览器插件联动">${renderPluginPanelContent(state, ctx, { live })}</section>`;
}

function renderScreenshotBox(ctx, status, busyKind) {
  const support = screenshotSupport(ctx);
  const kind = status && status.kind ? status.kind : 'idle';
  const text = status && status.text ? status.text : '尚未选择图片';
  const screenshotBusy = busyKind === 'screenshot';
  if (!support.available) {
    return `
      <div class="jobs-screenshot-box jobs-screenshot-box-disabled" data-testid="job-screenshot-zone">
        <div class="jobs-screenshot-row">
          <div class="jobs-screenshot-copy">
            <span class="jobs-screenshot-title">截图识别</span>
            <p class="jobs-screenshot-hint" data-testid="job-screenshot-hint">请直接粘贴 JD 文本或使用浏览器扩展采集。</p>
          </div>
          <button type="button" class="btn btn-ghost jobs-screenshot-btn" data-testid="job-screenshot-btn" disabled title="${esc(support.reason)}">${icon(ctx, 'upload')}<span class="jobs-screenshot-btn-label">截图识别</span></button>
          <input type="file" class="jobs-screenshot-input" accept=".png,.jpg,.jpeg,.webp,.gif" data-testid="job-screenshot-file" aria-label="选择岗位截图文件" disabled hidden />
        </div>
        <p class="jobs-screenshot-status jobs-screenshot-status-disabled" data-testid="job-screenshot-status" role="status">${esc(support.reason)}</p>
      </div>`;
  }
  const disabled = busyKind ? 'disabled' : '';
  const label = screenshotBusy ? '识别中…' : '上传岗位截图';
  const role = kind === 'error' ? 'alert' : 'status';
  return `
    <div class="jobs-screenshot-box" data-testid="job-screenshot-zone">
      <div class="jobs-screenshot-row">
        <div class="jobs-screenshot-copy">
          <span class="jobs-screenshot-title">截图识别</span>
          <p class="jobs-screenshot-hint" data-testid="job-screenshot-hint">支持 PNG / JPG / WebP，单张不超过 10MB。</p>
        </div>
        <button type="button" class="btn btn-primary jobs-screenshot-btn" data-testid="job-screenshot-btn" ${disabled}>${icon(ctx, 'upload')}<span class="jobs-screenshot-btn-label">${esc(label)}</span></button>
        <input type="file" class="jobs-screenshot-input" accept=".png,.jpg,.jpeg,.webp,.gif" data-testid="job-screenshot-file" aria-label="选择岗位截图文件" hidden />
      </div>
      <p class="jobs-screenshot-status jobs-screenshot-status-${esc(kind)}" data-testid="job-screenshot-status" role="${role}" aria-live="polite">${esc(text)}</p>
    </div>`;
}

function renderJobList(jobs, appByJob, resumeById, selectedId, ctx) {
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
      const tailored = linkedResume(job, resumeById);
      const greeted = job.status === 'greeted';
      const badges = [
        job.source === 'extension' ? '<span class="badge badge-extension" data-testid="job-source-badge">浏览器扩展</span>' : '',
        greeted ? `<span class="badge badge-info" data-testid="job-greeted-badge" title="仅工作台标记，未实际发送">${esc(JOB_STATUS_LABELS.greeted)}</span>` : '',
        tailored ? `<span class="badge badge-success">${job.useTailoredResume === true ? '默认定制简历' : '已定制'}</span>`
          : job.tailoredResumeId ? '<span class="badge badge-warn">关联失效</span>' : ''
      ].join('');
      return `
        <div class="job-item${active ? ' active' : ''}" data-testid="job-item" data-id="${esc(job.id)}" data-priority="${esc(job.priority || 'medium')}" role="button" tabindex="0" aria-pressed="${active ? 'true' : 'false'}">
          <span class="job-item-main">
            <span class="job-item-title">${esc(job.title || '未命名岗位')}</span>
            <span class="job-item-company">${esc(job.company || '目标公司')}</span>
            ${badges ? `<span class="job-item-source-row">${badges}</span>` : ''}
            <span class="job-item-meta">
              ${metaParts.length ? `<span class="job-item-meta-text">${esc(metaParts.join(' · '))}</span>` : '<span class="muted">地点/薪资待补充</span>'}
            </span>
          </span>
          <span class="job-item-side">
            <span class="badge ${PRIORITY_BADGE[priority] || 'badge-muted'}">${esc(PRIORITY_LABELS[priority] || '中优先级')}</span>
            <span class="job-item-score" title="岗位匹配度">${score === null ? '未分析' : `匹配 ${esc(score)} 分`}</span>
            <span class="job-item-status">${esc(status)}</span>
            ${greeted ? `<button type="button" class="btn btn-ghost btn-sm job-greeting-undo" data-testid="job-greeting-undo" data-id="${esc(job.id)}" title="撤销「已发送打招呼语」标记（话术保留，未实际发送）">撤销标记</button>` : ''}
          </span>
        </div>`;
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
    let tpl = {
      loaded: false, loading: false, loadError: '', templates: [], defaultTemplateId: 'tpl_builtin_default',
      selectedTemplateId: '', templateByJob: {}, selectedResumeId: '',
      refOpen: false, refText: '', parsed: null, parseError: '', pendingInline: null,
      saveName: '', saveDefault: false, saveAsName: '',
      preview: null, previewError: '', manualText: '', manualDirty: false,
      overrides: {}, overrideDraft: {}, tempStore: {}, currentKey: '',
      busy: '', notice: '', error: ''
    };
    let editOpen = false;
    let editingDraft = null;
    let screenshotStatus = {
      kind: 'idle',
      text: '尚未选择截图文件，点击按钮或拖拽 PNG / JPG / WebP 图片到此处'
    };
    let pollTimer = null;
    let pollInFlight = false;
    let pollListenersBound = false;
    let extensionLiveSeen = readExtensionLiveSeen();
    let lastJobsSignature = '';
    let lastSectionHtml = { header: '', plugin: '', list: '', detail: '' };
    const isDemoView = !!(ctx && ctx.isDemo);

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

    // 非话术路径（analyze/tailor/delete/priority/edit 等）保留历史 jobs[0] 回退，避免破坏既有行为。
    // 话术路径（预览/一键生成/正式生成/手改另存/旧版生成/复制/撤销）必须严格命中 selectedId，失效时报错，绝不静默回退到 jobs[0]。
    function selectedGreetingJob() {
      if (!selectedId) return null;
      const jobs = jobsNow();
      return jobs.find((job) => job && job.id === selectedId) || null;
    }

    function requireGreetingJob(actionLabel) {
      const job = selectedGreetingJob();
      if (job) return job;
      const msg = `当前选中的岗位已失效或未选择，请重新选择岗位后再${actionLabel || '操作'}`;
      tpl.error = msg;
      if (ctx.toast) ctx.toast(msg, 'warn');
      if (alive) render();
      return null;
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

    function getContentScroller() {
      try {
        if (typeof document === 'undefined') return null;
        return container.closest('.content') || document.querySelector('.content');
      } catch {
        return null;
      }
    }

    function captureDetailUiState(rightEl) {
      const snapshot = { detailsOpen: false, jdScrollTop: 0, active: null };
      if (!rightEl) return snapshot;
      const details = rightEl.querySelector('.jobs-jd-details');
      if (details) snapshot.detailsOpen = Boolean(details.open);
      const jdPre = rightEl.querySelector('.jobs-jd-text');
      if (jdPre) snapshot.jdScrollTop = jdPre.scrollTop || 0;
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (active && rightEl.contains(active)) {
        const rec = {
          editField: active.getAttribute ? active.getAttribute('data-edit-field') || '' : '',
          testid: active.getAttribute ? active.getAttribute('data-testid') || '' : '',
          tag: String(active.tagName || '').toUpperCase()
        };
        if (typeof active.selectionStart === 'number' && typeof active.selectionEnd === 'number') {
          rec.selectionStart = active.selectionStart;
          rec.selectionEnd = active.selectionEnd;
        }
        snapshot.active = rec;
      }
      return snapshot;
    }

    function findDetailFocusTarget(rightEl, rec) {
      if (!rightEl || !rec) return null;
      if (rec.editField) {
        const fields = Array.from(rightEl.querySelectorAll('[data-edit-field]'));
        const match = fields.find((el) => el.getAttribute('data-edit-field') === rec.editField);
        if (match) return match;
      }
      if (rec.testid) {
        const nodes = Array.from(rightEl.querySelectorAll('[data-testid]'));
        const match = nodes.find((el) => el.getAttribute('data-testid') === rec.testid);
        if (match) return match;
      }
      if (rec.tag === 'SUMMARY') {
        const summary = rightEl.querySelector('.jobs-jd-details summary');
        if (summary) return summary;
      }
      return null;
    }

    function restoreDetailUiState(rightEl, snapshot) {
      if (!rightEl || !snapshot) return;
      const details = rightEl.querySelector('.jobs-jd-details');
      if (details && snapshot.detailsOpen) details.open = true;
      const jdPre = rightEl.querySelector('.jobs-jd-text');
      if (jdPre && snapshot.jdScrollTop) jdPre.scrollTop = snapshot.jdScrollTop;
      const target = findDetailFocusTarget(rightEl, snapshot.active);
      if (!target) return;
      if (typeof target.focus === 'function') {
        try { target.focus({ preventScroll: true }); } catch { try { target.focus(); } catch { /* ignore */ } }
      }
      if (snapshot.active && typeof snapshot.active.selectionStart === 'number' &&
        typeof target.setSelectionRange === 'function') {
        try { target.setSelectionRange(snapshot.active.selectionStart, snapshot.active.selectionEnd); } catch { /* ignore */ }
      }
    }

    function buildAppByJob(apps) {
      const appByJob = new Map();
      for (const app of apps) {
        if (app && app.jobId && !appByJob.has(app.jobId)) appByJob.set(app.jobId, app);
      }
      return appByJob;
    }

    function resolveSelection(jobs) {
      if (selectedId && !jobs.some((job) => job && job.id === selectedId)) {
        selectedId = '';
      }
      if (!selectedId && jobs.length) selectedId = jobs[0].id;
    }

    function setScreenshotStatus(kind, text) {
      screenshotStatus = { kind, text };
      const el = container.querySelector('[data-testid="job-screenshot-status"]');
      if (!el) return;
      el.className = `jobs-screenshot-status jobs-screenshot-status-${kind}`;
      el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
      el.textContent = text || '';
    }

    function syncScreenshotBusy() {
      const locked = busy === 'screenshot';
      const card = container.querySelector('.jobs-add-card');
      if (!card) return;
      card.classList.toggle('is-screenshot-busy', locked);
      card.setAttribute('aria-busy', locked ? 'true' : 'false');
      card.querySelectorAll('input, textarea, select, button').forEach((el) => {
        el.disabled = locked;
      });
      const label = card.querySelector('.jobs-screenshot-btn-label');
      if (label) label.textContent = locked ? '识别中…' : '上传岗位截图';
    }

    /* ---------------- S08 话术模板（网页端） ---------------- */
    function tplFind(id) {
      return asArray(tpl.templates).find((t) => t && t.id === id) || null;
    }
    function tplDefaultTemplate() {
      return tplFind(tpl.defaultTemplateId) || asArray(tpl.templates)[0] || null;
    }
    function tplEffectiveTemplateKey() {
      if (tpl.pendingInline) return 'inline';
      return 'id:' + (tpl.selectedTemplateId || tpl.defaultTemplateId || 'tpl_builtin_default');
    }
    function tplCurrentKey() {
      const job = selectedGreetingJob();
      return `${job ? job.id : ''}||${tpl.selectedResumeId || 'auto'}||${tplEffectiveTemplateKey()}`;
    }
    function tplSaveSession() {
      if (!tpl.currentKey) return;
      tpl.tempStore[tpl.currentKey] = { overrides: { ...tpl.overrides }, manualText: tpl.manualText, manualDirty: tpl.manualDirty };
    }
    function tplLoadSession() {
      if (tpl.selectedTemplateId && !tplFind(tpl.selectedTemplateId)) tpl.selectedTemplateId = '';
      const key = tplCurrentKey();
      const saved = tpl.tempStore[key];
      tpl.currentKey = key;
      tpl.overrides = saved && saved.overrides ? { ...saved.overrides } : {};
      tpl.overrideDraft = { ...tpl.overrides };
      tpl.manualText = saved && typeof saved.manualText === 'string' ? saved.manualText : '';
      tpl.manualDirty = !!(saved && saved.manualDirty);
      tpl.preview = null;
      tpl.previewError = '';
    }
    function tplTemplatePayload() {
      if (tpl.pendingInline) {
        return { template: { segments: tpl.pendingInline.template.segments, sampleValues: tpl.pendingInline.template.sampleValues || [] } };
      }
      return { templateId: tpl.selectedTemplateId || tpl.defaultTemplateId || 'tpl_builtin_default' };
    }
    function tplResumePayload() {
      return tpl.selectedResumeId ? { resumeId: tpl.selectedResumeId } : {};
    }
    function tplCleanOverrides() {
      const out = {};
      for (const [k, v] of Object.entries(tpl.overrides || {})) {
        const text = typeof v === 'string' ? v.trim() : '';
        if (text) out[k] = text;
      }
      return out;
    }
    function tplLabelOfField(field) {
      const map = {
        'candidate.name': '姓名', 'candidate.phone': '手机号', 'candidate.email': '邮箱', 'candidate.wechat': '微信号',
        'candidate.location': '城市', 'candidate.jobIntent': '求职意向', 'candidate.skills': '技能', 'candidate.experience': '经历',
        'candidate.highlight.1': '经历亮点 1', 'candidate.highlight.2': '经历亮点 2', 'candidate.highlight.3': '经历亮点 3',
        'candidate.education': '教育经历', 'candidate.school': '学校', 'candidate.major': '专业', 'candidate.referrer': '内推人/推荐人',
        'job.title': '岗位', 'job.company': '公司'
      };
      if (map[field]) return map[field];
      if (String(field || '').startsWith('custom.')) return String(field).slice(7);
      return String(field || '');
    }
    function tplErrorText(err) {
      if (!err) return '操作失败';
      return err.message || '操作失败';
    }
    async function tplLoadTemplates() {
      tpl.loading = true;
      tpl.loadError = '';
      try {
        const res = await ctx.api('GET', '/greeting-templates');
        tpl.templates = asArray(res && res.templates);
        tpl.defaultTemplateId = (res && res.defaultTemplateId) || 'tpl_builtin_default';
        tpl.loaded = true;
        if (tpl.selectedTemplateId && !tplFind(tpl.selectedTemplateId)) tpl.selectedTemplateId = '';
      } catch (err) {
        tpl.loadError = tplErrorText(err);
        tpl.loaded = false;
      } finally {
        tpl.loading = false;
        if (alive) render();
      }
    }
    async function tplParseRef() {
      if (tpl.busy) return;
      const raw = String(tpl.refText || '');
      if (!raw.trim()) { tpl.parseError = '请先粘贴参考话术'; render(); return; }
      tpl.busy = 'parse';
      tpl.parseError = '';
      tpl.error = '';
      render();
      try {
        const res = await ctx.api('POST', '/greeting-templates/parse', { rawText: raw });
        if (!alive) return;
        tplSaveSession();
        tpl.parsed = res;
        tpl.pendingInline = { template: res.template, fieldsUsed: res.fieldsUsed || [], warnings: res.warnings || [] };
        tpl.selectedTemplateId = '';
        tpl.notice = '识别完成：固定段逐字保留，动态字段可预览或保存为模板；示例值不会保存或复用';
        tplLoadSession();
      } catch (err) {
        if (alive) tpl.parseError = tplErrorText(err);
      } finally {
        tpl.busy = '';
        if (alive) render();
      }
    }
    async function tplPreview() {
      if (tpl.busy) return;
      const job = requireGreetingJob('预览话术');
      if (!job) return;
      tplSaveSession();
      tpl.busy = 'preview';
      tpl.previewError = '';
      tpl.error = '';
      render();
      try {
        const body = { ...tplTemplatePayload(), ...tplResumePayload(), overrides: tplCleanOverrides() };
        const res = await ctx.api('POST', `/jobs/${encodeURIComponent(job.id)}/greeting/preview`, body);
        if (!alive) return;
        tpl.preview = res;
        if (!(tpl.manualDirty && tpl.manualText)) { tpl.manualText = res.text || ''; tpl.manualDirty = false; }
        tpl.overrideDraft = { ...tpl.overrides };
        tpl.notice = '预览完成（未写入岗位话术与投递状态）；确认生成将同时携带 previewHash 与当前全文';
      } catch (err) {
        if (alive) { tpl.preview = null; tpl.previewError = tplErrorText(err); }
      } finally {
        tpl.busy = '';
        if (alive) render();
      }
    }
    async function tplFormal(usePreview) {
      if (tpl.busy) return;
      const job = requireGreetingJob(usePreview ? '确认生成话术' : '直接生成话术');
      if (!job) return;
      if (usePreview && !tpl.preview) { if (ctx.toast) ctx.toast('请先预览话术后再确认生成', 'warn'); return; }
      tplSaveSession();
      tpl.busy = 'formal';
      tpl.error = '';
      render();
      try {
        const body = { confirm: true, ...tplTemplatePayload(), ...tplResumePayload(), overrides: tplCleanOverrides() };
        if (usePreview) {
          body.previewHash = tpl.preview.previewHash;
          body.manualText = String(tpl.manualText === null || tpl.manualText === undefined ? tpl.preview.text : tpl.manualText);
          if (tpl.preview.jobUpdatedAt) body.expectedUpdatedAt = tpl.preview.jobUpdatedAt;
        }
        const res = await ctx.api('POST', `/jobs/${encodeURIComponent(job.id)}/greeting/formal`, body);
        if (!alive) return;
        // 正式生成不冲掉本端会话内的临时调整（overrides/manualText 保留，仅清空过期预览）
        tpl.preview = null;
        tpl.previewError = '';
        tplSaveSession();
        tpl.notice = res && res.undo
          ? '已正式生成并标记「已发送打招呼语」（仅标记，不代发）；可撤销标记并恢复生成前岗位状态，话术保留'
          : '已正式生成并写入话术（岗位已处于已标记/后续状态，未降级）';
        if (ctx.toast) ctx.toast(tpl.notice, 'success');
        tpl.busy = '';
        await refreshAndRender();
      } catch (err) {
        if (!alive) return;
        tpl.error = tplErrorText(err);
        if (err && (err.code === 'PREVIEW_STALE' || err.code === 'JOB_CHANGED')) {
          tpl.preview = null;
          tpl.previewError = `${tpl.error}；请重新预览后再确认`;
        }
        if (ctx.toast) ctx.toast(tpl.error, 'error');
      } finally {
        tpl.busy = '';
        if (alive) render();
      }
    }
    async function tplSaveTemplate() {
      if (tpl.busy) return;
      const name = String(tpl.saveName || '').trim();
      if (!name) { tpl.error = '请填写模板名称'; render(); return; }
      tpl.busy = 'save';
      tpl.error = '';
      render();
      try {
        const payload = { name, isDefault: !!tpl.saveDefault };
        if (tpl.parsed && tpl.refText) payload.rawText = tpl.refText;
        else if (tpl.pendingInline) payload.segments = tpl.pendingInline.template.segments;
        else {
          const cur = tpl.selectedTemplateId ? tplFind(tpl.selectedTemplateId) : tplDefaultTemplate();
          payload.segments = (cur && cur.segments) || [];
        }
        const res = await ctx.api('POST', '/greeting-templates', payload);
        if (!alive) return;
        tpl.pendingInline = null;
        tpl.parsed = null;
        tpl.parseError = '';
        tpl.saveName = '';
        tpl.saveDefault = false;
        tpl.refOpen = false;
        const savedName = (res.template && res.template.name) || name;
        tpl.notice = `已保存模板「${savedName}」${res.template && res.template.isDefault ? '并设为默认' : '（默认模板未改变）'}`;
        if (ctx.toast) ctx.toast(tpl.notice, 'success');
        tpl.busy = '';
        await tplLoadTemplates();
        tpl.selectedTemplateId = res.template && res.template.isDefault ? '' : ((res.template && res.template.id) || '');
        if (selectedId) tpl.templateByJob[selectedId] = tpl.selectedTemplateId;
        tplLoadSession();
        if (alive) render();
      } catch (err) {
        if (alive) tpl.error = tplErrorText(err);
      } finally {
        if (tpl.busy === 'save') tpl.busy = '';
        if (alive) render();
      }
    }
    async function tplSaveAsFromText() {
      if (tpl.busy) return;
      const job = requireGreetingJob('手改另存话术模板');
      if (!job) return;
      const text = String(tpl.manualText || (tpl.preview && tpl.preview.text) || (job.greeting && job.greeting.text) || '');
      const name = String(tpl.saveAsName || '').trim();
      if (!text.trim()) { tpl.error = '暂无可另存的话术文本，请先预览或生成'; render(); return; }
      if (!name) { tpl.error = '请填写另存模板名称'; render(); return; }
      tpl.busy = 'saveas';
      tpl.error = '';
      render();
      try {
        const body = { name, text, jobId: job.id };
        if (tpl.selectedResumeId) body.resumeId = tpl.selectedResumeId;
        const res = await ctx.api('POST', '/greeting-templates/from-text', body);
        if (!alive) return;
        tpl.saveAsName = '';
        tpl.notice = `已另存为模板「${(res.template && res.template.name) || name}」（默认模板未改变）`;
        if (ctx.toast) ctx.toast(tpl.notice, 'success');
        tpl.busy = '';
        await tplLoadTemplates();
        tpl.pendingInline = null;
        tpl.parsed = null;
        tpl.selectedTemplateId = (res.template && res.template.id) || '';
        if (selectedId) tpl.templateByJob[selectedId] = tpl.selectedTemplateId;
        tplLoadSession();
        if (alive) render();
      } catch (err) {
        if (alive) tpl.error = tplErrorText(err);
      } finally {
        if (tpl.busy === 'saveas') tpl.busy = '';
        if (alive) render();
      }
    }
    async function tplSetDefault(templateId) {
      if (tpl.busy || !templateId) return;
      tpl.busy = 'default';
      tpl.error = '';
      render();
      try {
        await ctx.api('PUT', '/greeting-templates/default', { templateId });
        if (!alive) return;
        tpl.selectedTemplateId = '';
        if (selectedId) tpl.templateByJob[selectedId] = '';
        tpl.notice = '已设为默认模板（长期生效）';
        if (ctx.toast) ctx.toast(tpl.notice, 'success');
        tpl.busy = '';
        await tplLoadTemplates();
        tplLoadSession();
        if (alive) render();
      } catch (err) {
        if (alive) tpl.error = tplErrorText(err);
      } finally {
        if (tpl.busy === 'default') tpl.busy = '';
        if (alive) render();
      }
    }
    async function tplRestoreDefault() {
      if (tpl.busy) return;
      tpl.busy = 'restore';
      tpl.error = '';
      render();
      try {
        await ctx.api('POST', '/greeting-templates/restore-default', {});
        if (!alive) return;
        tpl.selectedTemplateId = '';
        if (selectedId) tpl.templateByJob[selectedId] = '';
        tpl.pendingInline = null;
        tpl.parsed = null;
        tpl.notice = '已恢复内置默认模板（自定义模板保留）';
        if (ctx.toast) ctx.toast(tpl.notice, 'success');
        tpl.busy = '';
        await tplLoadTemplates();
        tplLoadSession();
        if (alive) render();
      } catch (err) {
        if (alive) tpl.error = tplErrorText(err);
      } finally {
        if (tpl.busy === 'restore') tpl.busy = '';
        if (alive) render();
      }
    }
    async function tplDeleteSelected() {
      const id = tpl.selectedTemplateId;
      if (tpl.busy || !id) return;
      tpl.busy = 'delete';
      tpl.error = '';
      render();
      try {
        await ctx.api('DELETE', `/greeting-templates/${encodeURIComponent(id)}`);
        if (!alive) return;
        tpl.selectedTemplateId = '';
        if (selectedId) tpl.templateByJob[selectedId] = '';
        tpl.notice = '已删除自定义模板；如为默认则回退内置默认';
        if (ctx.toast) ctx.toast(tpl.notice, 'success');
        tpl.busy = '';
        await tplLoadTemplates();
        tplLoadSession();
        if (alive) render();
      } catch (err) {
        if (alive) tpl.error = tplErrorText(err);
      } finally {
        if (tpl.busy === 'delete') tpl.busy = '';
        if (alive) render();
      }
    }
    function renderGreetingTemplatePanel(job) {
      const templates = asArray(tpl.templates);
      const def = tplDefaultTemplate();
      const selected = tpl.selectedTemplateId || '';
      const state = getState();
      const resumes = asArray(state.resumes);
      const p = tpl.preview;
      const busyAttr = (key) => (tpl.busy === key ? 'disabled' : '');
      const parseResult = tpl.parsed;
      const pending = tpl.pendingInline;
      const segHtml = pending && pending.template && Array.isArray(pending.template.segments)
        ? pending.template.segments.map((seg) => {
            if (seg.kind === 'fixed') return `<span class="tpl-seg-fixed">${esc(seg.text)}</span>`;
            const sample = seg.sample ? ` · 示例:${esc(seg.sample)}` : '';
            const so = seg.sampleOnly ? '（示例不沿用）' : '';
            return `<span class="tpl-seg-dyn" title="${esc(seg.field)}">${esc(seg.placeholder || '{{字段}}')}<small>${esc(seg.field)}${sample}${so}</small></span>`;
          }).join('')
        : '';
      const missingHtml = p && Array.isArray(p.missingFields) && p.missingFields.length
        ? `<div class="tpl-missing" data-testid="greeting-template-missing"><strong>缺失字段提示（可临时填写，仅本次会话）</strong>${p.missingFields.map((f) => `<label class="tpl-missing-row"><span>${esc(tplLabelOfField(f))}</span><input type="text" class="input tpl-input" data-testid="greeting-template-override" data-field="${esc(f)}" value="${esc(tpl.overrideDraft[f] || '')}" placeholder="临时填写${esc(tplLabelOfField(f))}"></label>`).join('')}<button type="button" class="btn btn-ghost btn-sm" data-testid="greeting-template-apply-overrides" ${busyAttr('preview')}>应用并重新预览</button></div>`
        : '';
      const warningsHtml = p && Array.isArray(p.warnings) && p.warnings.length
        ? `<ul class="tpl-warnings">${p.warnings.map((w) => `<li>${esc(w.message || w.code || '')}</li>`).join('')}</ul>`
        : '';
      const previewHtml = p
        ? `<div class="tpl-preview" data-testid="greeting-template-preview-box">
            <div class="tpl-preview-meta"><span>来源：本地模板（离线，0 模型调用）</span><span>身份来源：${esc(p.identitySource || 'profile')}</span><span>模板：${esc(p.templateName || '')}</span><span>previewHash：<code>${esc(String(p.previewHash || '').slice(0, 12))}…</code></span></div>
            <pre class="tpl-preview-text" data-testid="greeting-template-preview-text">${esc(p.text || '')}</pre>
            ${missingHtml}
            ${warningsHtml}
            <label class="tpl-label" for="greeting-template-manual">确认全文（可手改；确认生成时与 previewHash 一起提交，避免正式生成改写预览或吞掉临时修改）</label>
            <textarea id="greeting-template-manual" class="textarea tpl-manual" data-testid="greeting-template-manual" rows="5" placeholder="预览后可在此手改当前全文">${esc(tpl.manualText || '')}</textarea>
            <div class="tpl-actions">
              <button type="button" class="btn btn-primary btn-sm" data-testid="greeting-template-confirm" ${busyAttr('formal')}>确认生成（使用预览指纹 + 当前全文）</button>
              <button type="button" class="btn btn-ghost btn-sm" data-testid="greeting-template-preview" ${busyAttr('preview')}>重新预览</button>
              <span class="tpl-spacer"></span>
              <input type="text" class="input tpl-name-input" data-testid="greeting-template-saveas-name" value="${esc(tpl.saveAsName || '')}" placeholder="另存模板名称">
              <button type="button" class="btn btn-secondary btn-sm" data-testid="greeting-template-saveas" ${busyAttr('saveas')}>手改另存为模板</button>
            </div>
            <p class="tpl-hint">确认生成会刷新岗位并按原规则标记「已发送打招呼语」（仅标记、不代发、可撤销并恢复生成前岗位状态；不改投递与简历快照）；若预览后岗位/简历/身份/模板/临时字段变化，将返回 409 且不写入。</p>
          </div>`
        : '';
      const refHtml = tpl.refOpen
        ? `<div class="tpl-ref" data-testid="greeting-template-ref-box">
            <label class="tpl-label" for="greeting-template-ref-input">粘贴参考话术（识别固定/动态部分；示例身份、薪资、旧公司不保存不复用）</label>
            <textarea id="greeting-template-ref-input" class="textarea tpl-ref-input" data-testid="greeting-template-ref-input" rows="6" placeholder="把参考话术粘贴到这里…">${esc(tpl.refText || '')}</textarea>
            <div class="tpl-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-testid="greeting-template-parse" ${busyAttr('parse')}>${tpl.busy === 'parse' ? '识别中…' : '识别固定与动态部分'}</button>
              <span class="tpl-hint">本地确定性识别 · 0 次模型调用 · 参考原文不落盘</span>
            </div>
            ${tpl.parseError ? `<p class="tpl-error" role="alert">${esc(tpl.parseError)}</p>` : ''}
          </div>`
        : '';
      const parsedHtml = pending
        ? `<div class="tpl-parsed" data-testid="greeting-template-parsed">
            <div class="tpl-parsed-head"><strong>识别结果（固定段 + 动态字段）</strong><span class="tpl-hint">示例值仅用于识别展示，保存时剥离且不落库</span></div>
            <div class="tpl-segments" data-testid="greeting-template-segments">${segHtml}</div>
            ${parseResult && parseResult.fieldsUsed && parseResult.fieldsUsed.length ? `<p class="tpl-hint">字段：${esc(parseResult.fieldsUsed.join('、'))}</p>` : ''}
            ${parseResult && parseResult.warnings && parseResult.warnings.length ? `<ul class="tpl-warnings">${parseResult.warnings.map((w) => `<li>${esc(w.message || w.code || '')}</li>`).join('')}</ul>` : ''}
            <div class="tpl-actions">
              <input type="text" class="input tpl-name-input" data-testid="greeting-template-save-name" value="${esc(tpl.saveName || '')}" placeholder="模板名称（如：我的问候模板）">
              <label class="tpl-check"><input type="checkbox" data-testid="greeting-template-save-default" ${tpl.saveDefault ? 'checked' : ''}> 设为默认模板</label>
              <button type="button" class="btn btn-primary btn-sm" data-testid="greeting-template-save" ${busyAttr('save')}>保存为模板</button>
              <button type="button" class="btn btn-ghost btn-sm" data-testid="greeting-template-preview" ${busyAttr('preview')}>用此模板预览</button>
            </div>
          </div>`
        : '';
      const errorHtml = tpl.error ? `<p class="tpl-error" role="alert" data-testid="greeting-template-error">${esc(tpl.error)}</p>` : '';
      const noticeHtml = tpl.notice ? `<p class="tpl-notice" role="status" data-testid="greeting-template-notice">${esc(tpl.notice)}</p>` : '';
      const loadErrorHtml = tpl.loadError ? `<p class="tpl-error" role="alert">${esc(tpl.loadError)} <button type="button" class="btn btn-ghost btn-xs" data-testid="greeting-template-reload">重试</button></p>` : '';
      const templateOptions = ['<option value="">默认模板（' + esc((def && def.name) || '默认打招呼模板') + '）</option>']
        .concat(templates.map((t) => `<option value="${esc(t.id)}" ${selected === t.id ? 'selected' : ''}>${esc(t.name)}${t.isDefault ? '（默认）' : ''}${t.builtin ? '（内置）' : ''}</option>`))
        .join('');
      const resumeOptions = ['<option value="">自动（投递快照 / 经历库）</option>']
        .concat(resumes.map((r) => `<option value="${esc(r.id)}" ${tpl.selectedResumeId === r.id ? 'selected' : ''}>${esc(r.name || '未命名简历')}</option>`))
        .join('');
      const selectedTemplate = selected ? tplFind(selected) : null;
      const canSetDefault = !!(selectedTemplate && !selectedTemplate.isDefault);
      const canDelete = !!(selectedTemplate && !selectedTemplate.builtin);
      return `<div class="jobs-tpl-panel" data-testid="greeting-template-panel">
        <div class="section-title-row">
          <h4 class="jobs-subtitle" style="margin:0">话术模板（S08） <span class="badge badge-info">本地离线 · 0 模型调用</span></h4>
          <div class="row jobs-greeting-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-testid="greeting-template-ref-toggle">${tpl.refOpen ? '收起粘贴参考' : '粘贴参考识别'}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-testid="greeting-template-reload">${tpl.loading ? '刷新中…' : '刷新模板'}</button>
          </div>
        </div>
        ${loadErrorHtml}
        <div class="tpl-controls">
          <label class="tpl-control"><span>模板</span><select class="select tpl-select" data-testid="greeting-template-select" ${tpl.loading ? 'disabled' : ''}>${templateOptions}</select></label>
          <label class="tpl-control"><span>经历来源</span><select class="select tpl-select" data-testid="greeting-template-resume" ${tpl.loading ? 'disabled' : ''}>${resumeOptions}</select></label>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="greeting-template-set-default" ${canSetDefault ? '' : 'disabled'}>设为默认</button>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="greeting-template-restore-default">恢复内置默认</button>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="greeting-template-delete" ${canDelete ? '' : 'disabled'}>删除当前自定义模板</button>
        </div>
        ${pending ? '<p class="tpl-notice" data-testid="greeting-template-inline-note">当前使用刚识别的临时模板（未保存）；保存为模板后可跨端同步。</p>' : ''}
        ${refHtml}
        ${parsedHtml}
        <div class="tpl-actions tpl-primary-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-testid="greeting-template-preview" ${busyAttr('preview')}>${tpl.busy === 'preview' ? '预览中…' : '预览话术（只读）'}</button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="greeting-template-direct-generate" ${busyAttr('formal')}>直接生成（不预览，一键）</button>
          <span class="tpl-hint">预览不写入话术/状态/投递；直接生成按当前模板与资料生成并标记，可撤销。</span>
        </div>
        ${tpl.previewError ? `<p class="tpl-error" role="alert" data-testid="greeting-template-preview-error">${esc(tpl.previewError)}</p>` : ''}
        ${previewHtml}
        ${noticeHtml}
        ${errorHtml}
      </div>`;
    }

    // 为详情区块提供当前 busy 状态（通过闭包读取，避免把状态散落到各渲染函数）
    function buildDetailHtml(job, appByJob, resumeById) {
        if (!job) return renderDetailEmpty(ctx);
        const app = appByJob.get(job.id) || null;
        const analysis = job.analysis && typeof job.analysis === 'object' ? job.analysis : null;
        const greeting = job.greeting && typeof job.greeting === 'object' ? job.greeting : null;
        const parsed = job.parsed && typeof job.parsed === 'object' ? job.parsed : {};
        const priority = PRIORITY_LABELS[job.priority] ? job.priority : 'medium';
        const url = safeHttpUrl(job.url);
        const tailored = linkedResume(job, resumeById);
        const keywords = asArray(parsed.keywords);
        const skills = asArray(parsed.skills);
        const responsibilities = asArray(parsed.responsibilities);
        const requirements = asArray(parsed.requirements);
        const greetingText = greeting && typeof greeting.text === 'string' ? greeting.text.trim() : '';
        const greetingTips = asArray(greeting && greeting.tips);
        const greeted = job.status === 'greeted';
        const disabled = busy ? 'disabled' : '';
        const label = (key, idle, loading) => (busy === key ? loading : idle);
        const prepareParams = new URLSearchParams();
        if (job.id) prepareParams.set('jobId', job.id);
        if (app && app.id) prepareParams.set('applicationId', app.id);
        prepareParams.set('from', 'jobs');
        const prepareInterviewHref = `#/interview?${prepareParams.toString()}`;
        return `
    <section class="card jobs-detail-card" aria-label="岗位详情">
      <div class="jobs-detail-head">
        <div class="jobs-detail-title-wrap">
          <h2 class="jobs-detail-title">${esc(job.title || '未命名岗位')}</h2>
          <p class="jobs-detail-company">${esc(job.company || '目标公司')}</p>
        </div>
        <div class="jobs-detail-badges">
          ${job.source === 'extension' ? '<span class="badge badge-extension" data-testid="job-source-badge">浏览器扩展</span>' : ''}
          ${greeted ? `<span class="badge badge-info" data-testid="job-greeted-badge" title="仅工作台标记，未实际发送">${esc(JOB_STATUS_LABELS.greeted)}</span>` : ''}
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
          <button type="button" class="btn btn-ghost btn-sm" data-testid="job-tailor" ${disabled}>${icon(ctx, 'sparkles')}<span>${label('tailor', job.tailoredResumeId ? '重新生成定制简历' : '生成定制简历', '生成中…')}</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="job-greeting" ${disabled}>${icon(ctx, 'send')}<span>${label('greeting', '生成打招呼话术', '生成中…')}</span></button>
          <a class="btn btn-ghost btn-sm" href="${esc(prepareInterviewHref)}" data-testid="job-prepare-interview">${icon(ctx, 'interview')}<span>准备面试</span></a>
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

      <div class="jobs-section jobs-tailored" data-testid="job-tailored-info">
        <div class="section-title-row"><h3 class="section-title">定制简历</h3></div>
        <div class="jobs-tailored-row">
          <span class="jobs-tailored-status" data-testid="job-tailored-status" role="status">
            ${tailored ? `已生成 <strong>${esc(tailored.name || '未命名简历')}</strong>
              <span class="muted jobs-updated">${esc(fmtDateTime(tailored.createdAt) || '生成时间未知')}</span>`
              : job.tailoredResumeId ? '关联失效，请重新生成定制简历。' : '未生成定制简历'}
          </span>
          ${tailored ? `<a class="btn btn-sm btn-ghost" href="#/resume?id=${encodeURIComponent(tailored.id)}" data-testid="job-tailor-link">${icon(ctx, 'resume')}<span>到简历页查看</span></a>` : ''}
        </div>
        <label class="jobs-tailored-default">
          <input type="checkbox" role="switch" data-testid="job-use-tailored"
            ${tailored && job.useTailoredResume === true ? 'checked' : ''} ${!tailored || busy ? 'disabled' : ''}>
          新建投递和模拟面试时默认使用这份简历
        </label>
      </div>

      <div class="jobs-section" data-testid="job-analysis">
        <div class="section-title-row">
          <h3 class="section-title">匹配分析</h3>
          ${analysis ? `<span class="muted jobs-updated">更新于 ${esc(fmtDateTime(analysis.updatedAt))}</span>` : ''}
        </div>
        ${analysis ? renderAnalysis(analysis) : `<p class="muted jobs-placeholder">尚未分析。点击「AI 匹配分析」，结合经历库或简历给出匹配分、优势、差距与行动建议。</p>`}
      </div>

      <div class="jobs-section" data-testid="job-greeting-section">
        <div class="section-title-row">
          <h3 class="section-title">打招呼话术</h3>
          <div class="row jobs-greeting-actions">
            ${greeted ? `<button type="button" class="btn btn-sm btn-ghost" data-testid="job-greeting-undo-detail" data-id="${esc(job.id)}" title="撤销「已发送打招呼语」标记（话术保留，未实际发送）">${icon(ctx, 'refresh')}<span>撤销标记</span></button>` : ''}
            ${greetingText ? `<button type="button" class="btn btn-sm btn-ghost" data-testid="job-greeting-copy" ${disabled}>${icon(ctx, 'copy')}<span>复制话术</span></button>` : ''}
          </div>
        </div>
        ${greeted ? '<p class="muted jobs-greeting-sent-note" data-testid="job-greeting-sent-note">已标记为「已发送打招呼语」：仅工作台标记，未实际发送；请复制后到招聘平台手动发送。</p>' : ''}
        ${greetingText ? `
          <blockquote class="jobs-greeting-text" data-testid="job-greeting-text">${esc(greetingText)}</blockquote>
          ${greetingTips.length ? `<div class="jobs-greeting-tips"><h4 class="jobs-subtitle">发送建议</h4><ul>${greetingTips.map((tip) => `<li>${esc(tip)}</li>`).join('')}</ul></div>` : ''}
          ${greeting && greeting.updatedAt ? `<p class="muted jobs-updated">生成于 ${esc(fmtDateTime(greeting.updatedAt))}</p>` : ''}
        ` : `<p class="muted jobs-placeholder">尚未生成打招呼话术。点击「生成打招呼话术」生成；生成成功会将岗位标为「已发送打招呼语」（仅工作台标记，请复制后手动发送，不会自动发送消息）。</p>`}
        ${renderGreetingTemplatePanel(job)}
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
    }

    function updateDynamicSections() {
      if (!alive) return false;
      const state = getState();
      const jobs = asArray(state.jobs);
      const apps = asArray(state.applications);
      const resumeById = resumeIndex(state.resumes);
      const appByJob = buildAppByJob(apps);
      const previousSelectedId = selectedId;
      resolveSelection(jobs);
      if (editOpen && previousSelectedId !== selectedId) {
        editOpen = false;
        editingDraft = null;
      }
      const job = jobs.find((item) => item && item.id === selectedId) || null;

      const scroller = getContentScroller();
      const contentScrollTop = scroller ? scroller.scrollTop : 0;
      const contentScrollLeft = scroller ? scroller.scrollLeft : 0;
      const windowScrollX = typeof window !== 'undefined' ? window.scrollX || 0 : 0;
      const windowScrollY = typeof window !== 'undefined' ? window.scrollY || 0 : 0;
      let changed = false;

      const statsEl = container.querySelector('.jobs-header-stats');
      const headerHtml = renderHeaderStats(jobs);
      if (statsEl && headerHtml !== lastSectionHtml.header) {
        statsEl.innerHTML = headerHtml;
        lastSectionHtml.header = headerHtml;
        changed = true;
      }
      const pluginEl = container.querySelector('[data-testid="plugin-panel"]');
      const extensionCount = jobs.filter((job) => job && job.source === 'extension').length;
      const pluginLive = extensionLiveSeen && extensionCount > 0;
      const desiredPlacement = pluginLive ? 'bottom' : 'top';
      const pluginHtml = renderPluginPanelContent(state, ctx, { live: pluginLive });
      const layoutEl = container.querySelector('.jobs-layout');
      if (pluginEl && layoutEl && pluginEl.dataset.placement !== desiredPlacement) {
        const wasOpen = Boolean(pluginEl.querySelector('details') && pluginEl.querySelector('details').open);
        const holder = document.createElement('div');
        holder.innerHTML = renderPluginPanelSection(state, ctx, { live: pluginLive });
        const nextPluginEl = holder.firstElementChild;
        if (desiredPlacement === 'top') layoutEl.parentNode.insertBefore(nextPluginEl, layoutEl);
        else layoutEl.parentNode.insertBefore(nextPluginEl, layoutEl.nextSibling);
        pluginEl.remove();
        const nextDetails = nextPluginEl.querySelector('details');
        if (nextDetails && wasOpen) nextDetails.open = true;
        lastSectionHtml.plugin = pluginHtml;
        changed = true;
      } else if (pluginEl && pluginHtml !== lastSectionHtml.plugin) {
        const wasOpen = Boolean(pluginEl.querySelector('details') && pluginEl.querySelector('details').open);
        pluginEl.innerHTML = pluginHtml;
        const details = pluginEl.querySelector('details');
        if (details && wasOpen) details.open = true;
        lastSectionHtml.plugin = pluginHtml;
        changed = true;
      }
      const listEl = container.querySelector('[data-testid="job-list"]');
      const listHtml = renderJobList(jobs, appByJob, resumeById, selectedId, ctx);
      if (listEl && listHtml !== lastSectionHtml.list) {
        const listScrollTop = listEl.scrollTop || 0;
        listEl.innerHTML = listHtml;
        listEl.scrollTop = listScrollTop;
        lastSectionHtml.list = listHtml;
        changed = true;
      }
      const rightEl = container.querySelector('.jobs-right');
      const detailHtml = buildDetailHtml(job, appByJob, resumeById);
      if (rightEl && detailHtml !== lastSectionHtml.detail) {
        const detailSnapshot = captureDetailUiState(rightEl);
        rightEl.innerHTML = detailHtml;
        restoreDetailUiState(rightEl, detailSnapshot);
        lastSectionHtml.detail = detailHtml;
        changed = true;
      }

      // 恢复滚动位置（主内容区与页面窗口），避免自动刷新导致页面跳动
      if (scroller) {
        if (scroller.scrollTop !== contentScrollTop) scroller.scrollTop = contentScrollTop;
        if (scroller.scrollLeft !== contentScrollLeft) scroller.scrollLeft = contentScrollLeft;
      }
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function' && (windowScrollX || windowScrollY)) {
        try { window.scrollTo(windowScrollX, windowScrollY); } catch { /* ignore */ }
      }
      return changed;
    }

    function render() {
      if (!alive) return;
      const state = getState();
      const jobs = asArray(state.jobs);
      const apps = asArray(state.applications);
      const resumeById = resumeIndex(state.resumes);
      const appByJob = buildAppByJob(apps);
      resolveSelection(jobs);
      const job = jobs.find((item) => item && item.id === selectedId) || null;
      const parseBusy = busy === 'parse';
      const saveBusy = busy === 'save';
      const screenshotLocked = busy === 'screenshot';
      const headerHtml = renderHeaderStats(jobs);
      const extensionCount = jobs.filter((job) => job && job.source === 'extension').length;
      const pluginLive = extensionLiveSeen && extensionCount > 0;
      const pluginHtml = renderPluginPanelContent(state, ctx, { live: pluginLive });
      const pluginTopHtml = pluginLive ? '' : renderPluginPanelSection(state, ctx, { live: false });
      const pluginBottomHtml = pluginLive ? renderPluginPanelSection(state, ctx, { live: true }) : '';
      const listHtml = renderJobList(jobs, appByJob, resumeById, selectedId, ctx);
      const detailHtml = buildDetailHtml(job, appByJob, resumeById);
      const scroller = getContentScroller();
      const contentScrollTop = scroller ? scroller.scrollTop : 0;
      const contentScrollLeft = scroller ? scroller.scrollLeft : 0;

      container.innerHTML = `
        <div class="view-page jobs-view" data-testid="jobs-view">
          <header class="page-header jobs-header">
            <div>
              <h1 class="page-title">岗位中心</h1>
              <p class="page-sub">粘贴岗位 JD，让 AI 解析关键词与要求，并逐岗进行匹配分析、定制简历与打招呼话术准备。</p>
            </div>
            <div class="jobs-header-stats">
              ${headerHtml}
            </div>
          </header>

          ${pluginTopHtml}

          <div class="jobs-layout">
            <div class="jobs-left">
              <section class="card jobs-add-card" aria-label="新增岗位">
                <div class="section-title-row">
                  <h2 class="section-title">新增岗位</h2>
                  <span class="muted jobs-hint">粘贴 JD 可自动解析标题、公司与关键词</span>
                </div>
                <form class="jobs-add-form" onsubmit="return false">
                  ${renderScreenshotBox(ctx, screenshotStatus, busy)}
                  <div class="field">
                    <label class="label" for="job-add-text">岗位描述（JD）</label>
                    <textarea id="job-add-text" class="textarea jobs-jd-input" data-testid="job-add-text" rows="6" placeholder="把招聘网站上的岗位描述粘贴到这里…" aria-label="岗位描述 JD" ${screenshotLocked ? 'disabled' : ''}>${esc(draftJdText)}</textarea>
                  </div>
                  ${renderAddBasics(addDraft, screenshotLocked)}
                  <div class="row jobs-add-actions">
                    <button type="button" class="btn btn-ghost" data-testid="job-add-parse" ${parseBusy || screenshotLocked ? 'disabled' : ''}>${icon(ctx, 'sparkles')}<span>${parseBusy ? '解析中…' : 'AI 解析 JD'}</span></button>
                    <button type="button" class="btn btn-primary" data-testid="job-add-save" ${saveBusy || screenshotLocked ? 'disabled' : ''}>${icon(ctx, 'plus')}<span>${saveBusy ? '保存中…' : '保存岗位'}</span></button>
                  </div>
                  ${parseBusy ? '<p class="jobs-busy-note" role="status">正在解析 JD，请稍候…</p>' : ''}
                  ${parseError ? `<p class="jobs-error" role="alert" data-testid="job-add-parse-error">${esc(parseError)}</p>` : ''}
                  ${saveError ? `<p class="jobs-error" role="alert" data-testid="job-add-error">${esc(saveError)}</p>` : ''}
                  ${parsedExtras ? renderExtrasEditor(parsedExtras, screenshotLocked) : ''}
                </form>
              </section>

              <section class="card jobs-list-card" aria-label="岗位列表">
                <div class="section-title-row">
                  <h2 class="section-title">岗位列表</h2>
                  <span class="muted jobs-hint">点击切换查看详情</span>
                </div>
                <div class="job-list" data-testid="job-list" role="list">
                  ${listHtml}
                </div>
              </section>
            </div>
            <div class="jobs-right">${detailHtml}</div>
          </div>
          ${pluginBottomHtml}
        </div>`;
      lastSectionHtml = { header: headerHtml, plugin: pluginHtml, list: listHtml, detail: detailHtml };
      if (scroller) {
        scroller.scrollTop = contentScrollTop;
        scroller.scrollLeft = contentScrollLeft;
      }
    }

    async function refreshAndRender() {
      try {
        if (ctx.refresh) await ctx.refresh();
      } catch {
        /* keep current state */
      }
      if (alive) {
        render();
        lastJobsSignature = jobsSignature(getState());
      }
    }

    function stopAutoRefresh() {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (pollListenersBound) {
        if (typeof window !== 'undefined') window.removeEventListener('focus', onWindowFocus);
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
        pollListenersBound = false;
      }
    }

    async function pollStateNow() {
      if (!alive || isDemoView || pollInFlight) return;
      if (typeof document !== 'undefined' && !document.contains(container)) {
        stopAutoRefresh();
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof ctx.refresh !== 'function') return;
      pollInFlight = true;
      const beforeJobs = jobsNow();
      const beforeIds = new Set(beforeJobs.map((job) => job && job.id).filter(Boolean));
      try {
        await ctx.refresh();
        if (!alive) return;
        if (typeof document !== 'undefined' && !document.contains(container)) {
          stopAutoRefresh();
          return;
        }
        const afterJobs = jobsNow();
        const signature = jobsSignature(getState());
        if (signature === lastJobsSignature) return;
        lastJobsSignature = signature;
        const newExtensionJobs = afterJobs.filter(
          (job) => job && job.source === 'extension' && !beforeIds.has(job.id)
        );
        if (newExtensionJobs.length) {
          extensionLiveSeen = true;
          markExtensionLiveSeen();
        }
        // 只刷新列表、详情与插件面板，保留左侧新增岗位表单当前输入与截图上传状态
        updateDynamicSections();
        if (newExtensionJobs.length && ctx.toast) {
          const latest = newExtensionJobs[newExtensionJobs.length - 1];
          const label = `${latest.company || '目标公司'} · ${latest.title || '未命名岗位'}`;
          const message = newExtensionJobs.length === 1
            ? `已从浏览器插件导入新岗位：${label}（可在列表中查看）`
            : `已从浏览器插件导入 ${newExtensionJobs.length} 个新岗位：${label} 等（可在列表中查看）`;
          ctx.toast(message, 'success');
        }
      } catch {
        /* 轮询失败静默忽略，不弹出错误提示 */
      } finally {
        pollInFlight = false;
      }
    }

    function tplRefreshIfIdle() {
      if (!alive || tpl.busy || tpl.loading || !tpl.loaded) return;
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (active && container.contains(active) && typeof active.closest === 'function' && active.closest('[data-testid="greeting-template-panel"]') && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName || '')) return;
      tplLoadTemplates();
    }

    function onWindowFocus() {
      if (!alive) return;
      pollStateNow();
      tplRefreshIfIdle();
    }

    function onVisibilityChange() {
      if (!alive) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        pollStateNow();
        tplRefreshIfIdle();
      }
    }

    function startAutoRefresh() {
      if (isDemoView || typeof window === 'undefined' || typeof document === 'undefined') return;
      if (pollTimer === null) {
        pollTimer = window.setInterval(() => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          pollStateNow();
        }, 5000);
      }
      if (!pollListenersBound) {
        window.addEventListener('focus', onWindowFocus);
        document.addEventListener('visibilitychange', onVisibilityChange);
        pollListenersBound = true;
      }
    }

    async function handleScreenshotFile(file) {
      if (!alive || !file || busy) return;
      const filename = file.name || 'job-screenshot.png';
      const input = container.querySelector('[data-testid="job-screenshot-file"]');
      const resetInput = () => {
        if (input && input.value) input.value = '';
      };
      const support = screenshotSupport(ctx);
      if (!support.available) {
        setScreenshotStatus('error', `${support.reason}；请直接粘贴 JD 文本或使用浏览器扩展采集。`);
        if (ctx.toast) ctx.toast(support.reason, 'warn');
        resetInput();
        return;
      }
      if (!isSupportedScreenshotFile(file)) {
        const msg = '仅支持 PNG / JPG / WebP / GIF 格式的岗位截图';
        setScreenshotStatus('error', `识别失败：${msg}`);
        if (ctx.toast) ctx.toast(msg, 'error');
        resetInput();
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
        const msg = `截图文件过大（${sizeMb}MB），请选择 10MB 以内的岗位截图`;
        setScreenshotStatus('error', `识别失败：${msg}`);
        if (ctx.toast) ctx.toast(msg, 'error');
        resetInput();
        return;
      }
      if (!file.size) {
        const msg = '截图文件为空，请重新选择图片';
        setScreenshotStatus('error', `识别失败：${msg}`);
        if (ctx.toast) ctx.toast(msg, 'error');
        resetInput();
        return;
      }
      const textEl = container.querySelector('[data-testid="job-add-text"]');
      if (textEl) draftJdText = String(textEl.value || '');
      syncDraftFromDom();
      busy = 'screenshot';
      syncScreenshotBusy();
      setScreenshotStatus('reading', `读取中：正在读取「${filename}」…`);
      let succeeded = false;
      try {
        const dataUrl = await readFileAsDataUrl(file);
        if (!alive) return;
        if (!dataUrl) throw new Error('截图文件内容为空或无法读取，请重新选择图片');
        setScreenshotStatus('recognizing', `识别中：正在识别「${filename}」中的岗位信息…`);
        const res = await ctx.api('POST', '/jobs/parse-image', { filename, base64: dataUrl });
        if (!alive) return;
        const fields = res && res.fields && typeof res.fields === 'object' ? res.fields : {};
        addDraft = {
          title: String(fields.title || addDraft.title || ''),
          company: String(fields.company || addDraft.company || ''),
          location: String(fields.location || addDraft.location || ''),
          salary: String(fields.salary || addDraft.salary || ''),
          url: addDraft.url || ''
        };
        if (fields.jdText !== undefined && fields.jdText !== null && String(fields.jdText).trim()) {
          draftJdText = String(fields.jdText);
        }
        parsedExtras = {
          keywords: asStringList(fields.keywords, 'list'),
          skills: asStringList(fields.skills, 'list'),
          responsibilities: asStringList(fields.responsibilities, 'lines'),
          requirements: asStringList(fields.requirements, 'lines')
        };
        setScreenshotStatus('success', `识别成功：已填入「${filename}」识别出的岗位信息，请核对后保存。`);
        if (ctx.toast) ctx.toast('截图识别完成，请核对后保存岗位', 'success');
        succeeded = true;
      } catch (err) {
        if (!alive) return;
        const msg = (err && err.message) || '截图识别失败，请稍后重试';
        setScreenshotStatus('error', `识别失败：${msg}`);
        if (ctx.toast) ctx.toast(msg, 'error');
      } finally {
        busy = '';
        if (alive) {
          if (succeeded) {
            render();
          } else {
            resetInput();
            syncScreenshotBusy();
          }
        }
      }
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
      if (busy) return;
      const job = requireGreetingJob('生成打招呼话术');
      if (!job) return;
      syncDraftFromDom();
      busy = 'greeting';
      render();
      try {
        await ctx.api('POST', `/jobs/${encodeURIComponent(job.id)}/greeting`, {});
        if (!alive) return;
        if (ctx.toast) ctx.toast('已生成话术并标记「已发送打招呼语」（仅标记，请手动复制发送）', 'success');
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
      const job = requireGreetingJob('复制话术');
      if (!job) return;
      const text = job.greeting && typeof job.greeting.text === 'string' ? job.greeting.text : '';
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

    async function handleGreetingUndo(jobId) {
      const id = String(jobId || '').trim();
      if (!id || busy || tpl.busy) return;
      syncDraftFromDom();
      const job = jobsNow().find((item) => item && item.id === id) || null;
      if (!job) {
        if (alive && ctx.toast) ctx.toast('当前选中的岗位已失效或不存在，请重新选择岗位后再撤销标记', 'warn');
        if (alive) render();
        return;
      }
      const undoId = job && job.greeting && job.greeting.undo && job.greeting.undo.undoId;
      busy = 'greeting-undo';
      try {
        if (undoId) {
          await ctx.api('POST', `/jobs/${encodeURIComponent(id)}/greeting/undo`, { undoId });
          if (alive && ctx.toast) ctx.toast('已撤销「已发送打招呼语」标记并恢复生成前岗位状态（话术保留）', 'success');
        } else {
          // 旧数据/旧话术无撤销快照：保留旧 PUT 兼容路径
          await ctx.api('PUT', `/jobs/${encodeURIComponent(id)}`, { status: 'new' });
          if (alive && ctx.toast) ctx.toast('已撤销「已发送打招呼语」标记（旧话术兼容路径，话术保留）', 'success');
        }
        if (!alive) return;
        busy = '';
        await refreshAndRender();
      } catch (err) {
        if (alive && ctx.toast) ctx.toast((err && err.message) || '撤销状态失败，请稍后重试', 'error');
        if (alive) {
          busy = '';
          try { await refreshAndRender(); } catch { /* ignore */ }
        }
      } finally {
        busy = '';
        if (alive) render();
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
            message: `确定删除岗位「${title}」吗？该操作不可撤销。该岗位的投递记录会保留在投递看板（显示为「未知岗位」），关联的定制简历会归入「岗位已删」；如需一并清理，请先在投递看板删除对应投递记录。`,
            confirmText: '删除',
            danger: true
          });
        } else if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
          ok = window.confirm(`确定删除岗位「${title}」吗？该操作不可撤销。投递记录与定制简历会保留（投递显示为「未知岗位」）。`);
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

    async function handleTailoredDefault(input) {
      const job = selectedJobNow();
      if (!job || busy) {
        input.checked = !input.checked;
        return;
      }
      const useTailoredResume = input.checked;
      busy = 'tailored-default';
      updateDynamicSections();
      try {
        await ctx.api('PUT', `/jobs/${encodeURIComponent(job.id)}`, { useTailoredResume });
        await ctx.refresh();
        if (alive && ctx.toast) ctx.toast(useTailoredResume ? '已设为该岗位的默认简历' : '已取消默认使用定制简历', 'success');
      } catch (err) {
        if (alive && ctx.toast) ctx.toast(err?.message || '更新默认简历失败，请重试', 'error');
      } finally {
        busy = '';
        if (alive) updateDynamicSections();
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
          tplSaveSession();
          if (selectedId) tpl.templateByJob[selectedId] = tpl.selectedTemplateId;
          selectedId = id;
          editOpen = false;
          editingDraft = null;
          tpl.selectedTemplateId = tpl.templateByJob[id] || '';
          tplLoadSession();
          render();
          break;
        }
        case 'plugin-recent-job': {
          const id = target.getAttribute('data-id') || '';
          if (!id || busy) return;
          syncDraftFromDom();
          tplSaveSession();
          if (selectedId) tpl.templateByJob[selectedId] = tpl.selectedTemplateId;
          selectedId = id;
          editOpen = false;
          editingDraft = null;
          tpl.selectedTemplateId = tpl.templateByJob[id] || '';
          tplLoadSession();
          render();
          const detail = container.querySelector('.jobs-detail-card');
          if (detail && typeof detail.scrollIntoView === 'function') {
            try { detail.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* ignore */ }
          }
          break;
        }
        case 'job-screenshot-btn': {
          event.preventDefault();
          if (busy) return;
          const input = container.querySelector('[data-testid="job-screenshot-file"]');
          if (input) {
            input.value = '';
            input.click();
          }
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
        case 'job-greeting-undo':
          event.preventDefault();
          event.stopPropagation();
          handleGreetingUndo(target.getAttribute('data-id'));
          break;
        case 'job-greeting-undo-detail':
          event.preventDefault();
          event.stopPropagation();
          handleGreetingUndo(target.getAttribute('data-id'));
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
        case 'greeting-template-ref-toggle':
          event.preventDefault();
          tpl.refOpen = !tpl.refOpen;
          render();
          break;
        case 'greeting-template-reload':
          event.preventDefault();
          tplLoadTemplates();
          break;
        case 'greeting-template-parse':
          event.preventDefault();
          tplParseRef();
          break;
        case 'greeting-template-save':
          event.preventDefault();
          tplSaveTemplate();
          break;
        case 'greeting-template-preview':
          event.preventDefault();
          tplPreview();
          break;
        case 'greeting-template-direct-generate':
          event.preventDefault();
          tplFormal(false);
          break;
        case 'greeting-template-confirm':
          event.preventDefault();
          tplFormal(true);
          break;
        case 'greeting-template-saveas':
          event.preventDefault();
          tplSaveAsFromText();
          break;
        case 'greeting-template-set-default':
          event.preventDefault();
          tplSetDefault(tpl.selectedTemplateId);
          break;
        case 'greeting-template-restore-default':
          event.preventDefault();
          tplRestoreDefault();
          break;
        case 'greeting-template-delete':
          event.preventDefault();
          tplDeleteSelected();
          break;
        case 'greeting-template-apply-overrides':
          event.preventDefault();
          tpl.overrides = {};
          for (const [k, v] of Object.entries(tpl.overrideDraft || {})) {
            const text = typeof v === 'string' ? v.trim() : '';
            if (text) tpl.overrides[k] = text;
          }
          tplPreview();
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
      } else if (testid === 'job-use-tailored') {
        handleTailoredDefault(target);
      } else if (testid === 'job-screenshot-file') {
        const file = target.files && target.files[0];
        if (file) handleScreenshotFile(file);
      } else if (testid === 'greeting-template-select') {
        tplSaveSession();
        tpl.selectedTemplateId = String(target.value || '');
        if (selectedId) tpl.templateByJob[selectedId] = tpl.selectedTemplateId;
        tpl.pendingInline = null;
        tpl.parsed = null;
        tpl.parseError = '';
        tplLoadSession();
        render();
      } else if (testid === 'greeting-template-resume') {
        tplSaveSession();
        tpl.selectedResumeId = String(target.value || '');
        tplLoadSession();
        render();
      } else if (testid === 'greeting-template-save-default') {
        tpl.saveDefault = !!target.checked;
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
      } else if (testid === 'greeting-template-ref-input') {
        tpl.refText = String(target.value || '');
      } else if (testid === 'greeting-template-save-name') {
        tpl.saveName = String(target.value || '');
      } else if (testid === 'greeting-template-manual') {
        tpl.manualText = String(target.value || '');
        tpl.manualDirty = true;
      } else if (testid === 'greeting-template-saveas-name') {
        tpl.saveAsName = String(target.value || '');
      } else if (testid === 'greeting-template-override') {
        const field = target.getAttribute('data-field') || '';
        if (field) {
          tpl.overrideDraft = tpl.overrideDraft || {};
          tpl.overrideDraft[field] = String(target.value || '');
        }
      }
    }

    function onKeyDown(event) {
      if (!alive) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = findActionTarget(event);
      if (!target || target.getAttribute('data-testid') !== 'job-item') return;
      event.preventDefault();
      target.click();
    }

    function addCardFromEvent(event) {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return null;
      return target.closest('.jobs-add-card');
    }

    function onDragOver(event) {
      if (!alive) return;
      const card = addCardFromEvent(event);
      if (!card) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      card.classList.add('is-dragover');
    }

    function onDragLeave(event) {
      if (!alive) return;
      const card = addCardFromEvent(event);
      if (!card) return;
      const related = event.relatedTarget;
      if (!related || !card.contains(related)) card.classList.remove('is-dragover');
    }

    function onDrop(event) {
      if (!alive) return;
      const card = addCardFromEvent(event);
      if (!card) return;
      event.preventDefault();
      card.classList.remove('is-dragover');
      if (busy) return;
      const files = event.dataTransfer && event.dataTransfer.files;
      const file = files && files[0];
      if (file) handleScreenshotFile(file);
    }

    container.addEventListener('click', onClick);
    container.addEventListener('keydown', onKeyDown);
    container.addEventListener('change', onChange);
    container.addEventListener('input', onInput);
    container.addEventListener('dragenter', onDragOver);
    container.addEventListener('dragover', onDragOver);
    container.addEventListener('dragleave', onDragLeave);
    container.addEventListener('drop', onDrop);

    activeCleanup = () => {
      alive = false;
      stopAutoRefresh();
      container.removeEventListener('click', onClick);
      container.removeEventListener('keydown', onKeyDown);
      container.removeEventListener('change', onChange);
      container.removeEventListener('input', onInput);
      container.removeEventListener('dragenter', onDragOver);
      container.removeEventListener('dragover', onDragOver);
      container.removeEventListener('dragleave', onDragLeave);
      container.removeEventListener('drop', onDrop);
    };

    render();
    try {
      if (ctx.refresh) await ctx.refresh();
      if (alive) render();
    } catch {
      /* keep initial state render */
    }
    if (alive) {
      lastJobsSignature = jobsSignature(getState());
      startAutoRefresh();
      tplLoadSession();
      tplLoadTemplates();
    }
  },

  unmount() {
    if (activeCleanup) {
      try { activeCleanup(); } catch { /* ignore */ }
      activeCleanup = null;
    }
  }
};
