// JobFlow — 仪表盘
import { escapeHtml, fmtDate, fmtDateTime, formatRelative } from '../lib/dom.js';
import { statusBadge } from '../lib/ui.js';

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function greetingByHour(hour) {
  if (hour < 12) return '上午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function todayLabel(now = new Date()) {
  return `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`;
}

function truncate(text, max = 30) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

const PROGRESS_STAGES = ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer'];

// 与 packages/analytics/funnel.mjs + mock-backend 的长期口径一致：
// 曾到达 = 当前阶段或任一 stage 事件曾到达该阶段（rejected 只按当前阶段计）
function everReached(app, stage) {
  if (!app) return false;
  if (stage === 'rejected') return app.stage === 'rejected';
  const idx = PROGRESS_STAGES.indexOf(stage);
  if (idx < 0) return false;
  let best = 0;
  if (PROGRESS_STAGES.includes(app.stage)) best = Math.max(best, PROGRESS_STAGES.indexOf(app.stage));
  for (const e of app.events || []) {
    if (e && e.type === 'stage' && PROGRESS_STAGES.includes(e.to)) {
      best = Math.max(best, PROGRESS_STAGES.indexOf(e.to));
    }
  }
  return best >= idx;
}

function collectUpcoming(apps, jobs) {
  const now = Date.now();
  const list = [];
  for (const app of apps || []) {
    const job = (jobs || []).find((j) => j.id === app.jobId) || null;
    for (const itv of app.interviews || []) {
      const raw = itv && itv.at ? String(itv.at) : '';
      const ts = raw ? new Date(raw).getTime() : NaN;
      const valid = raw && !Number.isNaN(ts);
      if (!valid || ts >= now) {
        list.push({
          app,
          job,
          round: (itv && itv.round) || '面试',
          at: raw,
          note: (itv && itv.note) || '',
          ts: valid ? ts : Number.POSITIVE_INFINITY,
        });
      }
    }
  }
  return list.sort((a, b) => a.ts - b.ts);
}

function buildRecentActivity(state) {
  const acts = [];
  const jobs = state.jobs || [];
  const jobName = (jobId) => {
    const job = jobs.find((j) => j.id === jobId);
    return job ? `${job.company || '岗位'} · ${job.title || ''}` : '岗位';
  };
  for (const app of state.applications || []) {
    for (const ev of app.events || []) {
      let text;
      if (ev.type === 'created') text = `创建投递：${jobName(app.jobId)}`;
      else if (ev.type === 'stage') text = `投递推进：${jobName(app.jobId)} → ${(ev.to === 'offer' ? 'Offer' : ev.to === 'rejected' ? '未通过' : ev.to === 'todo' ? '待投递' : ev.to === 'contacted' ? '已沟通' : ev.to === 'resume_sent' ? '已发简历' : ev.to === 'interviewing' ? '面试中' : ev.to || '更新')}`;
      else if (ev.type === 'interview') text = `新增面试安排：${jobName(app.jobId)}`;
      else text = `投递备注：${jobName(app.jobId)}`;
      acts.push({ at: ev.at || app.updatedAt || app.createdAt, icon: 'applications', text });
    }
  }
  for (const r of state.resumes || []) {
    acts.push({ at: r.updatedAt || r.createdAt, icon: 'resume', text: `更新简历版本「${r.name || '未命名简历'}」` });
  }
  for (const it of (state.interviews || []).filter((x) => x && x.mode !== 'practice')) {
    if (it.status === 'completed') {
      acts.push({ at: it.endedAt || it.startedAt, icon: 'interview', text: `完成模拟面试「${truncate(it.title || '模拟面试', 24)}」${it.report ? `（${it.report.overallScore} 分）` : ''}` });
    } else {
      acts.push({ at: it.startedAt, icon: 'interview', text: `开始模拟面试「${truncate(it.title || '模拟面试', 24)}」` });
    }
  }
  for (const r of state.reviews || []) {
    acts.push({ at: r.createdAt, icon: 'review', text: `完成面试复盘「${truncate(r.title || '面试复盘', 24)}」` });
  }
  return acts
    .filter((a) => a.at)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 6);
}

function statCard({ testid, label, value, sub, tone, icon, href }) {
  const inner = `
    <span class="stat-icon" aria-hidden="true">${icon}</span>
    <span class="stat-label">${escapeHtml(label)}</span>
    <strong class="stat-num" data-testid="${testid}">${Number(value) || 0}</strong>
    <span class="stat-sub">${escapeHtml(sub)}</span>`;
  return href
    ? `<a class="stat-card stat-${tone}" href="${href}">${inner}</a>`
    : `<div class="stat-card stat-${tone}">${inner}</div>`;
}

export default {
  id: 'dashboard',
  title: '仪表盘',
  icon: 'dashboard',
  async mount(container, ctx) {
    const { icons } = ctx;
    const state = ctx.getState() || {};
    const profile = state.profile || { basic: {}, items: [] };
    const jobs = state.jobs || [];
    const apps = state.applications || [];
    const interviews = state.interviews || [];
    const reviews = state.reviews || [];
    const resumes = state.resumes || [];
    const realInterviews = interviews.filter((i) => i && i.mode !== 'practice');
    const practiceInterviews = interviews.filter((i) => i && i.mode === 'practice');

    function interviewEntryHref({ jobId = '', applicationId = '', mode = '' } = {}) {
      const params = new URLSearchParams();
      if (jobId) params.set('jobId', String(jobId));
      if (applicationId) params.set('applicationId', String(applicationId));
      if (mode) params.set('mode', String(mode));
      params.set('from', 'dashboard');
      return `#/interview?${params.toString()}`;
    }

    const sortedJobs = jobs.slice().sort((a, b) =>
      String(b.createdAt || b.updatedAt || '').localeCompare(String(a.createdAt || a.updatedAt || ''))
    );
    const interviewingApp =
      apps
        .filter((a) => a && a.stage === 'interviewing')
        .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))[0] || null;
    const latestApp =
      apps
        .slice()
        .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))[0] || null;
    const primaryJobId =
      (interviewingApp && interviewingApp.jobId) || (latestApp && latestApp.jobId) || (sortedJobs[0] && sortedJobs[0].id) || '';
    const primaryApp =
      interviewingApp ||
      (latestApp && latestApp.jobId === primaryJobId ? latestApp : null) ||
      apps.find((a) => a && a.jobId === primaryJobId) ||
      null;
    const primaryInterviewHref = interviewEntryHref({
      jobId: primaryJobId,
      applicationId: primaryApp ? primaryApp.id : '',
    });

    const now = new Date();
    const greeting = greetingByHour(now.getHours());
    const name = (profile.basic && profile.basic.name) || '';
    const hello = name ? `${greeting}，${escapeHtml(name)}` : `${greeting}，欢迎使用 JobFlow`;

    const statSaved = jobs.length;
    const statContacted = apps.filter((a) => everReached(a, 'contacted')).length;
    const statSent = apps.filter((a) => everReached(a, 'resume_sent')).length;
    const statInterview = apps.filter((a) => everReached(a, 'interviewing')).length;
    const statOffer = apps.filter((a) => everReached(a, 'offer')).length;
    const currentOf = (stage) => apps.filter((a) => a.stage === stage).length;
    const highPriority = jobs.filter((j) => j.priority === 'high').length;

    /* ---------------- 今日待办 ---------------- */
    const todos = [];
    for (const job of jobs) {
      const app = apps.find((a) => a.jobId === job.id);
      const title = `${job.title || '岗位'}${job.company ? ` @ ${job.company}` : ''}`;
      if (!app) {
        todos.push({
          icon: icons.jobs,
          tag: '待投递',
          text: `推进已收藏岗位：${title}`,
          hint: '尚未创建投递记录，可先做匹配分析',
          href: `#/jobs?id=${encodeURIComponent(job.id)}`,
        });
      } else if (app.stage === 'todo') {
        todos.push({
          icon: icons.send,
          tag: '待投递',
          text: `投递或沟通：${title}`,
          hint: '阶段仍为「待投递」，推进后记得更新看板',
          href: '#/applications',
        });
      } else if (app.stage === 'contacted') {
        todos.push({
          icon: icons.resume,
          tag: '待跟进',
          text: `跟进并发送简历：${title}`,
          hint: '已沟通，建议发送前用定制简历突出匹配',
          href: '#/applications',
        });
      } else if (app.stage === 'resume_sent') {
        todos.push({
          icon: icons.clock,
          tag: '待跟进',
          text: `跟进简历反馈：${title}`,
          hint: '已发简历，可提前准备模拟面试',
          href: '#/applications',
        });
      } else if (app.stage === 'interviewing') {
        todos.push({
          icon: icons.interview,
          tag: '待准备',
          text: `准备面试：${title}`,
          hint: '先做一次模拟面试，再复盘真实面试',
          href: interviewEntryHref({ jobId: job.id, applicationId: app.id }),
          testid: 'dashboard-interview-entry-interview',
        });
      }
    }

    const upcoming = collectUpcoming(apps, jobs);
    for (const it of upcoming.slice(0, 2)) {
      const label = it.job ? `${it.job.company || '公司'} · ${it.job.title || '岗位'}` : '投递岗位';
      todos.push({
        icon: icons.calendar,
        tag: '待准备',
        text: `准备「${it.round}」：${label}`,
        hint: it.at ? fmtDateTime(it.at) : '面试时间待定',
        href: interviewEntryHref({
          jobId: (it.job && it.job.id) || (it.app && it.app.jobId) || '',
          applicationId: (it.app && it.app.id) || '',
        }),
        testid: 'dashboard-interview-entry-upcoming',
      });
    }

    const completedInterviews = realInterviews.filter((i) => i.status === 'completed');
    const practiceCompleted = practiceInterviews.filter((i) => i.status === 'completed');
    if (!completedInterviews.length) {
      todos.push({
        icon: icons.interview,
        tag: '待练习',
        text: '完成第一次模拟面试',
        hint: '约 15 分钟，结束后自动生成报告',
        href: primaryInterviewHref,
        testid: 'dashboard-interview-entry-first',
      });
    } else {
      const latest = completedInterviews.slice().sort((a, b) => String(b.endedAt || b.startedAt).localeCompare(String(a.endedAt || a.startedAt)))[0];
      const nextPractice = latest.report && Array.isArray(latest.report.nextPractice) ? latest.report.nextPractice[0] : '';
      todos.push({
        icon: icons.sparkles,
        tag: '待练习',
        text: nextPractice ? `练习薄弱项：${truncate(nextPractice, 30)}` : '根据最近一次面试报告再练一次',
        hint: latest.report ? `最近一次综合得分 ${latest.report.overallScore} 分` : '查看模拟面试报告',
        href: latest && latest.id
          ? `#/interview?id=${encodeURIComponent(latest.id)}${latest.jobId ? `&jobId=${encodeURIComponent(latest.jobId)}` : ''}&from=dashboard`
          : primaryInterviewHref,
        testid: 'dashboard-interview-entry-latest',
      });
    }
    if (!reviews.length) {
      todos.push({
        icon: icons.review,
        tag: '待复盘',
        text: '记录一次真实面试复盘',
        hint: '粘贴逐字稿即可获得逐题点评',
        href: '#/review',
      });
    }
    const shownTodos = todos.slice(0, 6);
    const hiddenTodoCount = Math.max(0, todos.length - shownTodos.length);

    const todosHtml = shownTodos.length
      ? `<ul class="todo-list">${shownTodos.map((t) => `
          <li class="todo-item">
            <a class="todo-link" href="${t.href}"${t.testid ? ` data-testid="${t.testid}"` : ''}>
              <span class="todo-icon" aria-hidden="true">${t.icon}</span>
              <span class="todo-main">
                <span class="todo-text">${escapeHtml(t.text)}</span>
                <span class="todo-hint">${escapeHtml(t.hint)}</span>
              </span>
              <span class="badge badge-warn todo-tag">${escapeHtml(t.tag)}</span>
            </a>
          </li>`).join('')}</ul>
          ${hiddenTodoCount ? `<p class="muted todo-more">还有 ${hiddenTodoCount} 项待办，可在岗位中心与投递看板继续处理</p>` : ''}`
      : `<div class="empty todo-empty">
          <div class="empty-icon" aria-hidden="true">${icons.check}</div>
          <p>今日暂无待办，节奏不错！</p>
          <p class="muted">可以去岗位中心看看新机会，或做一次模拟面试保持手感。</p>
        </div>`;

    /* ---------------- 即将到来的面试 ---------------- */
    const upcomingHtml = upcoming.length
      ? `<ul class="upcoming-list">${upcoming.slice(0, 3).map((it) => {
        const job = it.job;
        const when = it.at ? fmtDateTime(it.at) : '时间待定';
        const rel = it.at ? formatRelative(it.at) : '';
        return `
          <li class="upcoming-item">
            <div class="upcoming-date">
              <span class="upcoming-cal" aria-hidden="true">${icons.calendar}</span>
              <div>
                <strong>${escapeHtml(when)}</strong>
                ${rel ? `<span class="upcoming-rel">${escapeHtml(rel)}</span>` : ''}
              </div>
            </div>
            <div class="upcoming-main">
              <span class="upcoming-title">${escapeHtml(job ? `${job.company || '公司'} · ${job.title || '岗位'}` : '投递岗位')}</span>
              <span class="upcoming-meta">
                <span class="badge badge-primary">${escapeHtml(it.round)}</span>
                ${statusBadge(it.app.stage)}
                ${it.note ? `<span class="muted">${escapeHtml(it.note)}</span>` : ''}
              </span>
            </div>
            <div class="row">
              <a class="btn btn-ghost btn-sm" href="${escapeHtml(interviewEntryHref({ jobId: (job && job.id) || it.app.jobId || '', applicationId: it.app.id || '' }))}" data-testid="dashboard-interview-entry-upcoming-card">准备面试</a>
              <a class="btn btn-ghost btn-sm" href="#/applications">查看投递 ${icons.arrowRight}</a>
            </div>
          </li>`;
      }).join('')}</ul>`
      : `<div class="empty">
          <div class="empty-icon" aria-hidden="true">${icons.calendar}</div>
          <p>暂无即将到来的面试</p>
          <p class="muted">在投递看板为投递记录添加面试轮次后会显示在这里。</p>
          <a class="btn btn-ghost btn-sm" href="#/applications">前往投递看板</a>
        </div>`;

    /* ---------------- 最近岗位 ---------------- */
    const recentJobs = jobs.slice()
      .sort((a, b) => String(b.createdAt || b.updatedAt || '').localeCompare(String(a.createdAt || a.updatedAt || '')))
      .slice(0, 4);
    const recentJobsHtml = recentJobs.length
      ? `<ul class="recent-list">${recentJobs.map((job) => {
        const app = apps.find((a) => a.jobId === job.id);
        const score = job.analysis && job.analysis.score ? job.analysis.score : 0;
        return `
          <li class="recent-item">
            <a class="recent-link" href="#/jobs?id=${encodeURIComponent(job.id)}">
              <span class="recent-main">
                <span class="recent-title">${escapeHtml(job.title || '未命名岗位')}</span>
                <span class="recent-meta">${escapeHtml(job.company || '公司待补充')}${job.location ? ` · ${escapeHtml(job.location)}` : ''}${job.salary ? ` · ${escapeHtml(job.salary)}` : ''}</span>
              </span>
              <span class="recent-side">
                ${score ? `<span class="score-pill" title="匹配度">${score} 分</span>` : '<span class="badge badge-muted">未分析</span>'}
                ${app ? statusBadge(app.stage) : '<span class="badge badge-muted">未投递</span>'}
              </span>
            </a>
          </li>`;
      }).join('')}</ul>`
      : `<div class="empty">
          <div class="empty-icon" aria-hidden="true">${icons.jobs}</div>
          <p>还没有收藏岗位</p>
          <p class="muted">粘贴一段 JD，让 AI 帮你解析岗位关键词与匹配度。</p>
          <a class="btn btn-primary btn-sm" href="#/jobs">去添加岗位</a>
        </div>`;

    /* ---------------- 最近动态 ---------------- */
    const recentActs = buildRecentActivity(state);
    const actsHtml = recentActs.length
      ? `<ul class="activity-list">${recentActs.map((a) => `
          <li class="activity-item">
            <span class="activity-icon" aria-hidden="true">${icons[a.icon] || icons.info}</span>
            <span class="activity-text">${escapeHtml(a.text)}</span>
            <span class="activity-time muted" title="${escapeHtml(fmtDate(a.at, true))}">${escapeHtml(formatRelative(a.at))}</span>
          </li>`).join('')}</ul>`
      : `<div class="empty">
          <div class="empty-icon" aria-hidden="true">${icons.sparkles}</div>
          <p>暂无动态</p>
          <p class="muted">保存简历、添加岗位或完成模拟面试后，动态会显示在这里。</p>
        </div>`;

    /* ---------------- 新用户引导 ---------------- */
    const isNewUser = jobs.length === 0 && apps.length === 0 && resumes.length === 0;
    const onboardingHtml = isNewUser
      ? `<section class="card onboarding-card" data-testid="dashboard-onboarding">
          <div class="onboarding-head">
            <h3 class="section-title">三步开始你的求职工作台</h3>
            <p class="muted">本地优先 · 数据保存在本机 · 不填 Key 也能先用模拟 AI 体验完整流程</p>
          </div>
          <div class="onboarding-steps">
            <a class="onboarding-step" href="#/resume">
              <span class="step-no">1</span>
              <strong>先录入经历</strong>
              <p>手动填写经历库，或粘贴简历文本一键解析</p>
              <span class="step-go">去简历中心 ${icons.arrowRight}</span>
            </a>
            <a class="onboarding-step" href="#/jobs">
              <span class="step-no">2</span>
              <strong>添加岗位</strong>
              <p>粘贴 JD 解析关键词，查看匹配度分析</p>
              <span class="step-go">去岗位中心 ${icons.arrowRight}</span>
            </a>
            <a class="onboarding-step" href="${escapeHtml(primaryInterviewHref)}" data-testid="dashboard-interview-entry-onboarding">
              <span class="step-no">3</span>
              <strong>开始练习</strong>
              <p>来一场模拟面试，结束后获得逐题点评与报告</p>
              <span class="step-go">去模拟面试 ${icons.arrowRight}</span>
            </a>
          </div>
        </section>`
      : '';

    const practiceStatHtml = practiceInterviews.length
      ? statCard({ testid: 'stat-practice', label: '专项练习', value: practiceInterviews.length, sub: `已完成 ${practiceCompleted.length} 次 · 不计入真实进度`, tone: 'amber', icon: icons.sparkles, href: interviewEntryHref({ mode: 'practice' }) })
      : '';
    const statsHtml = `
      <section class="stat-grid" aria-label="求职数据概览">
        ${statCard({ testid: 'stat-saved', label: '收藏岗位', value: statSaved, sub: `高优先级 ${highPriority} 个 · 当前有效`, tone: 'peach', icon: icons.jobs, href: '#/jobs' })}
        ${statCard({ testid: 'stat-contacted', label: '已沟通（累计）', value: statContacted, sub: `当前已沟通 ${currentOf('contacted')} 个`, tone: 'amber', icon: icons.send, href: '#/applications' })}
        ${statCard({ testid: 'stat-sent', label: '已发简历（累计）', value: statSent, sub: `当前已发简历 ${currentOf('resume_sent')} 个`, tone: 'blue', icon: icons.resume, href: '#/applications' })}
        ${statCard({ testid: 'stat-interview', label: '面试邀请（累计）', value: statInterview, sub: `当前面试中 ${currentOf('interviewing')} 个`, tone: 'purple', icon: icons.interview, href: '#/applications' })}
        ${statCard({ testid: 'stat-offer', label: 'Offer（累计）', value: statOffer, sub: `当前 Offer ${currentOf('offer')} 个`, tone: 'green', icon: icons.target, href: '#/analytics' })}
        ${practiceStatHtml}
      </section>`;

    container.innerHTML = `
      <div class="view-page dashboard-view" data-testid="dashboard-view">
        <section class="welcome-hero">
          <div class="hero-copy">
            <p class="hero-eyebrow">${escapeHtml(todayLabel(now))}</p>
            <h2 class="hero-title">${hello}</h2>
            <p class="hero-sub">${statSaved || apps.length || completedInterviews.length
              ? `已收藏 ${statSaved} 个岗位 · 正在推进 ${apps.filter((a) => !['offer', 'rejected'].includes(a.stage)).length} 条投递 · 完成 ${completedInterviews.length} 次模拟面试${practiceCompleted.length ? ` · 专项练习 ${practiceCompleted.length} 次` : ''}`
              : '把简历、岗位、投递与面试练习放在一个工作台里，按节奏推进求职。'}</p>
          </div>
          <div class="hero-actions">
            <a class="btn btn-primary" href="${escapeHtml(primaryInterviewHref)}" data-testid="dashboard-practice-btn">${icons.play}<span>开始模拟面试</span></a>
            <a class="btn btn-ghost" href="#/resume">${icons.resume}<span>完善简历</span></a>
            <a class="btn btn-ghost" href="#/jobs">${icons.jobs}<span>添加岗位</span></a>
          </div>
        </section>

        ${statsHtml}
        ${onboardingHtml}

        <div class="dash-grid dash-grid-main">
          <section class="card dash-todos-card">
            <div class="card-head">
              <h3 class="section-title">今日待办</h3>
              <span class="badge badge-warn">${todos.length} 项</span>
            </div>
            <div class="dashboard-todos" data-testid="dashboard-todos">${todosHtml}</div>
          </section>

          <section class="card dash-upcoming-card">
            <div class="card-head">
              <h3 class="section-title">即将到来的面试</h3>
              <a class="link-more" href="#/applications">投递看板 ${icons.arrowRight}</a>
            </div>
            ${upcomingHtml}
          </section>
        </div>

        <div class="dash-grid">
          <section class="card">
            <div class="card-head">
              <h3 class="section-title">最近岗位</h3>
              <a class="link-more" href="#/jobs">全部岗位 ${icons.arrowRight}</a>
            </div>
            ${recentJobsHtml}
          </section>

          <section class="card">
            <div class="card-head">
              <h3 class="section-title">最近动态</h3>
            </div>
            ${actsHtml}
          </section>
        </div>
      </div>`;

    return undefined;
  },
  unmount() {},
};
