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
│   ├── parsers.mjs              # txt / md / docx（mammoth）/ pdf（pdfjs-dist）文本提取、图片简历识别与证件照候选字段
│   ├── pdf-layout.mjs           # 本机 PDF 版面感知提取：坐标/字号/分栏/粗体/下划线/兼容字符归一化，保留视觉阅读顺序
│   ├── photo-extract.mjs        # 本地 PDF/DOCX 内嵌图片筛选与证件照候选（PDF 可见裁切区域还原、排除图标、置信度）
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
│   ├── shared/model.mjs         # schemaVersion=2、STAGES、createId、normalizeProfile、validateImportData、sectionOrder/sectionTitles/customSections
│   ├── resume/layout.mjs        # 导入后自动版式估算（字号/行距/页边距/可选 spacing，计入自定义章节）
│   ├── resume/local-parser.mjs  # 本机确定性简历解析器：版面/文本 → 结构化 profile + 核对 warnings（含空节/粘连/未归属正文回退）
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
│   │   ├── resume-layout.js     # 证件照校验、layout 规范化、章节顺序/标题/自定义章节工具、空格规范化、CJK 部首归一与 [[重点]] 标记
│   │   ├── resume-format.js     # 行内格式解析/切换（b/u/bu/h 新标记 + 旧 [[重点]]）、显式小标题/重点角色、预览展示映射与序列化
│   │   ├── resume-local-parser.js # packages/resume/local-parser.mjs 的浏览器镜像（演示模式本机解析）
│   │   └── mock-backend.js      # 演示模式浏览器内模拟后端（localStorage 持久化，使用同一套本机解析逻辑）
│   └── views/                   # 8 个视图 + 对应 CSS
│       ├── dashboard.js
│       ├── resume.js / resume.css # 简历中心：证件照、排版设置、桌面双栏对照编辑、手动加粗/下划线工具栏、旧版 A4 预览与打印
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
| **Profile** | `basic{name,title,email,phone,location,summary,photo}`、`layout{fontSize,lineHeight,marginMm,spacing?}`、`customFields[{label,value}]`、`skills[]`、`skillLines[{label,content}]`、`items[]`、`sectionOrder[]`、`sectionTitles{}`、`customSections[{id,title,kind,lines[],items[]}]`（条目可选 `dateDash` 保留原日期连接线 `—/–/-`，旧数据省略时默认 `—`） | `basic.photo` 为证件照 data URL（仅接受 `data:image/(png\|jpeg\|jpg\|webp);base64,...` 且长度 ≤ 600000 字符，非法/超长值会被清空；移除时前端显式提交空串）；`layout` 默认 `{fontSize:9.5, lineHeight:1.35, marginMm:10}`（字号 9–13、行距 1–1.8、页边距 8–25，越界钳制；可选 `spacing` 0.7–1.3 用于自动/手动调整段落与条目间距，旧数据省略时按 1 处理）；`basic.summary` 保留 `\n` 换行分条；`customFields` 按原简历顺序保存性别、出生年月、政治面貌、籍贯等页头自定义信息（最多 40 项）；经历条目 `type` 为 `education / experience / project`，含 `title, org, role, start, end, dateDash?, bullets[], tags[]`；`skills` 为用于搜索/匹配的规范化技能 token 数组（最多 120 项），`skillLines` 保留原稿技能小标题行 `{label,content}`（最多 30 行，独立保留标签与正文、不合并为「核心技能」）；`sectionOrder` 保留原稿章节顺序（内置 `summary/experience/project/education/skills` + 自定义 `sec_*`，旧数据自动补齐默认顺序），`sectionTitles` 保留原稿内置章节标题（空值回退默认标题），`customSections` 保留校园/获奖/专利等自定义章节（`kind: entries|lines|text`，最多 30 个章节，条目含 `title/org/role/start/end/bullets[]/tags[]`，空章节不渲染） |
| **Resume** | `id, name, kind(master/tailored/optimized), jobId, content(Profile), changes[], note, createdAt, updatedAt` | `changes` 记录优化/定制前后的修改与原因；`kind` 表示版本来源，`jobId` 为可选归属，允许解除关联 |
| **Job** | `id, title, company, location, salary, jdText, url, source, priority, parsed{keywords,responsibilities,requirements,skills}, analysis, tailoredResumeId, useTailoredResume, greeting, createdAt, updatedAt` | `analysis` 为 `{score,matched,gaps,suggestions,summary,updatedAt}`；`greeting` 为 `{text,tips,updatedAt}` |
| **Application** | `id, jobId, stage, resumeId, resumeSnapshot, notes, events[], interviews[], createdAt, updatedAt` | `stage ∈ todo/contacted/resume_sent/interviewing/offer/rejected`；进入 `resume_sent` 时锁定 `resumeSnapshot`（简历内容深拷贝，不可变）；`events` 记录 `created/stage/interview/note` |
| **Interview** | `id, jobId, resumeId, resumeSnapshot, title, style, round, durationMin, status, questions[], currentIndex, startedAt, endedAt, report, source` | 题目含 `answer/askedAt/answeredAt/evaluation`；`evaluation` 为 `{score, dimensions{content,structure,evidence,depth,clarity}, feedback, strengths, improvements, improvedAnswer, quotedPhrase}`；`report` 为总分、五维平均、优劣势与复练建议 |
| **Review** | `id, title, company, role, at, transcript, extracted[], analysis, createdAt` | `extracted` 为 `{question, answer, topic}`；`analysis` 含 `overallScore/dimensions/items/summary/strengths/weaknesses/suggestions` |
| **Settings** | 磁盘 `{provider, apiKey, baseUrl, textModel, visionModel, audioModel}` | 对外只返回 `publicSettings`：`provider, baseUrl, textModel, visionModel, audioModel, hasKey, mode('live'|'mock'), apiKeyMask`，绝不返回 Key 明文 |

### 岗位归属与默认简历

| 操作 | 状态变化 |
|---|---|
| 编辑版本的「关联岗位」 | 保存 `resume.jobId`，传 `null` 可解除关联。主简历按 `kind === 'master'` 独立置顶。其他版本按岗位 ID 分组，空关联显示「未归类」，找不到岗位时保留原 ID 并显示「岗位已删」。各组按更新时间倒序，收起时展示最近更新的一版。 |
| 岗位中心生成定制简历 | 新建 `kind: 'tailored'` 的版本，写入该岗位的 `jobId`，并将 `job.tailoredResumeId` 指向新版本。生成后留在岗位页，查看链接用 `#/resume?id=…` 打开指定版本。 |
| AI 优化后另存 | 结果卡的「另存归属」初始沿用有效的当前岗位，可改选。保存时以 `kind: 'optimized'` 新建记录，保留源版本和 `job.tailoredResumeId`。 |
| 设置默认简历 | `job.useTailoredResume` 是布尔值，默认及旧数据缺省均为 `false`。仅当开关为 `true`、目标版本存在且 `resume.id === job.tailoredResumeId && resume.jobId === job.id` 时预选。尝试开启失效关联会返回 400。 |
| 删除或改绑定制版 | 保留原岗位的定制 ID 以提示关联失效，同时关闭开关。恢复关联后需重新开启。新岗位的定制 ID 保持不变。 |

本地服务与浏览器模拟后端使用同一判定规则，导入备份时也会检查开关类型和关联。投递与模拟面试准备页根据岗位预选，提交时使用用户最后选择的版本。切换默认值不会回写已有投递或面试。已发送简历的岗位优先使用投递快照，详见下方规则。

### 关键业务规则

- **证件照与版式（photo / layout）**：`PUT /api/profile`、`POST/PUT /api/resumes`、简历 optimize/tailor、投递与面试快照、数据导出/导入均保留 `basic.photo` 与 `layout`；AI 请求前会剥离头像 data URL，返回时恢复源 `photo/layout`，模型不会收到或改写证件照与版式；新版本/优化版/定制版缺 photo/layout 时回退源资料。
- **页头字段、动态章节与分条优势**：`normalizeContent` 读取 `customFields`（兼容 `extraFields` 及 `basic.customFields` 别名），并规范化 `sectionOrder`、`sectionTitles`、`customSections`；`GET/PUT /api/profile`、`POST/PUT /api/resumes`、optimize/tailor、投递与面试快照、导出/导入均保留 `customFields`、章节顺序、原标题与自定义章节；`restoreMediaFields` 在 AI 返回缺字段时从源资料恢复 `photo/layout/customFields/skillLines/sectionOrder/sectionTitles/customSections`；`summary` 保留换行分条，mock 解析器与 live 提示词都要求保留原文顺序、不得合并或编造。
- **导入解析（默认本机、不联网）**：普通 PDF / DOCX / TXT / Markdown 的 `POST /api/resumes/import` 在本机内存解析，PDF 走 `server/pdf-layout.mjs` 返回 `text`（含 `[[b:]]`/`[[u:]]` 格式标记）、`plainText`（界面展示用无标记纯文本）与 `layout`（页面/行/列/字号等坐标元数据），并附带本地证件照候选；`POST /api/resumes/structure` 始终调用 `packages/resume/local-parser.mjs` 的 `parseResumeLocal({text, layout})`（即使 live 模式也不调用在线模型；mock 模式 `source:'mock'`，配置 live 时 `source:'local'`），返回 `{ profile, warnings, source }`。解析器按版面视觉顺序分组、识别标题/分栏条目/自然折行/技能/页头字段，保留粗体与下划线；规范化 CJK Radicals Supplement（U+2E80–U+2EFF，含 龙/页/角/长 等部首变体 → 标准汉字）、清理中英/数字/百分号间多余空格并保留英文词组内部空格与格式标记、保留日期原连接线（`dateDash`）与「今」；技能章节按原稿拆分为 `skillLines`（支持行首 `[[b:...]]` 小标题及「小标题：正文」，折行延续、扁平技能回退为 token 数组）并通过 `skills` token 继续支持搜索/匹配；对电话邮箱粘连、标题混入摘要、空节、未归属正文等做校验与本地回退，保留不确定内容并返回中文 `warnings` 供界面提示核对，不静默删减。`packages/ai/mock/resume.mjs` 的 `resume.structure` 与 `web/lib/resume-local-parser.js` 复用同一逻辑。
- **自动版式**：`packages/resume/layout.mjs` 的 `autoFitLayoutForProfile` 依据内容（含自定义章节）给出初始 `fontSize/lineHeight/marginMm/spacing`；前端导入后用 `autoFitLayoutByMeasurement` 在真实 A4 DOM 上自适应，**调整优先级为间距 → 行距 → 页边距 → 字号**（空间富余时放宽、超页时收紧，字号下限 9pt / 行距 1.2 / 页边距 8mm / 间距 0.8），仍超出时保留内容自然分页不截断；手动滑块可继续覆盖。经历条目使用 `break-inside: avoid` 尽量避免跨页拆分。
- **本地证件照提取**：`server/photo-extract.mjs` 在内存中解析 PDF（`pdfjs-dist` 页面图片算子、绘制矩阵与可见裁切路径栈）与 DOCX（JSZip 读取 `word/media`、`word/*.xml` drawing 与 relationships，兼容页眉图片）：PDF 会计算图片绘制框与当前裁切框的交集，把被裁成竖向头像的横向/大幅图片按可见区域裁剪后再按可见比例/尺寸/页面位置评分；高置信候选自动填入空头像，低置信或已有头像时前端 `import-photo-candidate` 卡片要求用户确认，不自动覆盖已有照片；无图时经历库/编辑器保留手动上传入口，但简历预览与 PDF 不渲染默认占位头像并收紧页头（`has-no-photo`）。PDF 传 pdfjs 前使用字节副本，避免 worker 转移 ArrayBuffer 影响同一请求后续照片提取。
- **演示模式一致性**：`web/lib/mock-backend.js` 的 `normalizeProfile`、`emptyProfile`、`resume.structure`、`resume.optimize`、`resume.tailor`、导出/导入与内置种子数据同样保留/补齐 `photo`、`layout`、`customFields`、`sectionOrder`、`sectionTitles`、`customSections` 与分条 `summary`，并复用浏览器版本地解析器与自动版式估算；演示站上传头像写入 `localStorage['jobflow-demo-v2']`，刷新保留、设置页重置恢复示例头像。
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
| `resume.optimize` | `{ profile, mode, job?, local? }` | `{ name, content, changes[], source('live'/'mock'/'local'), local }`；默认超时 150s / max_tokens 4096（env 可覆盖） |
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
| `POST /api/resumes/import` | `{ filename, text?, base64? }`（文本/文档：.txt/.md/.json/.docx/.pdf；图片简历：.png/.jpg/.jpeg/.webp/.gif 或 `data:image/...` base64） | 文本/文档（本机解析，不调用模型）：`{ filename, kind:'text', text, plainText, chars, photo, photoConfidence, photoSource, photoDetails, photoCandidates, layout? }`（PDF 含 `layout{pageCount,lines,text}`；`text` 为带行内格式标记的格式文本，`plainText` 为无标记纯文本；图片候选含 `clipped/displayWidthMm/displayHeightMm`）；图片简历（live 模式 + 视觉模型）：`{ filename, kind:'image', text, chars, profile }`；图片未配置视觉模型返回 400 `VISION_REQUIRED` |
| `POST /api/resumes/structure` | `{ text, layout? }` | `{ profile, warnings[], source:'mock'|'local' }`（始终本机解析，不调用模型；`layout` 可传 `/import` 返回的版面元数据以还原分栏/格式） |
| `POST /api/resumes/optimize` | `{ profile, mode, jobId?, local? }` | `{ name, content, changes, source, local }`；live 走 `ai.chat({timeout,maxTokens})`，`local:true` 复用 mockRespond 本地规则不联网；返回前做事实/格式角色校验，不落库 |
| `GET /api/resumes` | — | `{ resumes }` |
| `POST /api/resumes` | `{ name, kind, content, jobId?, note? }` | `{ resume }` |
| `PUT /api/resumes/:id` | `{ name?, content?, jobId?, note? }` | `{ resume }` |
| `DELETE /api/resumes/:id` | — | `{ ok:true }` |
| `POST /api/jobs/parse` | `{ text }` | `{ fields }` |
| `POST /api/jobs/parse-image` | `{ filename, base64 }`（岗位截图：.png/.jpg/.jpeg/.webp/.gif 或 `data:image/...` base64） | `{ fields }`；仅 live 模式 + 视觉模型可用，否则返回 400 `VISION_REQUIRED` 中文提示；非图片格式返回 400 `UNSUPPORTED_FILE` |
| `GET /api/jobs` | — | `{ jobs }` |
| `POST /api/jobs` | `{ jdText, title?, company?, location?, salary?, url?, source?, parsed? }`（`source` 可为 `manual`/`paste`/`extension`/`demo`，扩展采集使用 `extension`；`parsed` 可覆盖手工修正后的解析字段） | `{ job }` |
| `PUT /api/jobs/:id` | `{ title?, company?, location?, salary?, jdText?, url?, priority?, notes?, useTailoredResume? }` | `{ job }` |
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
- **状态层**：`web/lib/store.js` 负责 `init()/refresh()`、演示模式检测（`window.__JOBFLOW_DEMO__ === true`），并在 `normalizeState` 中保留 `profile.basic.photo`、`profile.layout`、`profile.customFields`、`sectionOrder`、`sectionTitles`、`customSections`，避免刷新后丢失头像/版式/页头自定义字段/动态章节。本地模式请求相对路径 `api/...`；演示模式把请求交给 `web/lib/mock-backend.js`，在浏览器内完整模拟所有端点并持久化到 `localStorage['jobflow-demo-v2']`，不发起任何网络请求。
- **UI 与可访问性**：`web/lib/ui.js` 提供 `toast/modal/confirmDialog/icons/spinner`；图标全部为内联 SVG；表单使用 `<label>` 与 `aria-label`；关键控件带 `data-testid` 供 E2E 定位；`@media print` 只输出简历预览/报告区域。
- **样式与旧版深蓝简历模板**：`styles.css` 在 `:root` 定义暖桃色系变量与通用 class（`.card`、`.btn`、`.badge`、`.input`、`.grid` 等），各视图 CSS 补充领域样式；`views/resume.css` 独立实现简历纸张模板与深蓝配色（主色 `#223F72`、辅助线 `#9A9A9A`、正文 `#3D3D3D`、纯白 `#fff` 纸张与左右 4mm 深蓝竖条，模板内不使用主题珊瑚/桃色），包括白底左上角 31pt 姓名区、深蓝圆形联系图标、19×27mm 无边框方角证件照（`border:0`、`object-fit:cover` 居中、负上边距与页头协调）、章节 个人优势/工作经历/项目经历/教育经历/专业技能（12.5pt 标题 + 深蓝圆角图标 + 灰/深蓝双线、标题右侧留白）、`1.234fr 1.4fr 1fr` 三栏经历条目（单位列校准到约 217.5pt）、主题蓝加粗小标题 `.resume-subtitle`（统一样式 0.28em 间隔，含技能 `skillLines` 三行标签与回退「核心技能」）、正文重点保持深灰加粗/下划线、`.resume-nowrap` 英文词组与日期不拆行，以及姓名→联系方式约 14–18px@150dpi、联系方式→首个章节约 36–44px@150dpi 的页头间距（有/无照片均协调）；字体栈优先 `STHeiti`（回退 Microsoft YaHei / Noto Sans CJK SC / PingFang SC）避免 Chrome 打印 ToUnicode 将 龙/页/角/长 映射为 U+2E80–U+2EFF 部首，正文/要点容器 `.resume-section-content` 不再仅左侧缩进 4mm（padding-left/right 均为 0），与页头/标题图标左边界对齐、白色内容区内左右留白对称（有/无照片、单页/多页一致），以及 `--resume-font-size` / `--resume-line-height` / `--resume-margin`、窄屏缩放与打印规则；无 CDN、无外链字体。
- **桌面左右对照编辑与手动格式**：`resume.js` 在「简历预览」卡片内构建 `.resume-split-view`，**默认带 `is-split` 展开**：左侧 `.resume-preview-pane` 粘性显示 A4 预览（内部可滚动），右侧 `.resume-inline-editor-pane` 显示当前编辑目标——未选择简历版本时为带四页签的草稿编辑表单，选择版本后为同样带四页签的完整 `resume-editor`。原独立的 `#profile-card` 折叠编辑卡已移除；点击 `toggle-split-editor`「收起对照编辑」时隐藏右侧 pane、`resume-format-toolbar` 与提示并让预览单列，只保留预览与模块顺序/版式/导出工具条。左侧预览段落带 `data-edit-target`（`summary:行号`、`item:条目:bullets:行号`、`item:条目:字段`、`basic.*`、`custom:索引`、`skills`），点击后定位并聚焦右侧对应输入/富文本编辑行，右侧输入时反向高亮并把左侧对应段落滚入预览视口。摘要每条与经历每条要点使用 `contenteditable` 富文本行（`.rich-line`，自动折行），显示纯文本与格式样式而不显示标记；隐藏的 `.rich-source` textarea 保留旧「重点强调」按钮与 `data-bind` 自动化兼容。`web/lib/resume-format.js` 负责逐字符解析/合并旧 `[[重点]]`（加粗+下划线）与新 `[[b:]]` / `[[u:]]` / `[[bu:]]` 标记、独立切换/清除、重叠范围调整、按纯文本偏移拆分（Enter 换行）以及预览（中英/数字多余空格清理并保留英文词组空格、CJK 部首归一、行首仅加粗片段识别为 `subtitle` 小标题并移除与正文间字面空格、标签隐藏冒号）↔原文映射。顶部 `.resume-format-toolbar`（`format-bold` / `format-underline` / `format-clear` / `format-status`）对左侧预览或右侧编辑区的同一行选区执行切换并恢复选区，按钮显示激活/混合状态；`resume-dirty-status` 通过基线快照比较显示「有未保存修改 / 已保存」。旧 `resume-emphasis-toggle` 按钮保留，行为移植旧 `toggleEmphasis` 并对新标记做前缀剥离兼容。
- **简历预览与打印流程**：`resume.js` 的 `previewPaperHtml(content, fallbackProfile)` 生成旧版深蓝模板 DOM：白底左上角姓名区下方输出联系方式与 `customFields` 页头自定义信息，按 `sectionOrder` 动态输出非空章节并使用 `sectionTitles`/自定义章节标题（默认顺序为个人优势 → 工作经历 → 项目经历 → 教育经历 → 专业技能；自定义条目型章节复用三栏条目，列表型输出 `.resume-custom-line`，空章节自动隐藏）；头像按「当前简历 content → 经历库 profile」回退，无头像时不输出 `.header-assets`/`.resume-photo-frame`，页头加 `has-no-photo` 收紧；编辑区页头自定义/自定义章节与预览通过 `data-edit-target`（含 `customsec:<id>:title|line:<n>|item:<n>:<field>|item:<n>:bullets:<n>`）双向定位与富文本行格式工具栏联动，`.custom-sections-list` 支持增删章节/条目、修改标题与内容并随保存/重开/打印保留；`.skill-lines-editor` 支持编辑/增删每个技能小标题行（`skillline:<n>:label|content` 与预览联动），扁平技能 textarea 编辑时回退为普通技能列表；导入时的 `warnings` 在 `.resume-import-warnings` 黄色提示区展示，重新导入时清空；E2E 对预览中 `.resume-header` 与 `.resume-section-content` 的左右矩形边界差断言 ≤1px（有/无照片及多页长文）；`web/lib/resume-format.js` 将行内格式渲染为深灰正文加粗/下划线/组合（`.resume-bold` / `.resume-underline` / `.resume-emphasis`，兼容旧 `[[...]]` 为 `.resume-emphasis.metric`），行首仅加粗小标题渲染为主题蓝 `.resume-subtitle.resume-bold` 并用 CSS `margin-right:0.28em` 留白（不依赖字面空格），英文词组渲染为 `.resume-nowrap`；「标签：内容」渲染为深蓝 `.resume-label` + 正文，不显示标记符号且防 XSS；日期渲染为 `start + dateDash + end`（默认 `—`，无空格，保留「今」/教育原短横；短横 `–` 包为 `.resume-date-dash` 并以 inline-block + 负左右 margin 收紧视觉边距，文字层字符不变且保持连续）；手动取消后的选中片段保持无格式，蓝色小标题规则独立不覆盖正文格式。纸张 210mm 宽、最小高度 297mm（单页 A4）、纯白底、`height:auto; overflow:visible; box-decoration-break:clone`：内容不超过 A4 时保持单页，内容过长时页面高度自然延展并由 `updatePageStatus()` 按实际像素高度计算「共 N 页」，打印/PDF 中按 A4 自然分页不截断（左右深蓝竖条与页边距在每页克隆重复）。预览用 `transform: scale(k)` 适配容器宽度且不撑破 375px 页面。每次预览渲染后向 `app.js` 派发 `jobflow:prepare-print`，把 `#resume-preview` 克隆到 `#print-root`（移除 id/testid、不包含按钮），并注入 `@page { size: A4; margin: 0 }` 动态样式；打印保留 `print-color-adjust: exact` 的深蓝配色，因此真实 `window.print()`（`beforeprint`）与 Playwright `page.pdf()` 都能输出完整 A4 简历（可多页），头像以图片对象嵌入 PDF。其他视图的报告/复盘打印仍使用 `styles.css` 的默认 `@page { margin: 12mm }`，不受影响。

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


### 新版简历中心（简化布局 / 模块排序 / 左右对照角色 / AI 优化）

- **页面信息架构（二次改版）**：`web/views/resume.js` 主模板顺序为页头（当前编辑对象/未保存状态/导出/保存）→ 合并导入卡（`resume-upload-card`，内含默认折叠 `#paste-panel`、`#import-help`、告警/照片候选/顺序选择）→ 预览卡（默认展开左右对照，含模块顺序/版式微调/导出）→ AI 优化卡 → 主简历与岗位分组版本区（仅 4 张卡，无 `#profile-card`/`profile-fold-toggle`/「编辑简历内容」）。UI 偏好由 `localStorage['jobflow-resume-ui-v2']` 保存（paste/importHelp/layout/profileTab/split），不写 profile/resume/导出备份；`applyPastePanelState/applyImportHelpState/applyLayoutPanelState/applySplitState` 统一切换 `hidden` 与 `aria-expanded`；`splitOpen` 默认 `true`，收起状态仅由用户主动切换并记忆。模板不再有 `#profile-fields/#profile-items`，原编辑能力移入右侧页签。
- **模块顺序**：数据侧沿用 `sectionOrder`（`normalizeSectionOrder` 补全/去重、保留自定义 `sec_*`），预览 `previewPaperHtml` 与 PDF 克隆按序渲染；新增弹层 `#order-overlay`（`renderOrderModal/openOrderModal/applyOrderDraft/applyOrderPreset`），支持 ↑/↓、默认/教育优先/项目优先/重置，应用后写回当前草稿或选中版本 `sectionOrder` 并更新预览、标 dirty；导入顺序选择 `#import-order-choice` 默认原稿顺序，可套用导入前顺序或 localStorage `jobflow-resume-default-order-v1` 保存的我的默认顺序；解析器仍按原稿顺序生成，不静默改用户顺序。AI optimize/tailor 仍由 `restoreMediaFields` 保留顺序/自定义栏目/技能行/照片/版式，并新增 `checkFactConstraints` + `checkFormatConstraints` 校验。
- **左右对照页签与角色**：预览卡 `toggle-split-editor` 控制 `.resume-split-view.is-split`，默认展开；点击收起后只显示 A4 预览与预览工具条；点击预览段落自动展开并切到目标页签。右侧编辑器（草稿与选中版本）统一由 `rightEditorTabsHtml/rightPanelHtml` 渲染四个页签（`data-action="profile-tab"`，`data-tab=items|basic|skills|custom`，面板 `#profile-panel-*`）：`items` 使用 `orderedEditorSectionsHtml(scope, content, {include: summary+education/experience/project, addActions:true})` 按当前 `sectionOrder` 输出个人优势富文本行与经历条目（`editorItemHtml`/`draftQuickItemHtml`，含类型、标签、删除与三类型添加）；`basic` 输出基本信息、`profilePhotoBlockHtml`/`editorPhotoBlockHtml` 证件照区、`customFieldsBlockHtml('profile'|'editor')` 页头自定义信息（草稿还保留 `basicFieldsHtml` 中含格式标记的摘要 textarea 并与富文本相互镜像）；`skills` 输出 `rightSkillsPanelHtml`（扁平技能 + 始终带「添加一行」的 `skillLinesEditorHtml`，草稿复用 profile 作用域以保持 `profile-skill-lines` 兼容）；`custom` 输出 `customSectionsBlockHtml('profile'|'editor')`（草稿沿用原 profile 作用域多行文本 `profile-custom-sections`，选中版本使用 editor 富文本自定义章节 `resume-custom-sections`）。草稿右侧页签包在 `#profile-form[data-testid=profile-form]` 表单内以保证旧自动化与镜像逻辑兼容；选择/新建版本与关闭版本会重置到 `items` 页签，导入成功后 `revealProfileForm` 会自动展开并切到 `basic` 页签定位姓名。`focusEditorTarget` 按 `data-edit-target` 前缀自动选页签（summary/item→items、skill/skillline→skills、basic/custom→basic、customsec→custom 并展开对应自定义章节），随后定位并高亮；`onInput` 的 `skillline/customsec/basic/custom/item` 分支及 `mirror*` 辅助继续把草稿与右侧页签、隐藏源 textarea 双向同步；`renderProfileFields/renderProfileItems` 统一走 `refreshRightEditor` 重绘当前右侧编辑器，保留 `profileTab`。格式模型在 `resume-format.js` 扩展逐字符 `lead` 标记：`[[h:...]]` 小标题（parse/serialize/toggleRoleFormat/formatFlags `lead`）、`[[bu:...]]` 重点（兼容旧 `[[bu:]]`），旧 `[[b:]]/[[u:]]/[[重点]]` 语义不变；行首仅加粗仍自动识别为小标题（编辑器/预览一致），显式 `h` 在行中保持小标题；`clearFormatRange`/切换加粗下划线会清除角色；`editorRunHtml` 用 `data-fmt=h|bu|b|u|legacy` 真实序列化，`serializeRichNode` 回写 `[[h:]]`。PDF 打印克隆保留 `.resume-subtitle`/`.resume-emphasis`，不显示标记；AI 提示词列明 `[[h:...]]` 等原样保留，`checkFormatConstraints` 对比角色标记数量，缺失/改动返回 `AI_FORMAT_LOST`。
- **AI 优化链路**：`packages/ai/client.mjs` 的 `chat({timeout,maxTokens})` 支持按任务超时/上限并传至 `requestCompletion`（AbortController + 定时器，默认 60s 不变，仅 optimize 路由经 `resolveOptimizeConfig` 默认 150s/4096 tokens，env `JOBFLOW_OPTIMIZE_TIMEOUT_MS`/`QWEN_OPTIMIZE_TIMEOUT_MS`/`JOBFLOW_OPTIMIZE_MAX_TOKENS` 或设置可覆盖并钳制）；`server/routes/resumes.mjs` optimize 支持 `local:true` 直接 `mockRespond`（source=local、不调用 online fetch），live 返回后 `restoreMediaFields`（含 dateDash/id）、`checkFactConstraints`、`checkFormatConstraints`，不通过抛 `AI_FACT_VIOLATION`/`AI_FORMAT_LOST`（HTTP 502），不落库。前端 `runOptimize(mode,{local})` 使用 AbortController/token，持久 `optimizeError` 分类（timeout/network/key/parse/error）渲染 `#optimize-error` 块（重试/本地降级/设置链接），加载态 `#optimize-loading` 显示阶段文案/已等待秒数/取消；`optimizeResults={conservative,aggressive}` 分模式保存，结果卡按 stats（改写/重排/建议补充/保留）渲染 `.before-after` 高亮、`.chips-flow` 重排、`.optimize-suggest` 建议区（从应用/保存内容剔除 `[建议补充]`），并绑定 `targetKey/baseSignature`，切换目标/内容变化时清空或标记 stale 禁止误应用；保存新版本/应用到内存草稿/替换确认（取消不发 PUT）与来源/耗时标签见 `renderOptimizeResult/optimizeResultHtml/classifyOptimizeError/applyOptimizedToDraft/applyOptimizedToCurrent`。另新增 `web/lib/store.js` `api(..., {signal})` 透传中止信号。
