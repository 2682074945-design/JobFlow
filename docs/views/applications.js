// JobFlow — 投递看板视图（原生 ES Module，零构建）
// 看板/列表双视图、阶段推进（含「已发简历」绑定简历快照）、面试轮次与删除。
import { defaultResumeIdForJob } from './jobs.js';

const STAGES = ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer', 'rejected'];
const BOARD_STAGES = ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer', 'rejected'];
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
const STAGE_HINTS = {
  todo: '待投递或打招呼',
  contacted: '已联系，等待对方回复',
  resume_sent: '已记录发简历，等待反馈',
  interviewing: '面试进行中',
  offer: '已拿到 Offer',
  rejected: '未通过，可调整后重新推进'
};
const KIND_LABELS = { master: '主简历', tailored: '定制简历', optimized: '优化简历' };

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

function defaultInterviewAt() {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function boundResumeInfo(app, resume) {
  const snapshot = app.resumeSnapshot && typeof app.resumeSnapshot === 'object' ? app.resumeSnapshot : null;
  const snapshotName = snapshot && typeof snapshot.name === 'string' && snapshot.name.trim() ? snapshot.name.trim() : '';
  const resumeName = resume && typeof resume.name === 'string' && resume.name.trim() ? resume.name.trim() : '';
  if (snapshotName) return { name: snapshotName, isSnapshot: true, bound: true };
  if (app.resumeId) {
    return { name: resumeName || '简历已删除', isSnapshot: false, bound: true };
  }
  return { name: '', isSnapshot: false, bound: false };
}

function renderCard(app, job, resume, ctx, busyId) {
  const company = job && job.company ? job.company : '未知公司';
  const title = job && job.title ? job.title : '未知岗位';
  const stage = STAGES.includes(app.stage) ? app.stage : 'todo';
  const prepareParams = new URLSearchParams();
  if (app.jobId) prepareParams.set('jobId', app.jobId);
  if (app.id) prepareParams.set('applicationId', app.id);
  prepareParams.set('from', 'applications');
  const prepareHref = `#/interview?${prepareParams.toString()}`;
  const info = boundResumeInfo(app, resume);
  const interviews = asArray(app.interviews);
  const rounds = interviews.map((it) => (it && it.round ? String(it.round) : '')).filter(Boolean);
  const disabled = busyId === app.id ? 'disabled' : '';
  const stageOptions = STAGES.map(
    (s) => `<option value="${s}" ${s === stage ? 'selected' : ''}>${esc(STAGE_LABELS[s])}</option>`
  ).join('');
  const resumeHtml = info.bound
    ? `${esc(info.name)}${info.isSnapshot ? ' <span class="app-snapshot-tag">发送快照</span>' : ''}`
    : '<span class="muted">未绑定简历</span>';
  const interviewHtml = interviews.length
    ? `${interviews.length} 轮${rounds.length ? ` · ${esc(rounds.slice(0, 3).join('、'))}${rounds.length > 3 ? '…' : ''}` : ''}`
    : '<span class="muted">暂无面试</span>';

  return `
    <article class="app-card" data-testid="app-card" data-id="${esc(app.id)}" data-job-id="${esc(app.jobId)}" data-stage="${esc(stage)}">
      <div class="app-card-head">
        <div class="app-card-titles">
          <h3 class="app-card-title">${esc(title)}</h3>
          <p class="app-card-company">${esc(company)}</p>
        </div>
        <span class="badge ${STAGE_BADGE[stage] || 'badge-muted'} app-stage-badge stage-${esc(stage)}">${esc(STAGE_LABELS[stage] || stage)}</span>
      </div>
      <dl class="app-card-meta">
        <div class="app-meta-row"><dt>简历</dt><dd>${resumeHtml}</dd></div>
        <div class="app-meta-row"><dt>面试</dt><dd>${interviewHtml}</dd></div>
        <div class="app-meta-row"><dt>更新</dt><dd>${esc(fmtDateTime(app.updatedAt || app.createdAt))}</dd></div>
      </dl>
      ${app.notes ? `<p class="app-card-notes">${esc(app.notes)}</p>` : ''}
      <div class="app-card-actions">
        <select class="select app-stage-select" data-testid="app-stage-select" data-id="${esc(app.id)}" aria-label="更新「${esc(company)} · ${esc(title)}」的投递阶段" ${disabled}>
          ${stageOptions}
        </select>
        <div class="app-card-buttons">
          <a class="btn btn-sm btn-ghost" href="${esc(prepareHref)}" data-testid="app-prepare-interview">${icon(ctx, 'interview')}<span>准备面试</span></a>
          <button type="button" class="btn btn-sm btn-ghost" data-testid="app-add-interview" data-id="${esc(app.id)}" ${disabled}>${icon(ctx, 'calendar')}<span>添加面试</span></button>
          <button type="button" class="btn btn-sm btn-danger" data-testid="app-delete" data-id="${esc(app.id)}" ${disabled} aria-label="删除「${esc(company)} · ${esc(title)}」的投递记录">${icon(ctx, 'trash')}<span>删除</span></button>
        </div>
      </div>
      ${job && job.id ? `<a class="app-card-link" href="#/jobs?id=${encodeURIComponent(job.id)}">查看岗位详情 →</a>` : ''}
    </article>`;
}

function renderColumn(stage, apps, jobById, resumeById, ctx, busyId) {
  const cards = apps.length
    ? apps.map((app) => renderCard(app, jobById.get(app.jobId) || null, resumeById.get(app.resumeId) || null, ctx, busyId)).join('')
    : `<div class="app-column-empty muted">暂无「${esc(STAGE_LABELS[stage])}」的投递</div>`;
  return `
    <section class="app-column app-column-${esc(stage)}" data-stage="${esc(stage)}" data-testid="app-column-${esc(stage)}">
      <header class="app-column-head">
        <h2 class="app-column-title">
          <span class="app-stage-dot stage-${esc(stage)}" aria-hidden="true"></span>
          <span>${esc(STAGE_LABELS[stage])}</span>
          <span class="app-column-count" aria-label="${esc(STAGE_LABELS[stage])}数量">${apps.length}</span>
        </h2>
        <p class="muted app-column-hint">${esc(STAGE_HINTS[stage] || '')}</p>
      </header>
      <div class="app-column-body">${cards}</div>
    </section>`;
}

function renderListView(apps, jobById, resumeById, ctx, busyId) {
  if (!apps.length) {
    return `<div class="app-list" data-testid="app-list"><div class="empty app-list-empty">
      <div class="empty-icon" aria-hidden="true">${icon(ctx, 'applications')}</div>
      <p>还没有投递记录</p>
      <p class="muted">点击「新建投递」把已收藏岗位加入投递看板。</p>
    </div></div>`;
  }
  const ordered = [...apps].sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  return `
    <div class="app-list" data-testid="app-list">
      ${ordered
        .map((app) => {
          const job = jobById.get(app.jobId) || null;
          const resume = resumeById.get(app.resumeId) || null;
          const stage = STAGES.includes(app.stage) ? app.stage : 'todo';
          const info = boundResumeInfo(app, resume);
          const interviews = asArray(app.interviews);
          const stepOptions = STAGES.map((s) => `<option value="${s}" ${s === stage ? 'selected' : ''}>${esc(STAGE_LABELS[s])}</option>`).join('');
          const disabled = busyId === app.id ? 'disabled' : '';
          const prepareParams = new URLSearchParams();
          if (app.jobId) prepareParams.set('jobId', app.jobId);
          if (app.id) prepareParams.set('applicationId', app.id);
          prepareParams.set('from', 'applications');
          const prepareHref = `#/interview?${prepareParams.toString()}`;
          return `
            <article class="app-list-row" data-testid="app-card" data-id="${esc(app.id)}" data-job-id="${esc(app.jobId)}" data-stage="${esc(stage)}">
              <div class="app-list-main">
                <h3 class="app-card-title">${esc(job && job.title ? job.title : '未知岗位')}</h3>
                <p class="app-card-company">${esc(job && job.company ? job.company : '未知公司')}</p>
                <p class="app-list-meta muted">
                  简历：${info.bound ? esc(info.name) : '未绑定简历'}${info.isSnapshot ? '（发送快照）' : ''}
                  · 面试 ${interviews.length} 轮
                  · 更新于 ${esc(fmtDateTime(app.updatedAt || app.createdAt))}
                </p>
              </div>
              <div class="app-list-side">
                <span class="badge ${STAGE_BADGE[stage] || 'badge-muted'} app-stage-badge stage-${esc(stage)}">${esc(STAGE_LABELS[stage] || stage)}</span>
                <select class="select app-stage-select" data-testid="app-stage-select" data-id="${esc(app.id)}" aria-label="更新「${esc(job && job.company ? job.company : '未知公司')} · ${esc(job && job.title ? job.title : '未知岗位')}」的投递阶段" ${disabled}>${stepOptions}</select>
                <a class="btn btn-sm btn-ghost" href="${esc(prepareHref)}" data-testid="app-prepare-interview">${icon(ctx, 'interview')}<span>准备面试</span></a>
                <button type="button" class="btn btn-sm btn-ghost" data-testid="app-add-interview" data-id="${esc(app.id)}" ${disabled}>${icon(ctx, 'calendar')}<span>添加面试</span></button>
                <button type="button" class="btn btn-sm btn-danger" data-testid="app-delete" data-id="${esc(app.id)}" ${disabled}>${icon(ctx, 'trash')}<span>删除</span></button>
              </div>
            </article>`;
        })
        .join('')}
    </div>`;
}

export default {
  id: 'applications',
  title: '投递看板',
  icon: 'applications',

  async mount(container, ctx) {
    if (activeCleanup) {
      try { activeCleanup(); } catch { /* ignore */ }
      activeCleanup = null;
    }

    let alive = true;
    let filter = 'all';
    const narrowScreen = typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 720px)').matches;
    let viewMode = narrowScreen ? 'list' : 'board';
    let busyId = '';
    let creating = false;

    function getState() {
      try {
        return (ctx.getState && ctx.getState()) || {};
      } catch {
        return {};
      }
    }

    function appsNow() {
      return asArray(getState().applications);
    }

    function render() {
      if (!alive) return;
      const state = getState();
      const apps = asArray(state.applications);
      const jobs = asArray(state.jobs);
      const resumes = asArray(state.resumes);
      const jobById = new Map();
      for (const job of jobs) {
        if (job && job.id) jobById.set(job.id, job);
      }
      const resumeById = new Map();
      for (const resume of resumes) {
        if (resume && resume.id) resumeById.set(resume.id, resume);
      }
      const counts = {};
      for (const stage of STAGES) {
        counts[stage] = apps.filter((app) => app && app.stage === stage).length;
      }
      const activeFilter = STAGES.includes(filter) ? filter : 'all';
      const visibleStages = activeFilter === 'all' ? BOARD_STAGES : [activeFilter];
      const disabledCreate = creating || Boolean(busyId);

      const statButtons = [
        `<button type="button" class="app-stat app-stat-all${activeFilter === 'all' ? ' active' : ''}" data-testid="app-stat-all" data-action="filter" data-stage="all" aria-pressed="${activeFilter === 'all' ? 'true' : 'false'}">
          <span class="app-stat-label">全部</span><strong class="app-stat-num">${apps.length}</strong>
        </button>`,
        ...STAGES.map(
          (stage) => `<button type="button" class="app-stat app-stat-${stage}${activeFilter === stage ? ' active' : ''}" data-testid="app-stat-${stage}" data-action="filter" data-stage="${stage}" aria-pressed="${activeFilter === stage ? 'true' : 'false'}">
            <span class="app-stat-label"><span class="app-stage-dot stage-${stage}" aria-hidden="true"></span>${esc(STAGE_LABELS[stage])}</span>
            <strong class="app-stat-num">${counts[stage]}</strong>
          </button>`
        )
      ].join('');

      const emptyBanner = apps.length === 0
        ? `<section class="card app-empty" data-testid="app-empty">
            <div class="empty-icon" aria-hidden="true">${icon(ctx, 'applications')}</div>
            <div class="app-empty-text">
              <h2 class="section-title">还没有投递记录</h2>
              <p class="muted">先从已收藏的岗位创建一条投递记录，再逐步推进阶段并记录面试轮次。</p>
              <div class="row app-empty-actions">
                <button type="button" class="btn btn-primary btn-sm" data-testid="app-empty-create" data-action="create">${icon(ctx, 'plus')}<span>新建投递</span></button>
                <a class="btn btn-ghost btn-sm" href="#/jobs">${icon(ctx, 'jobs')}<span>去岗位中心</span></a>
              </div>
            </div>
          </section>`
        : '';

      const hasApps = apps.length > 0;
      const boardHtml = !hasApps
        ? ''
        : viewMode === 'list'
          ? renderListView(visibleStages === BOARD_STAGES ? apps : apps.filter((app) => visibleStages.includes(app.stage)), jobById, resumeById, ctx, busyId)
          : `<div class="applications-board" data-testid="applications-board">
              ${visibleStages
                .map((stage) => renderColumn(stage, apps.filter((app) => app && app.stage === stage), jobById, resumeById, ctx, busyId))
                .join('')}
            </div>`;

      container.innerHTML = `
        <div class="view-page applications-view" data-testid="applications-view">
          <header class="page-header applications-header">
            <div>
              <h1 class="page-title">投递看板</h1>
              <p class="page-sub">管理每一次投递的进度：从待投递到拿到 Offer；标记「已发简历」时自动锁定当时的简历快照（仅记录，不会代发）。</p>
            </div>
            <div class="applications-header-actions">
              <div class="app-view-toggle" role="group" aria-label="切换视图">
                <button type="button" class="btn btn-sm ${viewMode === 'board' ? 'btn-primary' : 'btn-ghost'}" data-testid="app-view-board" data-action="view" data-view="board" aria-pressed="${viewMode === 'board' ? 'true' : 'false'}">看板</button>
                <button type="button" class="btn btn-sm ${viewMode === 'list' ? 'btn-primary' : 'btn-ghost'}" data-testid="app-view-list" data-action="view" data-view="list" aria-pressed="${viewMode === 'list' ? 'true' : 'false'}">列表</button>
              </div>
              <button type="button" class="btn btn-primary" data-testid="app-create" data-action="create" ${disabledCreate ? 'disabled' : ''}>${icon(ctx, 'plus')}<span>${creating ? '创建中…' : '新建投递'}</span></button>
            </div>
          </header>

          <section class="card app-stats-card" aria-label="投递阶段统计" data-testid="application-stats">
            <div class="app-stats">${statButtons}</div>
            <p class="muted app-stats-hint">点击阶段卡片可筛选看板；再次点击已选阶段恢复全部。${activeFilter !== 'all' ? `当前筛选：${esc(STAGE_LABELS[activeFilter])}` : ''}</p>
          </section>

          ${emptyBanner}
          ${boardHtml}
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

    async function pickResumeForApp(app) {
      const state = getState();
      const resumes = asArray(state.resumes);
      if (!resumes.length) {
        if (ctx.toast) ctx.toast('还没有简历，请先到简历中心创建一份简历，再标记为已发简历', 'error');
        return '';
      }
      const job = asArray(state.jobs).find((item) => item && item.id === app.jobId) || null;
      const bodyEl = document.createElement('div');
      bodyEl.className = 'app-modal-form';
      bodyEl.innerHTML = `
        <p class="muted app-modal-hint">${esc(job ? `${job.company || '目标公司'} · ${job.title || '岗位'}` : '该投递')} 标记为「已发简历」前需要绑定本次发送的简历。系统只在本机记录并锁定发送时的简历快照，不会替你发送简历；之后修改原简历不会影响这条投递记录。</p>
        <div class="field">
          <label class="label" for="app-resume-pick">选择本次已发送的简历</label>
          <select id="app-resume-pick" class="select" data-testid="app-resume-pick">
            ${resumes
              .map(
                (resume) =>
                  `<option value="${esc(resume.id)}">${esc(resume.name || '未命名简历')}（${esc(KIND_LABELS[resume.kind] || resume.kind || '简历')}）</option>`
              )
              .join('')}
          </select>
        </div>`;
      let choice = null;
      try {
        choice = await ctx.modal({
          title: '记录「已发简历」并绑定简历快照',
          body: bodyEl,
          actions: [
            { label: '取消', value: null, kind: 'ghost' },
            { label: '确认记录已发简历', value: 'confirm', kind: 'primary', testid: 'app-resume-confirm' }
          ]
        });
      } catch {
        choice = null;
      }
      if (choice !== 'confirm') return '';
      const picked = bodyEl.querySelector('[data-testid="app-resume-pick"]');
      const id = picked ? String(picked.value || '') : '';
      if (!id && ctx.toast) ctx.toast('请选择一份简历', 'error');
      return id;
    }

    async function handleStageChange(select) {
      const id = select ? select.getAttribute('data-id') || '' : '';
      if (!id || busyId) {
        if (!busyId) render();
        return;
      }
      const app = appsNow().find((item) => item && item.id === id);
      if (!app) {
        if (ctx.toast) ctx.toast('投递记录不存在或已被删除', 'error');
        render();
        return;
      }
      const newStage = select.value;
      if (!STAGES.includes(newStage)) {
        render();
        return;
      }
      if (newStage === app.stage) {
        render();
        return;
      }

      const payload = { stage: newStage };
      if (newStage === 'resume_sent') {
        const resumes = asArray(getState().resumes);
        const hasSnapshot =
          app.resumeSnapshot &&
          typeof app.resumeSnapshot === 'object' &&
          app.resumeSnapshot.resumeId === app.resumeId &&
          Boolean(app.resumeSnapshot.content);
        const boundExists = app.resumeId && resumes.some((resume) => resume && resume.id === app.resumeId);
        if (!app.resumeId || (!hasSnapshot && !boundExists)) {
          const picked = await pickResumeForApp(app);
          if (!alive) return;
          if (!picked) {
            render();
            return;
          }
          payload.resumeId = picked;
        }
      }

      busyId = id;
      render();
      try {
        await ctx.api('POST', `/applications/${encodeURIComponent(id)}/stage`, payload);
        if (!alive) return;
        if (ctx.toast) ctx.toast(`阶段已更新为「${STAGE_LABELS[newStage]}」`, 'success');
        busyId = '';
        await refreshAndRender();
      } catch (err) {
        if (!alive) return;
        if (ctx.toast) ctx.toast((err && err.message) || '更新阶段失败，请稍后重试', 'error');
      } finally {
        busyId = '';
        if (alive) render();
      }
    }

    async function handleCreate() {
      if (creating || busyId) return;
      const state = getState();
      const jobs = asArray(state.jobs);
      const apps = asArray(state.applications);
      const resumes = asArray(state.resumes);
      const associated = new Set(apps.map((app) => app && app.jobId));
      const available = jobs.filter((job) => job && job.id && !associated.has(job.id));
      if (!available.length) {
        if (!jobs.length) {
          if (ctx.toast) ctx.toast('还没有岗位，请先到岗位中心新增岗位', 'warn');
        } else if (ctx.toast) {
          ctx.toast('所有岗位都已创建投递记录，可到岗位中心新增更多岗位', 'info');
        }
        return;
      }

      const bodyEl = document.createElement('div');
      bodyEl.className = 'app-modal-form';
      bodyEl.innerHTML = `
        <div class="field">
          <label class="label" for="app-create-job">选择岗位</label>
          <select id="app-create-job" class="select" data-testid="app-create-job">
            ${available
              .map(
                (job) =>
                  `<option value="${esc(job.id)}">${esc(job.company || '目标公司')} · ${esc(job.title || '未命名岗位')}</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="field">
          <label class="label" for="app-create-resume">绑定简历（可选）</label>
          <select id="app-create-resume" class="select" data-testid="app-create-resume">
            <option value="">暂不绑定简历（进入「已发简历」时再选择）</option>
            ${resumes
              .map(
                (resume) =>
                  `<option value="${esc(resume.id)}">${esc(resume.name || '未命名简历')}（${esc(KIND_LABELS[resume.kind] || resume.kind || '简历')}）</option>`
              )
              .join('')}
          </select>
          ${resumes.length ? '' : '<p class="muted app-modal-hint">还没有简历？可先到简历中心创建，稍后再绑定。</p>'}
        </div>
        <div class="field">
          <label class="label" for="app-create-notes">备注（可选）</label>
          <textarea id="app-create-notes" class="textarea" rows="2" data-testid="app-create-notes" placeholder="如：内推渠道、意向城市等"></textarea>
        </div>`;
      const jobSelect = bodyEl.querySelector('[data-testid="app-create-job"]');
      const resumeSelect = bodyEl.querySelector('[data-testid="app-create-resume"]');
      function preselectResume() {
        const job = available.find((item) => item.id === jobSelect.value);
        resumeSelect.value = defaultResumeIdForJob(job, resumes);
      }
      preselectResume();
      jobSelect.addEventListener('change', preselectResume);

      let choice = null;
      try {
        choice = await ctx.modal({
          title: '新建投递',
          body: bodyEl,
          actions: [
            { label: '取消', value: null, kind: 'ghost' },
            { label: '创建投递', value: 'confirm', kind: 'primary', testid: 'app-create-confirm' }
          ]
        });
      } catch {
        choice = null;
      }
      if (!alive || choice !== 'confirm') return;

      const notesEl = bodyEl.querySelector('[data-testid="app-create-notes"]');
      const jobId = jobSelect.value;
      const resumeId = resumeSelect.value;
      const notes = notesEl ? String(notesEl.value || '').trim() : '';
      if (!jobId) {
        if (ctx.toast) ctx.toast('请选择要投递的岗位', 'error');
        return;
      }
      creating = true;
      render();
      try {
        const payload = { jobId };
        if (resumeId) payload.resumeId = resumeId;
        if (notes) payload.notes = notes;
        await ctx.api('POST', '/applications', payload);
        if (!alive) return;
        filter = 'all';
        if (ctx.toast) ctx.toast('已创建投递记录', 'success');
        creating = false;
        await refreshAndRender();
      } catch (err) {
        if (!alive) return;
        if (ctx.toast) ctx.toast((err && err.message) || '创建投递失败，请稍后重试', 'error');
      } finally {
        creating = false;
        if (alive) render();
      }
    }

    async function handleAddInterview(id) {
      const app = appsNow().find((item) => item && item.id === id);
      if (!app || busyId) return;
      const state = getState();
      const job = asArray(state.jobs).find((item) => item && item.id === app.jobId) || null;
      const willAdvance = ['todo', 'contacted', 'resume_sent'].includes(app.stage);
      const bodyEl = document.createElement('div');
      bodyEl.className = 'app-modal-form';
      bodyEl.innerHTML = `
        <p class="muted app-modal-hint">${esc(job ? `${job.company || '目标公司'} · ${job.title || '岗位'}` : '投递记录')}${willAdvance ? '：添加面试轮次后会自动推进到「面试中」。' : ''}</p>
        <div class="field">
          <label class="label" for="app-interview-round">面试轮次</label>
          <input id="app-interview-round" class="input" type="text" list="app-interview-round-options" data-testid="app-interview-round" value="一面" placeholder="如：一面、二面、HR 面" />
          <datalist id="app-interview-round-options">
            <option value="一面"></option>
            <option value="二面"></option>
            <option value="三面"></option>
            <option value="HR 面"></option>
            <option value="综合面"></option>
          </datalist>
        </div>
        <div class="field">
          <label class="label" for="app-interview-at">面试时间</label>
          <input id="app-interview-at" class="input" type="datetime-local" data-testid="app-interview-at" value="${esc(defaultInterviewAt())}" />
        </div>
        <div class="field">
          <label class="label" for="app-interview-note">备注（可选）</label>
          <textarea id="app-interview-note" class="textarea" rows="2" data-testid="app-interview-note" placeholder="如：线上视频、面试官信息等"></textarea>
        </div>`;
      let choice = null;
      try {
        choice = await ctx.modal({
          title: '添加面试轮次',
          body: bodyEl,
          actions: [
            { label: '取消', value: null, kind: 'ghost' },
            { label: '保存面试', value: 'confirm', kind: 'primary', testid: 'app-interview-confirm' }
          ]
        });
      } catch {
        choice = null;
      }
      if (!alive || choice !== 'confirm') return;

      const roundEl = bodyEl.querySelector('[data-testid="app-interview-round"]');
      const atEl = bodyEl.querySelector('[data-testid="app-interview-at"]');
      const noteEl = bodyEl.querySelector('[data-testid="app-interview-note"]');
      const round = roundEl ? String(roundEl.value || '').trim() : '';
      const at = atEl ? String(atEl.value || '').trim() : '';
      const note = noteEl ? String(noteEl.value || '').trim() : '';
      if (!round) {
        if (ctx.toast) ctx.toast('请填写面试轮次（如：一面）', 'error');
        return;
      }
      if (!at) {
        if (ctx.toast) ctx.toast('请选择面试时间', 'error');
        return;
      }

      busyId = id;
      render();
      try {
        await ctx.api('POST', `/applications/${encodeURIComponent(id)}/interviews`, { round, at, note });
        if (!alive) return;
        if (ctx.toast) ctx.toast(`已添加「${round}」面试记录`, 'success');
        busyId = '';
        await refreshAndRender();
      } catch (err) {
        if (!alive) return;
        if (ctx.toast) ctx.toast((err && err.message) || '添加面试记录失败，请稍后重试', 'error');
      } finally {
        busyId = '';
        if (alive) render();
      }
    }

    async function handleDelete(id) {
      const app = appsNow().find((item) => item && item.id === id);
      if (!app || busyId) return;
      const job = asArray(getState().jobs).find((item) => item && item.id === app.jobId) || null;
      const label = job ? `${job.company || '目标公司'} · ${job.title || '岗位'}` : '该投递';
      let ok = false;
      try {
        if (typeof ctx.confirm === 'function') {
          ok = await ctx.confirm({
            title: '删除投递记录',
            message: `确定删除「${label}」的投递记录吗？阶段历史与面试轮次将一并删除，且不可恢复。`,
            confirmText: '删除',
            danger: true
          });
        } else if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
          ok = window.confirm(`确定删除「${label}」的投递记录吗？`);
        }
      } catch {
        ok = false;
      }
      if (!alive || !ok) return;
      busyId = id;
      render();
      try {
        await ctx.api('DELETE', `/applications/${encodeURIComponent(id)}`);
        if (!alive) return;
        if (ctx.toast) ctx.toast('投递记录已删除', 'success');
        busyId = '';
        await refreshAndRender();
      } catch (err) {
        if (!alive) return;
        if (ctx.toast) ctx.toast((err && err.message) || '删除投递记录失败，请稍后重试', 'error');
      } finally {
        busyId = '';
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
      const testid = target.getAttribute('data-testid') || '';
      if (testid === 'app-create' || testid === 'app-empty-create') {
        event.preventDefault();
        handleCreate();
        return;
      }
      if (testid === 'app-view-board') {
        event.preventDefault();
        viewMode = 'board';
        render();
        return;
      }
      if (testid === 'app-view-list') {
        event.preventDefault();
        viewMode = 'list';
        render();
        return;
      }
      if (testid === 'app-stat-all') {
        event.preventDefault();
        filter = 'all';
        render();
        return;
      }
      if (testid.startsWith('app-stat-')) {
        event.preventDefault();
        const stage = testid.slice('app-stat-'.length);
        if (STAGES.includes(stage)) {
          filter = filter === stage ? 'all' : stage;
          render();
        }
        return;
      }
      if (testid === 'app-add-interview') {
        event.preventDefault();
        const id = target.getAttribute('data-id') || '';
        if (id) handleAddInterview(id);
        return;
      }
      if (testid === 'app-delete') {
        event.preventDefault();
        const id = target.getAttribute('data-id') || '';
        if (id) handleDelete(id);
      }
    }

    function onChange(event) {
      if (!alive) return;
      const target = findActionTarget(event);
      if (!target) return;
      const testid = target.getAttribute('data-testid');
      if (testid === 'app-stage-select') {
        handleStageChange(target);
      }
    }

    container.addEventListener('click', onClick);
    container.addEventListener('change', onChange);

    activeCleanup = () => {
      alive = false;
      container.removeEventListener('click', onClick);
      container.removeEventListener('change', onChange);
    };

    render();
    try {
      if (ctx.refresh) await ctx.refresh();
      if (alive) render();
    } catch {
      /* keep initial render */
    }
  },

  unmount() {
    if (activeCleanup) {
      try { activeCleanup(); } catch { /* ignore */ }
      activeCleanup = null;
    }
  }
};
