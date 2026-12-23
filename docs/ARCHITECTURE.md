# JobFlow 架构说明

JobFlow 采用 **Web First + 本地优先** 架构：前端零构建（原生 ES Modules + 原生 CSS），后端是只监听 `127.0.0.1` 的轻量 Node.js 服务，数据以 JSON 文件保存在本机；同一份前端代码既可作为本地工作台连接后端，也可在 GitHub Pages 上用浏览器内模拟后端运行静态演示站。

---

## 1. 目录结构

```text
JobFlow/
├── server/                      # 本机 Node 服务（无框架，基于 node:http）
│   ├── index.mjs                # createApp({dataDir, env, fetchImpl})、静态文件与直接启动入口
│   ├── http-utils.mjs           # 迷你路由器、JSON 读写、统一错误响应、请求体 10MB 限制
│   ├── store.mjs                # 分区 JSON 存储（原子写入）、settings 读写、导出/导入
│   ├── ai.mjs                   # 基于 store 创建 AI 客户端（live / mock）
│   ├── parsers.mjs              # txt / md / docx（mammoth）/ pdf（pdfjs-dist）文本提取与图片简历识别
│   └── routes/                  # 路由模块，统一 export function register(router, ctx)
│       ├── index.mjs            # 汇总注册全部路由
│       ├── settings.mjs         # GET/PUT /api/settings、连接测试
│       ├── profile.mjs          # PUT /api/profile
│       ├── resumes.mjs          # 简历导入、结构化、优化、CRUD
│       ├── data.mjs             # 导出/导入备份
│       ├── jobs.mjs             # 岗位解析、岗位截图识别、CRUD、匹配分析、定制简历、话术
│       ├── applications.mjs     # 投递 CRUD、阶段推进、快照锁定、面试轮次
│       ├── analytics.mjs        # 求职统计与周报
│       ├── interviews.mjs       # 模拟面试会话、作答、反问、结束、复练
│       └── reviews.mjs          # 真实面试复盘
├── packages/                    # 纯 JS 领域模块（前后端均可复用/单测）
│   ├── shared/model.mjs         # schemaVersion=2、STAGES、createId、normalizeProfile、validateImportData
│   ├── ai/
│   │   ├── client.mjs           # OpenAI 兼容 chat/completions 客户端 + mock 分发 + JSON 宽松解析
│   │   └── mock/                # 确定性中文模拟实现
│   │       ├── index.mjs        # mockRespond(task, payload)
│   │       ├── resume.mjs       # resume.structure / optimize / tailor
│   │       ├── jobs.mjs         # job.parse / analyze / greeting、analytics.weekly
│   │       └── interview.mjs    # interview.start / evaluate / next / reverse / report、review.extract / analyze
│   ├── resume/                  # 简历规则、事实约束校验、优化/定制兜底、图片简历视觉解析提示词与错误摘要
│   ├── jobs/                    # JD 解析、岗位截图视觉提示词/字段清洗、匹配分析、定制简历、话术
│   ├── interview/               # 面试引擎（出题、评估、报告聚合、复练）
│   ├── knowledge/               # 面试题库与知识点
│   └── analytics/               # 漏斗 ever/current、方向/简历版本/面试统计、周报
├── web/                         # 零构建前端（原生 ES Modules）
│   ├── index.html               # 外壳，相对路径加载 CSS 与 app.js
│   ├── app.js                   # hash 路由、侧栏、模式横幅、视图挂载
│   ├── styles.css               # 暖桃色系变量、布局、通用组件与打印样式
│   ├── assets/
│   │   └── profile-photo.svg    # 默认证件照占位剪影
│   ├── lib/
│   │   ├── dom.js               # $、$$、escapeHtml、el、日期格式化
│   │   ├── ui.js                # toast、modal、confirmDialog、icons（内联 SVG）、spinner
│   │   ├── store.js             # 全局状态、api()、refresh()、navigate()、演示模式检测
│   │   ├── resume-layout.js     # 证件照校验、layout 规范化、旧版空格规范化与 [[重点]] 标记
│   │   └── mock-backend.js      # 演示模式浏览器内模拟后端（localStorage 持久化）
│   └── views/                   # 8 个视图 + 对应 CSS
│       ├── dashboard.js
│       ├── resume.js / resume.css # 简历中心：证件照、排版设置、旧版 A4 预览与打印
│       ├── jobs.js / jobs.css
│       ├── applications.js / applications.css
│       ├── interview.js / interview.css
│       ├── review.js / review.css
│       ├── analytics.js / analytics.css
│       └── settings.js
├── examples/demo-data.json      # 纯虚构演示数据集（演示站与本地示例使用）
├── docs/                        # 文档 + 由 build:demo 生成的演示静态站（不手改构建产物）
├── apps/extension/              # 可选的 Chrome MV3 岗位采集扩展 v2.1（零构建，可配置工作台地址）
├── scripts/
│   ├── start.mjs                # 启动脚本（依赖检查、启动服务、自动开浏览器）
│   ├── build-demo.mjs           # 构建 docs/ 静态演示站
│   ├── release-check.mjs        # 发布前敏感信息与必需产物检查
│   └── clean-install-test.mjs   # 干净安装冒烟测试
├── tests/
│   ├── unit/                    # 单元测试（node:test）
│   ├── api/                     # HTTP API 测试（临时数据目录 + mock AI）
│   └── e2e/                     # 浏览器端到端测试（playwright-core + 本机 Chrome）
├── .github/workflows/           # ci.yml、pages.yml、e2e.yml
├── package.json / package-lock.json
└── README.md / LICENSE / .env.example / Dockerfile / docker-compose.yml
```

---

## 2. 数据模型（schemaVersion: 2）

所有数据保存在 `data/`（可用 `JOBFLOW_DATA_DIR` 覆盖）下的独立 JSON 文件：`profile.json`、`resumes.json`、`jobs.json`、`applications.json`、`interviews.json`、`reviews.json`、`settings.json`。写入采用「临时文件 + rename」原子替换；`settings.json` 权限为 `0600`。ID 由 `createId(prefix)` 生成，时间为 ISO 字符串。

| 实体 | 关键字段 | 说明 |
|---|---|---|
| **Profile** | `basic{name,title,email,phone,location,summary,photo}`、`layout{fontSize,lineHeight,marginMm}`、`skills[]`、`items[]` | `basic.photo` 为证件照 data URL（仅接受 `data:image/(png\|jpeg\|jpg\|webp);base64,...` 且长度 ≤ 600000 字符，非法/超长值会被清空；移除时前端显式提交空串）；`layout` 默认 `{fontSize:9.5, lineHeight:1.35, marginMm:10}`（字号 9–13、行距 1–1.8、页边距 8–25，越界钳制）；经历条目 `type` 为 `education / experience / project`，含 `title, org, role, start, end, bullets[], tags[]` |
| **Resume** | `id, name, kind(master/tailored/optimized), jobId, content(Profile), changes[], note, createdAt, updatedAt` | `changes` 记录优化/定制前后的修改与原因；`tailored` 绑定岗位，`optimized` 为保守/策略优化版 |
| **Job** | `id, title, company, location, salary, jdText, url, source, priority, parsed{keywords,responsibilities,requirements,skills}, analysis, tailoredResumeId, greeting, createdAt, updatedAt` | `analysis` 为 `{score,matched,gaps,suggestions,summary,updatedAt}`；`greeting` 为 `{text,tips,updatedAt}` |
| **Application** | `id, jobId, stage, resumeId, resumeSnapshot, notes, events[], interviews[], createdAt, updatedAt` | `stage ∈ todo/contacted/resume_sent/interviewing/offer/rejected`；进入 `resume_sent` 时锁定 `resumeSnapshot`（简历内容深拷贝，不可变）；`events` 记录 `created/stage/interview/note` |
| **Interview** | `id, jobId, resumeId, resumeSnapshot, title, style, round, durationMin, status, questions[], currentIndex, startedAt, endedAt, report, source` | 题目含 `answer/askedAt/answeredAt/evaluation`；`evaluation` 为 `{score, dimensions{content,structure,evidence,depth,clarity}, feedback, strengths, improvements, improvedAnswer, quotedPhrase}`；`report` 为总分、五维平均、优劣势与复练建议 |
| **Review** | `id, title, company, role, at, transcript, extracted[], analysis, createdAt` | `extracted` 为 `{question, answer, topic}`；`analysis` 含 `overallScore/dimensions/items/summary/strengths/weaknesses/suggestions` |
| **Settings** | 磁盘 `{provider, apiKey, baseUrl, textModel, visionModel, audioModel}` | 对外只返回 `publicSettings`：`provider, baseUrl, textModel, visionModel, audioModel, hasKey, mode('live'|'mock'), apiKeyMask`，绝不返回 Key 明文 |

### 关键业务规则

- **证件照与版式（photo / layout）**：`PUT /api/profile`、`POST/PUT /api/resumes`、简历 optimize/tailor、投递与面试快照、数据导出/导入均保留 `basic.photo` 与 `layout`；AI 请求前会剥离头像 data URL，返回时恢复源 `photo/layout`，模型不会收到或改写证件照与版式；新版本/优化版/定制版缺 photo/layout 时回退源资料。
- **演示模式一致性**：`web/lib/mock-backend.js` 的 `normalizeProfile`、`emptyProfile`、`resume.optimize`、`resume.tailor`、导出/导入与内置种子数据同样保留/补齐 `photo` 与 `layout`；演示站上传头像写入 `localStorage['jobflow-demo-v2']`，刷新保留、设置页重置恢复示例头像。
- **投递快照**：`POST /api/applications/:id/stage` 推进到 `resume_sent` 时读取当时的简历并深拷贝为 `resumeSnapshot`；之后修改原简历不影响快照。若没有可用 `resumeId`，返回 400 `RESUME_REQUIRED`。重复提交同一 stage 幂等。
- **面试轮次**：`POST /api/applications/:id/interviews` 在当前阶段为 `todo/contacted/resume_sent` 时自动推进到 `interviewing` 并记录 stage 事件。
- **漏斗口径**：`ever` 按「曾到达该阶段」去重（`offer` 视为到达过 `interviewing`；`rejected` 只统计当前为 rejected）；`current` 只按当前阶段分桶。
- **模拟面试出题依据优先级**：该岗位投递记录的 `resumeSnapshot` → 请求指定的 `resumeId` 当时内容（创建时快照） → 当前 `profile`。不会用修改后的其他版本替代快照。
- **评分规则**：每次 `POST /api/interviews/:id/answer` 评估当前题并可选追问/生成下一题；未作答题目不计分；`finish` 只聚合已作答题；一题未答返回 400 `NO_ANSWERS`；`retry` 复用配置并以 `report.nextPractice[0]` 或最低分题开场。

---

## 3. AI 层与 mock

- 入口：`server/ai.mjs` → `packages/ai/client.mjs` 的 `createAI({ store, env, fetchImpl })`，返回 `{ getStatus(), chat({ task, payload, system, user, json }), testConnection() }`。
- **live 模式**（存在 API Key）：`POST ${baseUrl}/chat/completions`，`Authorization: Bearer <apiKey>`，`model: textModel`，解析模型返回中的 JSON（容忍 ```json 围栏与前后杂文字）；HTTP 错误、超时、解析失败抛出 `AIError { code, message, status }`，错误信息不会泄露 Key。
- **mock 模式**（无 Key）：调用 `packages/ai/mock/index.mjs` 的 `mockRespond(task, payload)`，忽略 system/user，返回确定性中文结果（同输入同输出、与输入相关、含具体数字与引用原话），相关响应/实体带 `source: 'mock'` 标记。
- 支持的 AI 任务：

| task | payload | result |
|---|---|---|
| `resume.structure` | `{ text }` | `{ profile }` |
| `resume.optimize` | `{ profile, mode, job? }` | `{ name, content, changes[] }` |
| `resume.tailor` | `{ profile, job, mode }` | `{ name, content, changes[] }` |
| `resume.vision` | `{ filename }`（多模态图片简历，system/user 由路由构造） | `{ profile }` |
| `job.parse` | `{ text }` | `{ fields{title,company,location,salary,keywords,responsibilities,requirements,skills} }` |
| `job.vision` | `{ filename }`（多模态岗位截图，system/user 由路由构造） | `{ fields{title,company,location,salary,jdText,keywords,responsibilities,requirements,skills} }` |
| `job.analyze` | `{ job, profile }` | `{ analysis }` |
| `job.greeting` | `{ job, profile }` | `{ text, tips }` |
| `analytics.weekly` | `{ stats }` | `{ summary, suggestions }` |
| `interview.start` | `{ job, resume, style, round, durationMin, count, knowledge }` | `{ questions[{text,kind}] }` |
| `interview.evaluate` | `{ job, resume, style, question, answer, history }` | `{ evaluation, followUp }` |
| `interview.next` | `{ job, resume, style, question, answer, history, askedCount, planned }` | `{ question }` |
| `interview.reverse` | `{ job, question, history }` | `{ answer }` |
| `interview.report` | `{ job, resume, style, questions }` | `{ report }` |
| `review.extract` | `{ transcript }` | `{ items[{question,answer,topic}] }` |
| `review.analyze` | `{ items, job? }` | `{ analysis }` |

mock 实现按领域拆分在 `packages/ai/mock/resume.mjs`、`jobs.mjs`、`interview.mjs` 中，由 `index.mjs` 合并导出 `handlers`。自动化测试全程 mock，不访问真实付费接口。

- **视觉任务限制**：`resume.vision`（图片简历）与 `job.vision`（岗位截图）仅在 live 模式且配置了视觉模型（`visionModel`，如 `qwen-vl-plus`）时调用多模态 `chat/completions`（中文提示词 + `image_url` data URL）；mock 模式或缺少视觉能力时直接返回 400 `VISION_REQUIRED` 中文提示，不调用模型。图片仅在本机内存中处理、不落盘；错误摘要会脱敏 Key；提示词与字段清洗位于 `packages/resume/vision.mjs` 与 `packages/jobs/vision.mjs`。

---

## 4. HTTP API 列表

服务仅监听 `127.0.0.1:${PORT || 4173}`，请求与响应为 `application/json; charset=utf-8`，请求体上限 10MB，错误统一为非 2xx + `{ error: { code, message } }`；成功响应顶层直接给出资源字段。未知 `/api/*` 返回 404 JSON，非 API 未知路由回退 `web/index.html`，静态资源禁止路径穿越。

| 方法与路径 | 请求体 | 成功响应 |
|---|---|---|
| `GET /api/health` | — | `{ ok:true, version, ai }` |
| `GET /api/state` | — | `{ profile, resumes, jobs, applications, interviews, reviews, settings, ai }` |
| `GET /api/settings` | — | `publicSettings` |
| `PUT /api/settings` | `{ apiKey?, clearKey?, provider?, baseUrl?, textModel?, visionModel?, audioModel? }` | `publicSettings` |
| `POST /api/settings/test` | `{}` | `{ ok:true, text:{ok,message}, vision:{ok,message}, audio:{ok,message} }` |
| `PUT /api/profile` | `{ profile }` | `{ profile }` |
| `POST /api/resumes/import` | `{ filename, text?, base64? }`（文本/文档：.txt/.md/.json/.docx/.pdf；图片简历：.png/.jpg/.jpeg/.webp/.gif 或 `data:image/...` base64） | 文本/文档：`{ filename, text, chars }`；图片简历（live 模式 + 视觉模型）：`{ filename, kind:'image', text, chars, profile }`；图片未配置视觉模型返回 400 `VISION_REQUIRED` |
| `POST /api/resumes/structure` | `{ text }` | `{ profile, source }` |
| `POST /api/resumes/optimize` | `{ profile, mode, jobId? }` | `{ name, content, changes }` |
| `GET /api/resumes` | — | `{ resumes }` |
| `POST /api/resumes` | `{ name, kind, content, jobId?, note? }` | `{ resume }` |
| `PUT /api/resumes/:id` | `{ name?, content?, note? }` | `{ resume }` |
| `DELETE /api/resumes/:id` | — | `{ ok:true }` |
| `POST /api/jobs/parse` | `{ text }` | `{ fields }` |
| `POST /api/jobs/parse-image` | `{ filename, base64 }`（岗位截图：.png/.jpg/.jpeg/.webp/.gif 或 `data:image/...` base64） | `{ fields }`；仅 live 模式 + 视觉模型可用，否则返回 400 `VISION_REQUIRED` 中文提示；非图片格式返回 400 `UNSUPPORTED_FILE` |
| `GET /api/jobs` | — | `{ jobs }` |
| `POST /api/jobs` | `{ jdText, title?, company?, location?, salary?, url?, source?, parsed? }`（`source` 可为 `manual`/`paste`/`extension`/`demo`，扩展采集使用 `extension`；`parsed` 可覆盖手工修正后的解析字段） | `{ job }` |
| `PUT /api/jobs/:id` | `{ title?, company?, location?, salary?, jdText?, url?, priority?, notes? }` | `{ job }` |
| `DELETE /api/jobs/:id` | — | `{ ok:true }` |
| `POST /api/jobs/:id/analyze` | `{ resumeId? }` | `{ analysis }` |
| `POST /api/jobs/:id/tailor` | `{ mode?, resumeId? }` | `{ resume }` |
| `POST /api/jobs/:id/greeting` | `{ resumeId? }` | `{ greeting, job }` |
| `GET /api/applications` | — | `{ applications }` |
| `POST /api/applications` | `{ jobId, stage?, resumeId?, notes? }` | `{ application }` |
| `PUT /api/applications/:id` | `{ notes? }` | `{ application }` |
| `POST /api/applications/:id/stage` | `{ stage, resumeId?, note?, at? }` | `{ application }` |
| `POST /api/applications/:id/interviews` | `{ round, at, note? }` | `{ application }` |
| `DELETE /api/applications/:id` | — | `{ ok:true }` |
| `GET /api/analytics` | — | `{ funnel, totals, directions, resumeVersions, greetings, interview, weekly, sample }` |
| `GET /api/interviews` | — | `{ interviews }` |
| `POST /api/interviews` | `{ jobId?, resumeId?, style?, round?, durationMin? }` | `{ interview }` |
| `GET /api/interviews/:id` | — | `{ interview }` |
| `POST /api/interviews/:id/answer` | `{ answer, questionId? }` | `{ interview, evaluation, nextQuestion }` |
| `POST /api/interviews/:id/reverse` | `{ question }` | `{ answer }` |
| `POST /api/interviews/:id/finish` | `{}` | `{ interview }` |
| `POST /api/interviews/:id/retry` | `{}` | `{ interview }` |
| `DELETE /api/interviews/:id` | — | `{ ok:true }` |
| `GET /api/reviews` | — | `{ reviews }` |
| `POST /api/reviews` | `{ transcript, title?, company?, role?, at? }` | `{ review }` |
| `GET /api/reviews/:id` | — | `{ review }` |
| `DELETE /api/reviews/:id` | — | `{ ok:true }` |
| `GET /api/data/export` | — | `{ schemaVersion, exportedAt, profile, resumes, jobs, applications, interviews, reviews }` |
| `POST /api/data/import` | `{ data }` | `{ ok:true, backup, counts }` |

`GET /api/analytics` 中 `weekly.limited` 在投递数 < 3 时为 `true` 并提示样本不足；`directions` 按岗位 `parsed.skills[0] || parsed.keywords[0] || '其他'` 分组。

---

## 5. 前端结构

- **入口**：`web/index.html` 用相对路径加载 `styles.css`、各视图 CSS 与 `app.js`（`type="module"`）；`docs/index.html` 由 `build-demo.mjs` 复制并注入 `<script src="./demo-flag.js"></script>`，因此兼容 GitHub Pages 子路径。
- **路由**：`web/app.js` 使用 hash 路由：`#/dashboard | #/resume | #/jobs | #/applications | #/interview | #/review | #/analytics | #/settings`，支持 `?id=` 作为 `ctx.params`；默认 `#/dashboard`。左侧固定导航 8 项（移动端抽屉），顶部根据模式显示 `ai-mode-banner`。
- **视图契约**：每个视图 `export default { id, title, icon, async mount(container, ctx), unmount?() }`；`ctx` 提供 `api(method, path, body)`、`getState()`、`refresh()`、`navigate(hash)`、`toast`、`modal`、`confirm`、`params`、`isDemo`、`icons`。
- **状态层**：`web/lib/store.js` 负责 `init()/refresh()`、演示模式检测（`window.__JOBFLOW_DEMO__ === true`），并在 `normalizeState` 中保留 `profile.basic.photo` 与 `profile.layout`，避免刷新后丢失头像/版式。本地模式请求相对路径 `api/...`；演示模式把请求交给 `web/lib/mock-backend.js`，在浏览器内完整模拟所有端点并持久化到 `localStorage['jobflow-demo-v2']`，不发起任何网络请求。
- **UI 与可访问性**：`web/lib/ui.js` 提供 `toast/modal/confirmDialog/icons/spinner`；图标全部为内联 SVG；表单使用 `<label>` 与 `aria-label`；关键控件带 `data-testid` 供 E2E 定位；`@media print` 只输出简历预览/报告区域。
- **样式与旧版深蓝简历模板**：`styles.css` 在 `:root` 定义暖桃色系变量与通用 class（`.card`、`.btn`、`.badge`、`.input`、`.grid` 等），各视图 CSS 补充领域样式；`views/resume.css` 独立实现简历纸张模板与深蓝配色（主色 `#223F72`、辅助线 `#9A9A9A`、正文 `#3D3D3D`、纯白 `#fff` 纸张与左右 4mm 深蓝竖条，模板内不使用主题珊瑚/桃色），包括白底左上角姓名区、深蓝圆形联系图标、方角证件照、章节 个人优势/工作经历/项目经历/教育经历/专业技能（深蓝圆角图标 + 灰/深蓝双线）、三栏经历条目与「核心技能 + 内容」技能行，以及 `--resume-font-size` / `--resume-line-height` / `--resume-margin`、窄屏缩放与打印规则；无 CDN、无外链字体。
- **简历编辑与重点强调**：`resume.js` 的编辑器覆盖简历名称、基本信息（姓名/方向/邮箱/手机/所在地）、摘要、技能与经历条目的全部文本字段，输入即更新 `editorDraft` 并重绘预览；顶部 `resume-dirty-status` 通过基线快照比较显示「有未保存修改 / 已保存」。摘要与要点 textarea 旁提供 `resume-emphasis-toggle`（`data-emphasis-for` 关联文本框），行为移植旧工作台 `toggleEmphasis`：选中同一行普通文字包成 `[[...]]`，选区已在标记内则取消，空选区/跨行/相交标记不改动并在 `emphasis-status` 提示；保存后标记随 `normalizeProfile`/mock 规范化保留。
- **简历预览与打印流程**：`resume.js` 的 `previewPaperHtml(content, fallbackProfile)` 生成旧版深蓝模板 DOM：联系方式置于白底姓名区下方、按「个人优势 → 工作经历 → 项目经历 → 教育经历 → 专业技能」顺序输出非空章节；头像按「当前简历 content → 经历库 profile → `./assets/profile-photo.svg`」回退；`[[...]]` 与「标签：内容」均在转义后渲染为 `<strong class="resume-emphasis metric">`（深蓝强调加粗 + 下划线）与 `<strong class="resume-label">` + `<span>`，不显示标记符号且防 XSS。纸张固定 210mm×297mm、纯白底、`overflow:hidden`，通过 `scrollHeight > clientHeight + 2` 计算单页状态；预览用 `transform: scale(k)` 适配容器宽度且不撑破 375px 页面。每次预览渲染后向 `app.js` 派发 `jobflow:prepare-print`，把 `#resume-preview` 克隆到 `#print-root`（移除 id/testid、不包含按钮），并注入 `@page { size: A4; margin: 0 }` 动态样式；打印保留 `print-color-adjust: exact` 的深蓝配色，因此真实 `window.print()`（`beforeprint`）与 Playwright `page.pdf()` 都能只输出固定 A4 单页简历，头像以图片对象嵌入 PDF。其他视图的报告/复盘打印仍使用 `styles.css` 的默认 `@page { margin: 12mm }`，不受影响。

---

## 6. 浏览器扩展（可选）

`apps/extension/` 是零构建的 Manifest V3 扩展，与主站完全解耦：

- **权限**：`activeTab`、`scripting`、`storage`；`host_permissions` 为 `http://127.0.0.1/*`、`http://localhost/*`（覆盖任意端口）与 `https://www.zhipin.com/*`。
- **文件**：`manifest.json`（v2.1.0，中文名称/描述）、`popup.html`、`popup.css`、`popup.js`、`extract-job.js`。
- **可配置工作台地址**：默认 `http://127.0.0.1:4173`，保存在 `chrome.storage.local` 的 `workbenchBase`；弹窗右上角齿轮「设置」可改为任意 `http://`/`https://` 合法本机地址（如 `http://127.0.0.1:4180`），保存后立即重新检测 `/api/health` 与 `/api/state`，无需修改扩展代码。
- **流程**：用户点击「读取当前岗位」→ `chrome.scripting.executeScript({ files: ['extract-job.js'] })` 读取当前标签页可见的标题/公司/地点/薪资/JD（BOSS 详情页与搜索页选择器 + JSON-LD/通用选择器兜底）→ 预览可编辑 → 用户点击「保存到 JobFlow」→ `POST ${workbenchBase}/api/jobs`（`source: 'extension'`）→ 成功提示、岗位标题与「在工作台查看该岗位」跳转 `${workbenchBase}/#/jobs?id=<id>`；失败区分网络/端口/HTTP 错误并支持重试。
- **概况与最近岗位**：`GET /api/health` 显示连接状态与 AI 模式；`GET /api/state` 显示岗位/投递/面试/Offer 统计、最近投递与最近 5 条 `source === 'extension'` 的岗位（点击可直达 `#/jobs?id=<id>`）；快捷打开工作台、岗位中心、投递看板。
- **工作台联动流程**：扩展写入 `/api/jobs`（`source: 'extension'`）后，打开中的岗位中心通过窗口 `focus` / `visibilitychange` 与约 5 秒轮询调用 `ctx.refresh()`（`GET /api/state`）比较 jobs 签名；发现新岗位后只刷新列表、详情与插件面板（保留左侧新增岗位表单草稿），显示「浏览器扩展」来源徽章、更新插件导入计数并 toast 提示，无需手动刷新页面。演示模式不轮询，`mock-backend.js` 对 `/jobs/parse-image` 返回演示限制错误。
- **边界**：不接触 API Key，不读取聊天/历史/整页源码，不自动发送消息或投递；未安装扩展不影响网页任何功能。

---

## 7. 部署与演示构建

- `npm run build:demo`：清理 `docs/` 中旧演示产物（保留 `*.md` 与 `.nojekyll`），复制 `web/**`、`examples/demo-data.json`，写入 `docs/demo-flag.js` 并注入 `docs/index.html`，生成 `docs/.nojekyll`。`docs/` 可直接作为 GitHub Pages 站点（Source: `main` / `docs`）。
- `npm run check`：扫描发布文件，检查密钥样式、本机绝对路径、疑似真实手机号、必需文件、`docs/index.html` 相对路径与外链。
- `npm run test:clean-install`：把仓库复制到系统临时目录，执行干净 `npm install` 并启动服务做接口冒烟，验证陌生用户可一键跑通。
- `npm run test:e2e`：`tests/e2e/run.mjs` 启动临时数据目录的本地服务并用本机 Chrome 无头模式走通核心流程；随后 `tests/e2e/demo.mjs` 用 Node 静态服务器托管 `docs/`，验证演示站零外部请求、主要页面与交互及 hash 深链。
