// 投递看板路由：投递记录 CRUD、阶段推进（含简历快照锁定）、面试轮次记录
import { HttpError, readJson } from '../http-utils.mjs';
import { STAGES, createId, nowIso } from '../../packages/shared/model.mjs';

const INTERVIEW_ADVANCE_FROM = ['todo', 'contacted', 'resume_sent'];

async function bodyOf(req) {
  const body = req && req.body;
  if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  if (!req || typeof req.on !== 'function') return {};
  const parsed = await readJson(req);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function pathParam(req, third, key) {
  if (req && req.params && typeof req.params === 'object' && req.params[key] !== undefined) return req.params[key];
  if (third && typeof third === 'object' && third[key] !== undefined) return third[key];
  return '';
}

function cleanStr(value, max = 400) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

function cloneJson(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function optionalResumeId(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new HttpError(400, 'VALIDATION_ERROR', 'resumeId 必须为字符串');
  return value.trim().slice(0, 120);
}

function lockSnapshot(resume, at) {
  const source = resume && resume.content && typeof resume.content === 'object' ? resume.content : {};
  return {
    resumeId: resume.id,
    name: cleanStr(resume.name, 200) || '未命名简历',
    content: cloneJson(source),
    lockedAt: at
  };
}

function emptyProgress() {
  return {
    resumeRequested: false,
    resumeRequestedAt: null,
    resumeSent: false,
    resumeSentAt: null,
    resumeReceived: false,
    resumeReceivedAt: null,
    interviewInvited: false,
    interviewInvitedAt: null,
    interviewAt: ''
  };
}

function normalizeStoredProgress(raw) {
  const base = emptyProgress();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  for (const key of ['resumeRequested', 'resumeSent', 'resumeReceived', 'interviewInvited']) {
    base[key] = raw[key] === true;
    const atKey = `${key}At`;
    base[atKey] = raw[atKey] === null || raw[atKey] === undefined ? null : cleanStr(raw[atKey], 60) || null;
  }
  base.interviewAt = cleanStr(raw.interviewAt, 80);
  return base;
}

function parseProgressInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'progress 必须为对象');
  }
  const out = {};
  for (const key of ['resumeRequested', 'resumeSent', 'resumeReceived', 'interviewInvited']) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== 'boolean') {
      throw new HttpError(400, 'VALIDATION_ERROR', `progress.${key} 必须为布尔值`);
    }
    out[key] = raw[key];
  }
  if (raw.interviewAt !== undefined) {
    if (raw.interviewAt !== null && typeof raw.interviewAt !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'progress.interviewAt 必须为字符串');
    }
    const value = cleanStr(raw.interviewAt, 80);
    if (value && Number.isNaN(Date.parse(value))) {
      throw new HttpError(400, 'INVALID_TIME', '面试时间格式无效，请使用 YYYY-MM-DDTHH:mm 或 ISO 时间');
    }
    out.interviewAt = value;
  }
  return out;
}

function createLock() {
  let tail = Promise.resolve();
  return function withLock(fn) {
    const run = tail.then(fn, fn);
    tail = run.then(
      () => {},
      () => {}
    );
    return run;
  };
}

export function register(router, ctx = {}) {
  const { store } = ctx;
  const withLock = createLock();

  async function loadApps() {
    const apps = await store.getSection('applications');
    return Array.isArray(apps) ? apps : [];
  }

  async function loadResumes() {
    const resumes = await store.getSection('resumes');
    return Array.isArray(resumes) ? resumes : [];
  }

  async function findResumeOrThrow(resumeId) {
    const resumes = await loadResumes();
    const resume = resumes.find((item) => item && item.id === resumeId);
    if (!resume) throw new HttpError(404, 'RESUME_NOT_FOUND', '简历不存在或已被删除');
    return resume;
  }

  function findAppOrThrow(apps, id) {
    const index = apps.findIndex((app) => app && app.id === id);
    if (index < 0) throw new HttpError(404, 'APPLICATION_NOT_FOUND', '投递记录不存在或已被删除');
    return index;
  }

  // 投递列表
  router.add('GET', '/api/applications', async () => {
    const applications = await loadApps();
    return { applications };
  });

  // 新建投递：同一岗位唯一；默认 stage=todo；直接进入 resume_sent 需绑定简历并锁定快照
  router.add('POST', '/api/applications', async (req, res, third) => {
    const body = await bodyOf(req);
    const jobId = cleanStr(body.jobId, 120);
    if (!jobId) throw new HttpError(400, 'JOB_ID_REQUIRED', '缺少岗位 ID（jobId）');
    const stageInput = body.stage === undefined || body.stage === null || body.stage === '' ? 'todo' : body.stage;
    if (typeof stageInput !== 'string' || !STAGES.includes(stageInput)) {
      throw new HttpError(400, 'INVALID_STAGE', '无效的投递阶段');
    }
    const resumeIdInput = optionalResumeId(body.resumeId);
    if ('notes' in body && body.notes !== null && body.notes !== undefined && typeof body.notes !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', '备注必须为字符串');
    }
    const notes = cleanStr(body.notes, 4000);

    return withLock(async () => {
      const jobsSection = await store.getSection('jobs');
      const jobList = Array.isArray(jobsSection) ? jobsSection : [];
      if (!jobList.some((job) => job && job.id === jobId)) {
        throw new HttpError(404, 'JOB_NOT_FOUND', '岗位不存在或已被删除');
      }
      const apps = await loadApps();
      if (apps.some((app) => app && app.jobId === jobId)) {
        throw new HttpError(409, 'APPLICATION_EXISTS', '该岗位已存在投递记录，请直接推进已有投递的阶段');
      }

      let resume = null;
      if (resumeIdInput) {
        resume = await findResumeOrThrow(resumeIdInput);
      }
      const at = nowIso();
      let resumeSnapshot = null;
      if (stageInput === 'resume_sent') {
        if (!resume) {
          throw new HttpError(400, 'RESUME_REQUIRED', '进入「已发简历」前需要先绑定一份简历');
        }
        resumeSnapshot = lockSnapshot(resume, at);
      }

      const application = {
        id: createId('app'),
        jobId,
        stage: stageInput,
        resumeId: resume ? resume.id : null,
        resumeSnapshot,
        notes,
        events: [{ id: createId('evt'), type: 'created', from: '', to: stageInput, at, note: '' }],
        interviews: [],
        createdAt: at,
        updatedAt: at
      };
      apps.push(application);
      await store.setSection('applications', apps);
      return { application };
    });
  });

  // 修改投递备注
  router.add('PUT', '/api/applications/:id', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    return withLock(async () => {
      const apps = await loadApps();
      const index = findAppOrThrow(apps, id);
      const next = cloneJson(apps[index]);
      if ('notes' in body) {
        if (body.notes !== null && body.notes !== undefined && typeof body.notes !== 'string') {
          throw new HttpError(400, 'VALIDATION_ERROR', '备注必须为字符串');
        }
        next.notes = cleanStr(body.notes, 4000);
      }
      next.updatedAt = nowIso();
      apps[index] = next;
      await store.setSection('applications', apps);
      return { application: next };
    });
  });

  // 推进阶段：同阶段幂等；进入 resume_sent 锁定简历快照；允许回退/撤销与 rejected 后重新推进
  router.add('POST', '/api/applications/:id/stage', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    if (typeof body.stage !== 'string' || !STAGES.includes(body.stage)) {
      throw new HttpError(400, 'INVALID_STAGE', '无效的投递阶段');
    }
    const stage = body.stage;
    const resumeIdInput = optionalResumeId(body.resumeId);
    if ('note' in body && body.note !== null && body.note !== undefined && typeof body.note !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', '备注必须为字符串');
    }
    const note = cleanStr(body.note, 1000);
    let at = nowIso();
    if (body.at !== undefined && body.at !== null && body.at !== '') {
      if (typeof body.at !== 'string' || Number.isNaN(Date.parse(body.at))) {
        throw new HttpError(400, 'INVALID_TIME', '时间格式无效，请使用 ISO 时间字符串');
      }
      at = body.at.trim();
    }

    return withLock(async () => {
      const apps = await loadApps();
      const index = findAppOrThrow(apps, id);
      const current = apps[index];

      // 同阶段幂等：不新增事件、不修改 updatedAt
      if (current.stage === stage) {
        return { application: current };
      }

      let loadedResume = null;
      if (resumeIdInput) {
        loadedResume = await findResumeOrThrow(resumeIdInput);
      }

      const next = cloneJson(current);
      if (!Array.isArray(next.events)) next.events = [];
      if (!Array.isArray(next.interviews)) next.interviews = [];
      let effectiveResumeId = typeof next.resumeId === 'string' ? next.resumeId.trim() : '';
      if (loadedResume) {
        effectiveResumeId = loadedResume.id;
        next.resumeId = loadedResume.id;
      }

      if (stage === 'resume_sent') {
        if (!effectiveResumeId) {
          throw new HttpError(400, 'RESUME_REQUIRED', '进入「已发简历」前需要先绑定一份简历');
        }
        const existing = next.resumeSnapshot && typeof next.resumeSnapshot === 'object' ? next.resumeSnapshot : null;
        const canKeepSnapshot =
          existing &&
          existing.resumeId === effectiveResumeId &&
          existing.content &&
          typeof existing.content === 'object' &&
          !Array.isArray(existing.content);
        next.resumeId = effectiveResumeId;
        if (!canKeepSnapshot) {
          const resume = loadedResume || (await findResumeOrThrow(effectiveResumeId));
          next.resumeSnapshot = lockSnapshot(resume, at);
        }
      }

      next.events.push({
        id: createId('evt'),
        type: 'stage',
        from: current.stage || '',
        to: stage,
        at,
        note
      });
      next.stage = stage;
      next.updatedAt = nowIso();
      apps[index] = next;
      await store.setSection('applications', apps);
      return { application: next };
    });
  });

  // 添加面试轮次：todo/contacted/resume_sent 自动推进到 interviewing；interviewing/offer 保持当前阶段
  router.add('POST', '/api/applications/:id/interviews', async (req, res, third) => {
    const body = await bodyOf(req);
    const id = pathParam(req, third, 'id');
    if (typeof body.round !== 'string' || !body.round.trim()) {
      throw new HttpError(400, 'ROUND_REQUIRED', '请填写面试轮次');
    }
    const round = body.round.trim().slice(0, 60);
    if (typeof body.at !== 'string' || !body.at.trim()) {
      throw new HttpError(400, 'AT_REQUIRED', '请填写面试时间（字符串）');
    }
    const interviewAt = body.at.trim().slice(0, 80);
    if ('note' in body && body.note !== null && body.note !== undefined && typeof body.note !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', '备注必须为字符串');
    }
    const note = cleanStr(body.note, 1000);

    return withLock(async () => {
      const apps = await loadApps();
      const index = findAppOrThrow(apps, id);
      const current = apps[index];
      const next = cloneJson(current);
      if (!Array.isArray(next.events)) next.events = [];
      if (!Array.isArray(next.interviews)) next.interviews = [];

      const now = nowIso();
      next.interviews.push({ id: createId('itv'), round, at: interviewAt, note });

      const prevStage = next.stage || 'todo';
      if (INTERVIEW_ADVANCE_FROM.includes(prevStage)) {
        next.stage = 'interviewing';
        next.events.push({
          id: createId('evt'),
          type: 'stage',
          from: prevStage,
          to: 'interviewing',
          at: now,
          note: `添加面试轮次：${round}`
        });
      }
      next.events.push({
        id: createId('evt'),
        type: 'interview',
        from: prevStage,
        to: next.stage,
        at: now,
        note: `${round} · ${interviewAt}${note ? ` · ${note}` : ''}`
      });
      next.updatedAt = now;
      apps[index] = next;
      await store.setSection('applications', apps);
      return { application: next };
    });
  });

  // 浏览器插件求职进度：按岗位汇总记录（对方索要简历 / 已发简历 / 对方确认收到 / 收到面试邀请及时间）。
  // 仅在用户主动记录时调用；不触发任何模型，不自动发送消息或投递；阶段只做用户驱动的向前同步。
  router.add('POST', '/api/applications/progress', async (req, res, third) => {
    const body = await bodyOf(req);
    const jobId = cleanStr(body.jobId, 120);
    if (!jobId) throw new HttpError(400, 'JOB_ID_REQUIRED', '缺少岗位 ID（jobId）');
    const input = parseProgressInput(body.progress);
    const resumeIdInput = optionalResumeId(body.resumeId);

    return withLock(async () => {
      const jobsSection = await store.getSection('jobs');
      const jobList = Array.isArray(jobsSection) ? jobsSection : [];
      if (!jobList.some((job) => job && job.id === jobId)) {
        throw new HttpError(404, 'JOB_NOT_FOUND', '岗位不存在或已被删除');
      }
      let resume = null;
      if (resumeIdInput) resume = await findResumeOrThrow(resumeIdInput);

      const apps = await loadApps();
      let index = apps.findIndex((app) => app && app.jobId === jobId);
      const now = nowIso();
      let app;
      if (index < 0) {
        app = {
          id: createId('app'),
          jobId,
          stage: 'todo',
          resumeId: resume ? resume.id : null,
          resumeSnapshot: null,
          notes: '',
          events: [{
            id: createId('evt'),
            type: 'created',
            from: '',
            to: 'todo',
            at: now,
            note: '浏览器插件记录求职进度'
          }],
          interviews: [],
          progress: emptyProgress(),
          createdAt: now,
          updatedAt: now
        };
        apps.push(app);
        index = apps.length - 1;
      } else {
        app = cloneJson(apps[index]);
        if (!Array.isArray(app.events)) app.events = [];
        if (!Array.isArray(app.interviews)) app.interviews = [];
      }
      if (!STAGES.includes(app.stage)) app.stage = 'todo';
      if (!app.createdAt) app.createdAt = now;

      const prev = normalizeStoredProgress(app.progress);
      const nextProgress = { ...prev };
      for (const key of ['resumeRequested', 'resumeSent', 'resumeReceived', 'interviewInvited']) {
        const value = Object.prototype.hasOwnProperty.call(input, key) ? input[key] : Boolean(prev[key]);
        const atKey = `${key}At`;
        if (value) nextProgress[atKey] = prev[key] && prev[atKey] ? prev[atKey] : now;
        else nextProgress[atKey] = null;
        nextProgress[key] = value;
      }
      nextProgress.interviewAt = Object.prototype.hasOwnProperty.call(input, 'interviewAt')
        ? (input.interviewAt || '')
        : (prev.interviewAt || '');

      // 简历绑定：优先使用插件当前选择的简历；已锁定的发送快照保持不变
      let effectiveResume = resume;
      if (!effectiveResume && app.resumeId) {
        const resumes = await loadResumes();
        effectiveResume = resumes.find((item) => item && item.id === app.resumeId) || null;
      }
      if (resume && (!app.resumeSnapshot || !prev.resumeSent)) {
        if (!app.resumeSnapshot) app.resumeId = resume.id;
      }
      // 阶段镜像严格对应用户勾选：只有勾选「已发简历」才会锁定快照并推进到 resume_sent；
      // 单独勾选「对方确认收到」只记录进度与事件，不替用户自动标记为已发/已投。
      const needsSent = nextProgress.resumeSent;
      if (needsSent && !app.resumeSnapshot && (resume || effectiveResume)) {
        const lockTarget = resume || effectiveResume;
        app.resumeId = lockTarget.id;
        app.resumeSnapshot = lockSnapshot(lockTarget, now);
      }

      const stageOrder = ['todo', 'contacted', 'resume_sent', 'interviewing', 'offer', 'rejected'];
      const advanceTo = (target, note) => {
        if (app.stage === 'offer' || app.stage === 'rejected') return;
        const currentIdx = stageOrder.indexOf(app.stage);
        const targetIdx = stageOrder.indexOf(target);
        if (targetIdx < 0 || currentIdx < 0 || targetIdx <= currentIdx) return;
        app.events.push({
          id: createId('evt'),
          type: 'stage',
          from: app.stage,
          to: target,
          at: now,
          note
        });
        app.stage = target;
      };

      if (nextProgress.resumeRequested) advanceTo('contacted', '浏览器插件记录：对方索要简历');
      const canAdvanceSent = Boolean(app.resumeSnapshot || resume || effectiveResume);
      if (needsSent && canAdvanceSent) {
        advanceTo('resume_sent', nextProgress.resumeSent ? '浏览器插件记录：已发简历' : '浏览器插件记录：对方确认收到简历');
      }
      if (nextProgress.resumeReceived && !prev.resumeReceived) {
        app.events.push({
          id: createId('evt'),
          type: 'note',
          from: app.stage,
          to: app.stage,
          at: now,
          note: '浏览器插件记录：对方确认收到简历'
        });
      }

      const existingInterviewIndex = app.interviews.findIndex(
        (item) => item && item.source === 'extension' && item.round === '面试邀请'
      );
      if (nextProgress.interviewInvited) {
        const stageBeforeInterview = app.stage;
        advanceTo('interviewing', '浏览器插件记录：收到面试邀请');
        if (nextProgress.interviewAt) {
          if (existingInterviewIndex >= 0) {
            app.interviews[existingInterviewIndex] = {
              ...app.interviews[existingInterviewIndex],
              at: nextProgress.interviewAt
            };
          } else {
            app.interviews.push({
              id: createId('itv'),
              round: '面试邀请',
              at: nextProgress.interviewAt,
              note: '浏览器插件记录',
              source: 'extension'
            });
            app.events.push({
              id: createId('evt'),
              type: 'interview',
              from: stageBeforeInterview,
              to: app.stage,
              at: now,
              note: `面试邀请 · ${nextProgress.interviewAt}`
            });
          }
        } else if (existingInterviewIndex >= 0) {
          app.interviews.splice(existingInterviewIndex, 1);
        }
      } else if (existingInterviewIndex >= 0) {
        app.interviews.splice(existingInterviewIndex, 1);
      }

      app.progress = nextProgress;
      app.updatedAt = now;
      apps[index] = app;
      await store.setSection('applications', apps);
      return { application: app };
    });
  });

  // 删除投递
  router.add('DELETE', '/api/applications/:id', async (req, res, third) => {
    const id = pathParam(req, third, 'id');
    return withLock(async () => {
      const apps = await loadApps();
      const index = findAppOrThrow(apps, id);
      apps.splice(index, 1);
      await store.setSection('applications', apps);
      return { ok: true };
    });
  });
}

export default { register };
