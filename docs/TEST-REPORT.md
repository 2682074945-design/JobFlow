# JobFlow 测试报告

> 本报告只记录**真实执行过**的命令与结果。测试全部使用系统临时数据目录、虚构测试数据与模拟 AI（`QWEN_API_KEY=''`），未调用任何真实付费模型接口，也未触碰仓库 `data/`。

## 1. 测试环境

| 项目 | 值 |
|---|---|
| 操作系统 | macOS 14.8（x86_64） |
| Node.js | v24.15.0（本轮集成），v24.24.0（历史基线） |
| 浏览器 | Google Chrome 159.0.8154.113（无头模式） |
| `playwright-core` | 1.66.1（devDependency） |
| 测试日期 | 2026-12-24 |
| 数据目录 | 系统临时目录（`JOBFLOW_DATA_DIR` / `fs.mkdtemp`），非仓库 `data/` |
| AI 模式 | 无 Key 模拟模式（`mode: mock`） |

## 2. 结果总览

### 2.1 岗位与简历集成复测（2026-12-24）

本机 `main`，Node.js v24.15.0、npm 11.12.1。浏览器 E2E 使用无头 Chrome 159.0.8154.113，MV3 加载测试使用本机缓存的 Chrome for Testing 和临时浏览器配置。所有写入均在临时测试目录、独立浏览器上下文或本地演示构建目录中。模型请求使用无 Key 模拟模式或测试注入的响应，招聘页面使用本地拦截的虚构 HTML。

| 检查项 | 结果 | 验证范围 |
|---|---|---|
| `npm test` | 145 通过，0 失败，0 跳过，0 取消 | 含 HTTP 和模拟后端的定制版重新生成、解除关联、改绑、删除、旧数据读取、无效开关与备份导入 |
| `npm run check` | 通过，扫描 153 个文本文件 | 发布前静态检查 |
| `npm_config_offline=true npm run test:clean-install` | 7/7 通过 | 独立临时副本复制 160 个发布文件，离线安装耗时 2.1 秒，启动后验证健康、状态、首页、岗位写入与分析 |
| 扩展脚本语法与 `node --test tests/extension/*.test.mjs` | 5 个 JS 文件语法通过，后端 3 通过，0 失败，0 跳过 | 验证进度同步、简历选择、显式生成和改写 |
| `node tests/extension/run.mjs` | 12/12 通过 | 模拟 Chrome API 与隔离工作台，5 次显式操作对应 5 次模拟模型调用 |
| `node tests/extension/mv3-real.mjs` | 8/8 通过 | 真实加载 v3.0.0 扩展，3 次显式操作对应 3 次模拟模型调用。断线重连出现 4 条预期网络控制台记录，页面异常 0 条 |
| `npm run build:demo` | 28 个文件逐项一致 | 下方列出构建核验范围 |
| `env -u E2E_ONLY npm run test:e2e` | **79 通过，0 失败，0 跳过** | 原 59 步全部执行，新增本地服务与浏览器模拟各 10 步。演示站 101 个请求均为同源静态资源，外部请求、`/api/` 请求和页面报错均为 0 |

**浏览器步骤核数。** 本地服务 21 步，简历导入、左右对照编辑、版式还原与动态章节、简历中心改版与 AI 优化各 5 步，岗位与简历 20 步，演示站 18 步。第 4.7 节列出新增场景。扩展测试单列，未计入 79 步。

**源码与演示产物核验。** 在测试前、构建前、完整 E2E 前后逐文件比对 SHA-256。覆盖 `web/`、`server/`、`packages/`、`apps/extension/`、`scripts/`、`tests/`、`examples/` 和两个 npm 清单共 112 个文件，另含 README 与 4 份手写文档，117 项均一致。完成核验后仅更新本报告。首次构建与 E2E 内置再次构建的 28 个文件一致。其中 24 个文件逐字节匹配 `web/`，`index.html` 仅在 `</head>` 前注入一次演示脚本，另核对示例数据、`demo-flag.js` 和空的 `.nojekyll`。

| 源文件与对应产物 | 两侧 SHA-256 |
|---|---|
| `web/views/resume.js` → `docs/views/resume.js` | `58fa86d7b70f383a54af44b4ea6753e9b3db42826b5b35d567d6e654340afb37` |
| `web/views/resume.css` → `docs/views/resume.css` | `3192c16f395fdf1bd73ec4aacda077b7bd3c7009ad6f1ebba2692f9ea6384bce` |
| `examples/demo-data.json` → `docs/demo-data.json` | `76876c90af22f5503ef7772ad2a9c741f7b097b875115257979c5c9f99606202` |

### 2.1.1 打招呼语生成联动（方向 D，2026-12-24 实施）

本轮按已拍板 D1（读时字段级合并、不落盘）、D2（生成即标记「已发送打招呼语」、可撤销、手动编辑不改状态、重新生成幂等）、D3（话术正文禁提城市/求职意向，经历只能来自传入 items/summary/skills/skillLines）实施。全部测试使用临时数据目录、临时端口、模拟 AI / 注入响应与虚构数据；4180 常驻服务在测试完成后按原方式重启并单独核验。

| 检查项 | 结果 | 验证范围 |
|---|---|---|
| `node --check` 改动 JS/MJS | 通过 | `packages/shared/model.mjs`、`packages/jobs/greeting.mjs`、`packages/jobs/index.mjs`、`server/routes/jobs.mjs`、`web/lib/mock-backend.js`、`web/views/jobs.js`、`apps/extension/sidepanel-lib.js`、`apps/extension/sidepanel.js` |
| `git diff --check` | 通过 | 无空白/冲突标记问题 |
| `npm test` | **151 通过，0 失败，0 跳过** | 新增 D1 `mergeGreetingProfile` 纯函数单测、D3 提示词断言、HTTP 与 mock 后端四来源分支合并/状态标记/撤销/手动编辑不改状态/重新生成幂等/旧数据兼容 |
| `node --test tests/extension/backend-api.test.mjs` | 3 通过，0 失败 | 新 D1 合并后的真实 prompt 载荷、状态 greeted、手动编辑不改状态 |
| `node tests/extension/run.mjs` | 12/12 通过 | 侧边栏 D1 合并来源注记、生成即标记、撤销、重新生成再次标记、开关简历框来源动态说明、D3 系统提示、请求边界与 5 次显式模型调用 |
| `node tests/extension/mv3-real.mjs` | 8/8 通过 | 真实 MV3 扩展生成/编辑/撤销/重新生成状态链路、工作台徽标无刷新回读、重开回读状态 |
| `E2E_ONLY=local npm run test:e2e` | 21 通过，0 失败 | 本地岗位页：话术姓名来自经历库、正文不含城市、岗位卡徽标与撤销、撤销后状态恢复且话术保留、重新生成再次标记 |
| `E2E_ONLY=demo npm run test:e2e` | 18 通过，0 失败 | 演示站 mock 后端同链路：徽标、撤销、重新生成、无城市、无外部请求 |
| `env -u E2E_ONLY npm run test:e2e` | **79 通过，0 失败，0 跳过** | 全量浏览器 E2E（本地、导入、左右对照、版式、改版、岗位与简历双后端、演示站） |
| `npm run build:demo` + 逐字节比对 | 通过 | 25 个 `web/**` 源文件与 `docs/**` 对应产物一致（`docs/index.html` 仅注入 `demo-flag.js`，`docs/demo-data.json` 与 `examples/demo-data.json` 一致）；仅 3 个本轮修改的源文件对应产物有变化 |

状态口径：`packages/shared/model.mjs` 新增 `JOB_STATUSES = ['new','greeted']` 与 `JOB_STATUS_LABELS`，值位于投递阶段 `STAGES`（`todo/contacted/...`）之前；旧数据无 `status` 时按 `new`/既有派生标签兼容。仪表盘漏斗与统计仍只按 `applications` 与 `jobs.length` 计数，生成打招呼语不创建投递，因此「已打招呼仍计收藏岗位、未投递不计已投递」口径不变。

### 2.2 历史基线

下表和第 3 节保留增加岗位分组前的原始记录。第 4.1–4.6 节对应原 59 步，本轮全量结果见第 2.1 节。

| 检查项 | 执行命令 | 结果 | 摘要 |
|---|---|---|---|
| 单元 + API 测试 | `npm test` | ✅ 通过 | **138 个测试全部通过**（138 pass / 0 fail），含新增 PDF 版面/本地解析（动态章节、格式、重合/空节/粘连回退）、中英数字空格清理与英文词组保留、小标题主题蓝/识别与部首归一、日期连接线/今、PDF 可见裁切证件照、前后端本地解析镜像一致、演示模式与 AI 优化/定制保留自定义章节/顺序/标题、live 配置下普通导入零外网调用、行内加粗/下划线/旧标记兼容与演示模式回归 |
| 发布前检查 | `npm run check` | ✅ 通过 | `✅ release check passed`，扫描 150 个文本文件，无密钥样式/本机绝对路径/真实手机号/外链问题 |
| 干净安装冒烟 | `npm_config_offline=true npm run test:clean-install` | ✅ 通过 | 复制 **157** 个发布文件到临时目录；离线缓存 `npm install` 复测 2.2s（首次 5.3s）；健康检查、状态、首页、写入岗位、分析接口 **7/7 项通过**（本环境在线 npm registry 连接不稳定，故使用本机缓存离线验证；不涉及代码依赖变更） |
| 演示站构建 | `npm run build:demo` | ✅ 通过 | 生成 `docs/index.html`、`docs/app.js`、`docs/demo-data.json`、`docs/views/resume.css`、`docs/lib/resume-layout.js`、`docs/lib/resume-local-parser.js`、`docs/assets/profile-photo.svg`、`docs/demo-flag.js`、`docs/.nojekyll` 等，`index.html` 已注入 `demo-flag.js`，`docs/demo-data.json` 与 `examples/demo-data.json` 字节一致；`docs/views/jobs.js` 等模板/插件并发文件未被覆盖（构建前后哈希一致） |
| 浏览器 E2E | `JOBFLOW_CHROME_PATH=... npm run test:e2e` | ✅ 通过 | **59 步全部通过**（本地服务 21 步 + 简历导入回归 5 步 + 左右对照编辑 5 步 + 版式还原与动态章节 5 步 + 简历中心改版与 AI 优化 5 步 + 演示站 18 步；含二次改版移除独立编辑卡、左右对照默认展开/收起、右侧四页签能力覆盖），0 失败 0 跳过，无 console/page 错误；新增验证合成 PDF 抬头裁切头像自动提取、原文顺序/标题/自定义章节/粗体下划线还原、预览/打印/PDF 一致、自定义章节增删改与保存刷新重建、导入校验提示、长文本 70 条要点仍为 2 页 PDF 不截断；新增校验姓名约 31pt、页头间距（姓名→联系方式与联系方式→首个章节，有/无照片）、头像 19×27mm 无边框 cover 不拉伸、章节标题约 12.5pt、单位列网格 `1.234fr/1.4fr/1fr`、18/18 小标题统一主题蓝加粗与 0.28em 间隔、正文重点保持深灰加粗/下划线、英文词组 nowrap、日期连接线无空格与「今」、PDF 文字层不含 U+2E80–U+2EFF 部首且含正常汉字、PDF 无多余中英空格且保留英文词组空格、正文/要点与页头左右边界对齐且左右留白对称（有/无照片及多页长文矩形边界差 ≤1px）、合成 PDF 专业技能保留三行粗体小标题+正文且不出现「核心技能」 |
| 扩展语法与后端回归 | `for f in apps/extension/*.js; do node --check "$f"; done` + `node --test tests/extension/backend-api.test.mjs` | ✅ 通过 | 扩展全部 JS 语法通过；后端接口回归 **3/3** 通过（读写/进度零隐式模型调用、显式生成/改写、模拟模式改写与回读）；本轮未改动 `apps/extension` 与插件相关文件 |
| 扩展功能冒烟（临时脚本，非仓库测试） | 见第 6 节 | ✅ 通过 | 模拟 Chrome API + 真实本机服务验证 **19/19 步**（可配置工作台地址/任意端口、连接状态/AI 模式/统计、读取预览保存 `source: extension`、最近保存岗位与跳转、错误端口/HTTP 500/服务重启重试、420px 无溢出） |
| `npm ci` 可复现性 | `npm ci --dry-run --no-audit --no-fund` | ✅ 通过 | `up to date in 583ms`，`package-lock.json` 与 `package.json` 同步 |

## 3. 单元与 API 测试（历史基线）

命令：`npm test`（等价于 `node --test tests/unit/*.test.mjs tests/api/*.test.mjs`）

真实输出摘要：

```text
ℹ tests 138
ℹ suites 0
ℹ pass 138
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2759
```

覆盖范围（按测试文件）：

- `tests/unit/server.test.mjs`：数据模型与规范化、导入校验、store 原子写入与权限、环境变量与磁盘设置优先级、导出/导入备份、路由与请求体限制、txt/md/docx/pdf 解析、mock AI 各任务、AI client（mock/live/错误脱敏/JSON 宽松解析）、简历事实约束。
- `tests/unit/resume-ai-optimize.test.mjs`：optimize 超时/输出上限默认（150s/4096）与环境/设置覆盖钳制；`createAI` 按任务传入 timeout/maxTokens、AbortSignal 中止与快速 `AI_TIMEOUT`；事实约束（编造单位/技能拦截、重排允许）与格式角色标记计数（丢失 h/bu 拦截）；
- `tests/unit/resume-media.test.mjs`：`emptyProfile`/`normalizeProfile` 的 `basic.photo` 与 `layout` 校验/钳制/默认值、导入校验兼容旧数据与非法值中文报错、`photo` 剥离与恢复、mock optimize/tailor 保留 photo/layout 与 `[[重点]]` 标记。
- `tests/unit/resume-format.test.mjs`：行内格式逐字符解析/序列化，旧 `[[重点]]` 兼容且不泄露标记，独立加粗/下划线、组合、取消、同一条多处、旧标记未编辑时原样保留、预览展示空格规范化/标签隐藏冒号与原文偏移双向映射、编辑区展示保留原文与冒号、回车拆分行保留两侧格式、页头自定义信息独立行内解析；新增中英/数字空格清理（AI产品/AI咨询/B端/C端/10个/PDF导出/App首页/CTR由/Prompt优化/3万等）、保留 Bad Case/Client Portal/AI Assistant 英文词组空格、行首仅加粗小标题识别为 subtitle 且正文重点保持加粗+下划线、CJK 部首归一与排版空格工具回归。
- `tests/unit/resume-import.test.mjs`：个人情况四项（姓名+性别/出生年月/政治面貌/籍贯）按原序保留、分条个人优势保留换行、条目顺序、短/长文本自动版式差异与前后端规则一致、PDF/DOCX 高置信证件照提取与图标排除/低置信/无图、岗位定制兜底保留 customFields/layout、演示模式 mock-backend 保存/优化保留 customFields/换行/自动版式。
- `tests/unit/pdf-layout.test.mjs`：合成中文 PDF（真实坐标/字号/分栏/粗体/下划线/兼容部首字符/裁剪图）版面解析、原文顺序与自定义章节还原、粗体/下划线标记不泄露、两段个人优势不混入标题、空节/摘要混入标题/电话邮箱粘连/未归属正文的校验与本地回退不静默丢失、PDF 裁切头像按可见区域裁剪且上下方向与 PDF 渲染一致、横向图不误报；技能章节保留多行粗体小标题+正文并正确提取技能 token；新增日期连接线/今保留、中英数字空格清理、英文词组保留与 U+2E80–U+2EFF 部首变体归一测试。
- `tests/unit/resume-sections.test.mjs`：`sectionOrder`/`sectionTitles`/`customSections` 默认值/规范化/上限/校验、服务端与浏览器端本地解析器镜像输出逐字节一致、演示模式与 AI 优化/定制保留动态章节、`restoreMediaFields` 恢复章节字段。
- `tests/unit/resume-vision.test.mjs`：图片简历识别（扩展名 / data URL）、视觉提示词与错误摘要脱敏、视觉任务 mock 拒绝与 live 多模态请求格式（注入 `fetchImpl`，不调用真实付费模型）。
- `tests/unit/jobs-vision.test.mjs`：岗位截图识别（扩展名 / data URL）、岗位视觉中文提示词、字段清洗与截断、错误摘要与密钥脱敏、`job.vision` live 多模态请求格式与 mock 拒绝。
- `tests/unit/jobs.test.mjs`、`tests/unit/interview.test.mjs`：JD 解析、匹配分析、定制简历、话术、模拟面试评分/追问/报告/复练、复盘提取与分析、分析漏斗 ever/current 规则与周报 limited 规则。
- `tests/api/core.test.mjs`：健康检查、settings 不泄露 Key、mock 模式、数据导出/导入往返、非法导入 400 且不改数据、路径穿越拒绝、静态资源、简历文本与图片导入（图片 mock 返回 400 `VISION_REQUIRED`、注入 `fetchImpl` 验证视觉成功返回 `kind:image + profile` 与错误脱敏）等。
- `tests/api/resume-optimize.test.mjs`：`local:true` 不调用在线 fetch、来源 local、保留 photo/layout/顺序/技能行/自定义栏目/dateDash；live 透传环境 `max_tokens` 并保留 `[[h:...]]` 标记；编造事实/丢失格式角色返回 502 `AI_FACT_VIOLATION` / `AI_FORMAT_LOST` 且不落库；
- `tests/api/profile-media.test.mjs`：`PUT /api/profile`、简历 POST/PUT、optimize/tailor、投递快照、导出/导入对 `photo`/`layout` 与 `[[...]]` 的保留；非法 photo/layout 400；live 模式下 AI 请求不携带头像 data URL 且响应恢复源 photo/layout。
- `tests/api/resume-import.test.mjs`：`POST /api/resumes/import` 对带图/无图 DOCX 与 TXT 返回证件照候选与置信度（排除图标）、`POST /api/resumes/structure` 保留四项自定义字段与分条摘要并返回自动版式、保存/创建/优化/局部更新均保留 customFields 与 layout.spacing。
- `tests/api/resume-local.test.mjs`：`POST /api/resumes/import` 返回格式文本/纯文本/版面元数据/裁切照片候选、`POST /api/resumes/structure` 始终本机解析并返回 warnings/source、保存/局部 PUT/新建/优化保留动态章节、标题与 `skillLines` 三行技能小标题、`live` 配置下普通 PDF 导入与结构化零外网调用（注入 `fetchImpl` 计数为 0）。
- `tests/api/jobs-image.test.mjs`：岗位截图接口 `POST /api/jobs/parse-image` 的格式校验、mock 模式 `VISION_REQUIRED`、注入 `fetchImpl` 的 live 视觉成功返回 `fields`、错误脱敏与不落库。
- `tests/api/jobs.test.mjs`、`tests/api/applications.test.mjs`、`tests/api/analytics.test.mjs`、`tests/api/interviews.test.mjs`、`tests/api/reviews.test.mjs`：岗位/投递/分析/面试/复盘全链路 API 行为，包括 `resume_sent` 锁定快照、重复阶段幂等、面试轮次自动推进、漏斗口径、会话持久化（重建 app 后续练）、发送时快照出题等。

## 4. 浏览器端到端测试（E2E）

命令：`npm run test:e2e`（`tests/e2e/run.mjs`）

- 浏览器：本机 Chrome（`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`），无头模式，`playwright-core@1.66.1`。
- 本地服务：`spawn node server/index.mjs`，临时 `JOBFLOW_DATA_DIR`（`fs.mkdtemp`）+ 空闲端口 + `QWEN_API_KEY=''` + `NO_OPEN=1`，等待 `/api/health` 返回 `mode: mock`。
- 失败时自动保存整页截图到系统临时目录（系统临时目录下的 `jobflow-e2e-shots-*`）；全部通过时不保留截图，不向仓库提交截图。
- `tests/e2e/lib.mjs` 收集 console error 时附带来源 URL；本地上传岗位截图返回 400 时，测试步骤仅精确提取并移除该请求对应的一条 Chrome 资源级错误（并断言恰好出现 1 条），其它任何 console/page 错误仍会导致失败。

### 4.1 本地服务流程（21 步，全部 ✓）

| 步骤 | 验证点 |
|---|---|
| 启动本地服务 | 健康检查 `ok:true`，`ai.mode === 'mock'` |
| 首页加载 | `app-shell`、`dashboard-view`、`ai-mode-banner` 可见；横幅提示未配置 API Key / 模拟模式，且不是演示模式；无 console error |
| 简历页 | 在 `profile-form` 填写姓名/方向/邮箱/城市/简介/技能 → `profile-save`（PUT `/api/profile`）→ `resume-new` 新建主简历并显示 `resume-item`、`resume-editor`、`resume-preview` → `resume-save` → 导入文本 `resume-import-parse` 解析（POST `/api/resumes/structure`）解析出姓名「测试用户」→ 再次保存经历库 |
| 上传已有简历 | 简历中心首屏可见 `resume-upload-btn`；向 `resume-upload-file` 选择临时目录生成的虚构 `.txt` 简历（含「上传测试用户」「AI 产品经理」）→ 等待 POST `/api/resumes/import` 与 `/api/resumes/structure` 均成功 → `resume-upload-status` 显示「已解析…保存经历库」→ `profile-form [data-bind="basic.name"]` 为「上传测试用户」且求职方向含「AI产品经理」→ 点击 `profile-save` 保存成功 |
| 证件照上传与旧版排版 | 收起编辑器后向隐藏的 `profile-photo-file` 设置 1×1 PNG（内存 buffer）→ `profile-photo-preview` 与 `profile-photo-remove` 更新 → 点击 `profile-save`（PUT `/api/profile`）→ 断言预览 `.resume-photo` 的 `src` 以 `data:image/` 开头且图片加载成功，预览包含 `.name-panel`（姓名「上传测试用户」）、`.resume-photo-frame`、至少 3 个 `.resume-section-title`，章节标题按原稿保留「个人优势 / 工作经历 / 教育背景」且不再出现旧章节名「个人简介」 |
| 排版设置 | `layout-font-size` 调为 10.5 → 断言 `#resume-preview .resume-paper` 的 `--resume-font-size` 变为 `10.5pt`、字号标签显示 10.5、`resume-page-status` 文案为「单页范围内」或「内容超出一页…」→ 点击 `profile-save` 保存后仍为 10.5pt |
| 新建/优化保留头像与排版 | 点击 `resume-new`（POST `/api/resumes`）→ 预览 `.resume-photo` 为 `data:image/` 且字号 10.5pt、`layout-font-size` 为 10.5 → `resume-save`（PUT `/api/resumes/:id`）后仍保留 → 点击 `btn-optimize-conservative`（POST `/api/resumes/optimize`）并 `optimize-save-new`（POST `/api/resumes`）→ 选中新优化版本后预览、编辑器证件照缩略图与 10.5pt 排版仍在 |
| 直接编辑与重点强调 | 编辑器初始 `resume-dirty-status` 显示「已保存」；修改基本信息求职方向为「AI产品经理（直接编辑）」→ 预览 `.name-panel` 实时更新且状态变为「有未保存修改」；在要点 textarea（`edit.item.bullets`）中用 `setSelectionRange` 选中一段普通文字，点击通过 `data-emphasis-for` 关联的 `resume-emphasis-toggle`（`data-testid="resume-emphasis-toggle"`）→ textarea 值出现 `[[...]]`、预览渲染 `.resume-emphasis` 且预览/打印克隆均不显示 `[[ ]]` 符号、状态提示「已将所选文字设为加粗＋下划线」→ `resume-save`（PUT）后状态回「已保存」→ `page.reload()` 后点开「保守优化版」确认编辑后的方向与 `[[...]]`、`.resume-emphasis` 仍在 → 在已有重点内部再次设置选区并点击同一按钮 → textarea 与预览均取消标记/重点，提示「已取消所选重点的格式」并保存成功 |
| PDF 导出 | 断言 `#print-root` 已提前准备 `.resume-paper`、不含 `.btn`、`data-print-target="resume"`、已注入 `@page { size: A4; margin: 0; }` 且 body 带 `print-target-resume`；打印克隆纸张背景为纯白 `rgb(255,255,255)`、左右竖条 `rgb(34,63,114)`（`#223F72`）、姓名为 `rgb(34,63,114)` → Playwright `page.pdf({ format:'A4', printBackground:true, preferCSSPageSize:true })` → 用 `pdfjs-dist` 与原始字节断言 **1 页**、A4 页面尺寸约 594.96×841.92 pt、提取文本（NFKC 规范化后）含姓名「上传测试用户」、PDF 原始字节含 `/Subtype /Image` 或 `/XObject` 图片对象 |
| 岗位页 | 粘贴虚构 JD 到 `job-add-text` → `job-add-parse`（POST `/api/jobs/parse`）解析出标题/公司 → `job-add-save`（POST `/api/jobs`）列表出现岗位 → `job-analyze` 后 `job-score` 出现数字 → `job-tailor` 后 `job-tailored-info` 与链接出现 → `job-greeting` 后 `job-greeting-text` 非空 |
| 岗位截图上传与插件面板 | `plugin-panel`、`plugin-workbench-url` 可见且地址等于当前服务 origin（`http://127.0.0.1:<port>`）、`plugin-job-count` 初始为 0；填写新增岗位 JD/名称草稿后向 `job-screenshot-file` 选择临时 1×1 PNG → 等待 `POST /api/jobs/parse-image` 返回 400（`VISION_REQUIRED`，中文提示含「需要配置支持图片理解的模型」）→ `job-screenshot-status` 显示含「识别失败」「qwen-vl-plus」的中文提示 → 仅移除该请求对应的一条 Chrome 资源级 400 console error（断言恰好 1 条）→ 原 JD/名称草稿保留 |
| 插件导入自动刷新 | 不刷新页面，Node 侧 `fetch` 向本地服务 `POST /api/jobs` 创建 `source: 'extension'` 岗位「插件示例科技 · 插件导入测试岗」→ ≤8 秒内岗位列表自动出现该岗位、`job-source-badge` 文本含「浏览器扩展」、`plugin-job-count` 由 0 增至 1，并捕获「已从浏览器插件导入新岗位」toast；自动刷新前填写的新增表单 JD/名称草稿保留 |
| 投递页 | `app-create` 弹窗选择岗位创建投递（POST `/api/applications`）→ `app-stage-select` 选 `resume_sent` 弹出 `app-resume-pick` 选择简历并确认（POST `.../stage`）→ 卡片显示「发送快照」→ `app-add-interview` 确认（POST `.../interviews`）→ 卡片自动进入 `interviewing` 且显示「1 轮 / 面试中」 |
| 模拟面试页 | 选择岗位、简历、风格、轮次 → `interview-start` → `interview-room` 与 `interview-question` 出现 → `interview-answer` 输入中文回答并 `interview-submit` 两次（每次等待 `interview-log-item` 增加且显示分数）→ `interview-finish` 确认弹窗（`modal-confirm`）→ `interview-report` 出现「综合得分」「已作答 2 题」 |
| 复盘页 | 粘贴中文逐字稿到 `review-transcript` → `review-analyze` → `review-detail` 出现且包含点评内容 |
| 分析页 | `analytics-view`、`analytics-funnel`、`analytics-weekly` 加载；漏斗包含「待投递」与数字；周报内容 ≥ 10 字；仅 1 条投递时显示 `analytics-limitation` 样本不足提示 |
| 设置页 | `settings-view`、`settings-mode` 显示 mock/模拟；`data-export`、`data-import-file` 存在 |
| 刷新持久化 | `page.reload()` 后投递卡片仍在（含新建岗位信息），岗位列表仍包含新增岗位「示例未来科技」；再进入简历中心验证 `profile-photo-preview` 与预览 `.resume-photo` 仍为 `data:image/`、`layout-font-size` 为 10.5；点击「保守优化版」简历后预览头像与 10.5pt 版式仍在 |
| 8 个导航 | 依次点击 `nav-dashboard/resume/jobs/applications/interview/review/analytics/settings`，各视图加载完成，无新增 console/page 错误 |
| 375px 响应式 | 视口 375×812 打开首页：`documentElement.scrollWidth=375`、`body.scrollWidth=375`、`innerWidth=375`，满足 `scrollWidth <= innerWidth + 2` |
| 全程报错检查 | 收集 `console.error` 与 `pageerror`（已精确移除预期的 1 条 400 资源错误），全程为空 |

### 4.2 简历导入回归流程（5 步，全部 ✓）

独立隔离本地服务（独立临时数据目录 + 随机端口 + 无 Key 模拟模式），用虚构 DOCX/文本验证解析、模型、编辑器、预览、保存与 PDF：

| 步骤 | 验证点 |
|---|---|
| 启动隔离本地服务 | 健康检查 `ok:true`、`ai.mode === 'mock'`；独立临时数据目录，不影响主本地流程数据 |
| 带图 DOCX（个人情况四项 + 分条优势 + 短文本） | 上传含 120×150 头像与 32×32 图标的虚构 DOCX → 状态提示「已自动提取证件照并填入」「已自动适配排版」；`profile-custom-fields` 输入依次为 性别/出生年月/政治面貌/籍贯（值 女/2001.03/共青团员/广东汕头）；摘要 textarea 与预览均有 2 条 `.resume-summary-line`；预览 `.resume-custom-fields` 含出生年月/政治面貌/广东汕头；头像缩略图与预览 `.resume-photo` 为 `data:image/`，高置信不显示确认卡片；短文本自动放大字号 >9.5pt 且调大边距/间距，纸张高度 ≤ 单页 A4、状态「单页范围内」；保存经历库并新建主简历后编辑器自定义字段顺序保持；修改「出生年月」为 2001.04 时预览实时更新且状态「有未保存修改」，保存简历后变「已保存」；`page.pdf` 实测 **1 页 A4 594.96×841.92 pt**，文本含「林知夏」、性别/出生年月/政治面貌与编辑后的 2001.04，含图片对象 |
| 无图 / 低置信 / 已有头像保护 | 移除当前头像后上传无图 DOCX → 状态提示「未识别到证件照」，经历库仍显示默认 `profile-photo.svg` 与 `profile-photo-upload` 手动入口，但预览不渲染 `.resume-photo` / `.resume-photo-frame`、页头带 `has-no-photo` 收紧；无确认卡片；上传 10×12.5mm 小头像 DOCX（低置信）→ 显示确认卡片「检测到疑似证件照，请确认」，确认前仍是占位剪影，点击 `photo-candidate-accept` 后才写入 `data:image/`；再上传高置信带图 DOCX → 状态提示「保留当前头像」、候选卡片仍展示但现有头像与预览头像保持不变，点击 `photo-candidate-dismiss` 后候选隐藏且原头像不变 |
| 长文本（70 条要点） | 粘贴含个人情况四项、2 条个人优势、70 条要点的长文本 → 预览 `.resume-entry li` 数量为 70（不截断）；自动版式收紧到字号 9pt / 行距 1.2 / 页边距 8mm / 间距 0.8；纸张高度 > 单页 A4，状态提示「内容超出一页，将自动分页（共 N 页）」；保存经历库后 `page.reload()`，姓名/自定义字段/自动版式/超页状态仍在；`page.pdf` 实测 **2 页 A4 594.96×841.92 pt**，所有页提取文本含 `LONGEND1` 与 `LONGEND70`（首尾要点均完整保留） |
| 全程无 console/page 错误 | 收集 `console.error` 与 `pageerror`，全程为空 |

### 4.3 左右对照编辑流程（5 步，全部 ✓）

独立隔离本地服务（独立临时数据目录 + 随机端口 + 无 Key 模拟模式），用虚构人物「林知夏」（电话 138-0000-0000）验证双栏对照、选区格式、取消、保存、刷新与 PDF：

| 步骤 | 验证点 |
|---|---|
| 启动隔离本地服务 | 健康检查 `ok:true`、`ai.mode === 'mock'`；独立临时数据目录，不影响其它流程数据 |
| 双栏对照与定位 | 导入含 3 条要点（含「AI产品需求与方案：根据运营反馈梳理业务指标与分析场景，参与首期需求筛选；设计指标查询链路」与旧 `[[旧重点成果]]` 标记）的虚构简历并新建主简历；断言 `resume-split-view` 为 `display:grid` 且两栏（左预览 >300px、右编辑区 >300px，左栏 `position:sticky`），格式工具栏可见且标题为「正文格式」，预览与右侧编辑区均不显示 `[[` / `]]`，蓝色小标题 `.resume-label` ≥2，旧标记渲染 `.resume-emphasis` 且文本为「旧重点成果」；点击左侧第二条要点后右侧对应 `.rich-line` 聚焦（`is-editor-target`）、左侧对应段落高亮且在预览视口内、左栏在视口可见；在右侧输入「（已核对）」后左侧实时同步、状态变「有未保存修改」、左侧对应位置与左栏保持可见 |
| 选区格式（预览/编辑区） | 在左侧预览选中「梳理业务指标」点 `format-bold` → 仅加粗、无下划线、正文 `rgb(61,61,61)`、小标题仍 `rgb(34,63,114)` 加粗；再选中重叠范围「业务指标与分析场景」点 `format-underline` → 同一条出现仅加粗「梳理」、加粗+下划线「业务指标」、仅下划线「与分析场景」三段，证明范围可调整；选中整段点 `format-clear` → 全部清除且小标题样式仍在；重新选中整段先后点加粗、下划线（保持选区）→ 渲染 `.resume-bold.resume-underline.resume-emphasis`；选中「参与首期需求筛选」加下划线后再点下划线取消 → 该片段不再被任何格式包裹；在右侧富文本行选中「设计指标查询链路」点加粗 → 预览与编辑区同步加粗，存储隐藏原文含 `[[bu:梳理业务指标与分析场景]]` 与 `[[b:设计指标查询链路]]`、取消片段无残留标记，预览/编辑区可见文本仍无标记 |
| 保存/刷新/自动适配/PDF 与手动取消 | 保存简历并刷新重开：右侧追加的「（已核对）」、组合加粗+下划线、编辑区新增加粗、旧 `[[旧重点成果]]` 均保留，已取消片段保持无格式；正文格式色 `rgb(61,61,61)`、加粗 700 + underline，小标题 `rgb(34,63,114)`；预览/编辑区/打印克隆无 `[[`；自动适配字号 >9.5pt、单页 A4、仍为双栏；`jobflow:prepare-print` 后打印克隆保留 `.resume-bold`/`.resume-underline`/`.resume-emphasis`/`.resume-label`；`page.pdf` 实测 **1 页 A4 594.96×841.92 pt**，文本含「梳理业务指标与分析场景」「设计指标查询链路」「旧重点成果」「已核对」且无标记符号；再次手动清除「梳理业务指标与分析场景」格式并保存刷新 → 仍保持无格式，旧重点/同条另一处格式/蓝色小标题不受影响（手动取消不被自动规则覆盖） |
| 全程无 console/page 错误 | 收集 `console.error` 与 `pageerror`，全程为空 |

### 4.4 版式还原与动态章节流程（5 步，全部 ✓）

独立隔离本地服务（独立临时数据目录 + 随机端口 + 无 Key 模拟模式），全程使用合成虚构数据（不包含任何真实简历/头像/联系方式；PDF 由 `tests/unit/pdf-fixture.mjs` 生成）：

| 步骤 | 验证点 |
|---|---|
| 启动隔离本地服务 | 健康检查 `ok:true`、`ai.mode === 'mock'`；独立临时数据目录 |
| 粘贴导入校验回退 | 粘贴含 `个人简介：工作经历`、电话与邮箱粘连、空节及未归属正文的文本 → 状态提示区显示核对项（含「未归类正文」「摘要中混入章节标题」「粘连/拆分」），电话/邮箱拆分保存，摘要中的章节标题被移出，未归属正文保留为自定义章节，空常规章节不出现在预览，无照片时页头 `has-no-photo` 收起 |
| 上传合成 PDF 版式还原 | 上传含可见裁切头像、原文顺序 7 节（个人优势/校园经历/工作经历/获奖经历/项目经历/教育经历/专业技能）的合成 PDF → 自动提取裁切头像填入预览与经历库（无占位）、高置信不显示确认卡片；预览章节顺序与原标题完全一致；2 段个人优势分离且不混入标题；校园经历条目/获奖经历列表/工作经历/项目经历/教育经历数量与要点正确；粗体/下划线渲染为样式而非 `[[ ]]`（预览与导入文本框均无标记）；姓名约 31pt、头像框约 19×27mm 且 border=0/cover、章节标题约 12.5pt、单位列网格比例正确、18/18 小标题统一主题蓝加粗与 0.28em 间隔、正文重点保持深灰+下划线、日期无空格、短横日期使用 `.resume-date-dash` 负边距收紧视觉空隙但不改文字层字符、Bad Case/Client Portal 英文词组 nowrap；状态提示自动提取证件照与自动适配；纸张单页 A4；`page.pdf` **1 页 A4 594.96×841.92 pt**，含头像图片对象、全部章节标题、自定义章节内容且无格式标记、日期连接线正常、PDF 文字层无 U+2E80–U+2EFF 部首且含正常汉字、无多余中英空格 |
| 自定义章节编辑与保存重开 | 修改自定义章节标题「校园实践」与要点为 2 条并实时同步预览；添加空自定义章节时预览隐藏；填写标题「专利经历」与 2 条内容后预览出现；保存经历库并刷新 → 自定义章节标题/要点/列表、章节顺序与头像仍在；重建主简历后点击预览自定义章节行可聚焦右侧对应富文本行；在编辑器修改标题后保存并导出 PDF → 文本含「校园实践…/编辑」「专利经历」「新增一条自定义要点」，PDF 每页 A4、含头像图片对象且无格式标记 |
| 全程无 console/page 错误 | 收集 `console.error` 与 `pageerror`，全程为空 |

### 4.5 简历中心改版与 AI 优化流程（5 步，全部 ✓）

| 步骤 | 覆盖内容 |
|---|---|
| 移除独立编辑卡与默认展开 | 页面仅 4 张卡（导入→预览→AI→版本），无 `#profile-card`/`profile-fold-toggle`/独立「编辑简历内容」标题；粘贴/版式默认折叠，左右对照默认 `is-split` 展开、按钮显示「收起对照编辑」、右侧 `profile-form` 与默认「经历条目」页签可见、4 页签齐全；「基本信息」覆盖姓名/证件照/页头自定义字段，「专业技能」覆盖技能文本与技能小标题行增删，「自定义栏目」覆盖自定义章节添加/删除，「经历条目」覆盖教育/工作/项目添加；点击「收起对照编辑」后右侧 pane、格式工具栏与提示隐藏，预览恢复单列，仅剩 A4 预览与模块顺序/版式微调/导出按钮，再点恢复 |
| 合并导入与模块顺序 | 解析默认按原稿顺序（含自定义栏目），成功文案无字号/页边距参数明细；导入后显示顺序选择，可切「按原稿顺序 / 套用我导入前顺序 / 保存为我的默认顺序」并持久化浏览器偏好；新建主简历继承顺序；模块顺序弹层 ↑↓/预设/重置，应用标 dirty、保存重载保留、不同版本独立顺序 |
| 左右对照与角色 | 默认展开即左右并排（2 列、左/右顺序），选中版本默认进入经历条目页签（个人优势+按顺序经历条目），逐一点击基本信息/专业技能/自定义栏目页签核对完整能力（基本信息/证件照/页头字段、技能与技能小标题行、自定义章节），无旧 `details.editor-meta`；选中文字「设为小标题」呈现主题蓝加粗 + 0.28em 间隔并写入 `[[h:...]]`，再次点击取消；「设为重点」深灰加粗下划线写入 `[[bu:...]]`；右侧改写实时同步并标未保存；保存刷新后预览/编辑区/打印克隆角色与文字保留，PDF A4 无标记文字层 |
| AI 优化 | 拦截 502 模拟 `AI_TIMEOUT` → 持久错误块含已等待/超时/简历未修改 + 重试/本地降级/设置入口；本地降级标「本地规则优化 · 未联网」，含改写/重排/建议补充统计与操作按钮；应用到草稿不发保存请求（无 PUT/POST），标未保存；取消中止加载并丢弃过期响应；mock 保守/策略结果 tab 切换互不丢失；保存为新版本后清空旧结果；替换当前版本需二次确认，取消不发 PUT、确认仅一次 PUT |
| 无报错 | 整个改版流程无 console/page 错误 |

### 4.6 演示站流程（18 步，全部 ✓）

| 步骤 | 验证点 |
|---|---|
| 构建演示站 | `scripts/build-demo.mjs` exit 0；产物齐全；`docs/index.html` 包含 `demo-flag.js`；`docs/demo-data.json` 与 `examples/demo-data.json` 一致 |
| 首页 | `ai-mode-banner` 显示「演示模式」；示例统计与 `examples/demo-data.json` 一致（收藏岗位 4、已沟通 3、已发简历 3、面试中 2、Offer 1）；`dashboard-todos` 有内容、`dashboard-practice-btn` 存在 |
| 简历页（旧版深蓝模板还原） | `resume-list` 可见，`resume-item` 数量 ≥ 3；首屏 `resume-upload-btn` 可见；`layout-font-size` 可见；预览 `.resume-photo` 的 `src` 以 `data:image/` 开头并加载成功；存在 `.name-panel` 与 `.resume-section-title`；**章节标题顺序精确为 `个人优势 / 工作经历 / 项目经历 / 教育经历 / 专业技能`**；计算样式断言左上角姓名 `color: rgb(34, 63, 114)`（`#223F72`）、姓名区 `background: rgb(255,255,255)`（白底，非彩色姓名块）、纸张背景 `rgb(255,255,255)`、左右竖条 `rgb(34,63,114)`、章节标题 `rgb(34,63,114)`、证件照 `border-radius: 0px`（方角）；`resume-page-status` 有单页/超页提示 |
| 岗位页 | `job-list` 可见，`job-item` 数量 ≥ 4，包含示例岗位；`plugin-panel`、`plugin-workbench-url`（等于当前静态站点 origin）、`plugin-job-count` 可见 |
| 投递看板 | `applications-board` 可见，`app-card` 数量 ≥ 4 |
| 模拟面试页 | `interview-setup`、`interview-history` 可见，历史记录 ≥ 2 条 |
| 复盘页 | `review-list` 可见，`review-list-item` ≥ 1 |
| 分析页 | `analytics-funnel` 包含「待投递」与数字；`analytics-weekly` 有内容；4 条投递时无样本不足提示 |
| 设置页 | `settings-mode` 显示 demo/演示；`data-export` 与 `demo-reset` 可见 |
| 演示交互：上传已有简历 | 简历中心首屏「上传已有简历」按钮位于视口内；选择虚构 `.txt` 简历后状态区提示已解析且姓名填为「演示上传用户」；再选择 `.pdf` 文件提示「演示模式仅支持 .txt / .md 文本简历…本地部署版支持 PDF / Word / 图片简历」，且已解析草稿不被清空 |
| 演示交互：上传证件照并刷新 | 初始 `profile-photo-preview` 为 `data:image/`；向 `profile-photo-file` 设置 1×1 PNG 后缩略图变为新的 JPEG data URL 且显示「移除」；点击 `profile-save` 后 `localStorage['jobflow-demo-v2'].profile.basic.photo` 与上传值一致；`page.reload()` 后简历页 `profile-photo-preview` 与预览 `.resume-photo` 仍等于上传后的头像 |
| 演示交互：岗位截图上传 | 岗位中心「插件面板」可见；向 `job-screenshot-file` 选择 1×1 PNG → `job-screenshot-status` 与 toast 显示「演示模式不支持岗位截图识别…本地部署并配置支持图片理解的模型（如 qwen-vl-plus）…粘贴岗位 JD 文本…浏览器插件采集岗位」中文提示，原 JD 草稿保留；无 pageerror |
| 演示交互：新增岗位 | 粘贴虚构 JD → `job-add-parse`（浏览器内模拟解析）→ `job-add-save` → 岗位数量变为 5，包含新公司「示例未来科技有限公司」 |
| 演示交互：模拟 AI | `job-analyze` 后 `job-score` 出现分数；`job-greeting` 后 `job-greeting-text` 文案 ≥ 10 字 |
| 演示交互：推进阶段 | `app-stage-select` 将示例 `todo` 投递推进到 `contacted`，卡片 `data-stage` 更新 |
| 刷新持久化 | 刷新后投递阶段仍为 `contacted`，新增岗位仍在列表；`localStorage['jobflow-demo-v2']` 存在 |
| hash 深链 | 新开页面直接打开 `#/jobs`、`#/applications`、`#/analytics`、`#/settings` 均加载出对应视图（岗位与投递数据来自 localStorage） |
| 零外部请求 / 无 API / 无报错 | 演示站共发出 93 个请求，全部为同源白名单静态资源（`/`、`/app.js`、`/styles.css`、`/views/*`、`/lib/*`、`/assets/*`、`/demo-data.json`、`/demo-flag.js`）；无外部请求、无 `/api/` 请求、无 console/page 错误 |

原 59 步的历史输出摘要如下。本轮 79 步结果见第 2.1 节。

```text
浏览器：本机 Chrome（/Applications/Google Chrome.app/Contents/MacOS/Google Chrome）headless=true
通过 59 步，失败 0 步，跳过 0 步
  插件导入岗位计数：0 → 1
  已捕获插件导入 toast：已从浏览器插件导入新岗位：插件示例科技 · 插件导入测试岗（可在列表中查看）
  直接编辑/重点强调实测：textarea 标记 [[.7/4.0]]，预览 .resume-emphasis 可见且无 [[ ]] 符号
  PDF 实测：1 页，594.96×841.92 pt，图片对象=true
  带图短简历 PDF：1 页，594.96×841.92 pt，图片对象=true
  长文本 PDF：2 页，594.96×841.92 pt，首条=true，末条=true
  左右对照编辑 PDF：1 页，594.96×841.92 pt
  合成版式还原 PDF：1 页，594.96×841.92 pt，头像图片对象=true
  演示站共发出 101 个请求，全部为同源白名单静态资源（无外部请求、无 /api/ 请求）
  375px 首页宽度检查：documentElement.scrollWidth=375, body.scrollWidth=375, innerWidth=375
```

### 4.7 岗位分组、默认简历与历史保护（独立实测）

2026-12-24 执行 `E2E_ONLY=job-resumes npm run test:e2e`，本机无头 Chrome **通过 20 步，失败 0 步，跳过 0 步**。两种后端各 10 步，共用 `tests/e2e/job-resumes.mjs`。可用 `E2E_ONLY=job-resumes-local` 或 `E2E_ONLY=job-resumes-mock` 分别复现。

每个场景使用独立空闲端口、临时数据目录、无 Key 模拟 AI 和全新浏览器上下文。浏览器模拟场景直接在 `web/` 上启用演示模式，使用空白种子和浏览器内模拟后端，拒绝页面向 `/api/` 发请求。两种场景均拦截外部请求并检查控制台及页面异常。本次独立执行未构建 `docs/`。

| 步骤 | 验证内容 |
|---|---|
| 1–2 | 导入虚构 TXT，保存经历库并创建主简历。解析 JD、分析匹配度、生成定制简历和话术，验证生成后停留在岗位页，默认开关关闭。 |
| 3–4 | 启用默认值并刷新，从岗位进入定制版，返回主简历，AI 优化另存到同一岗位。核对原版本、定制 ID 和开关，展开及收起分组，更改归属后移入「未归类」。 |
| 5–6 | 切换岗位检查面试与投递预选。手动改用主简历完成面试并生成报告，改用优化版创建投递并锁定发送快照。 |
| 7–8 | 切换开关，修改已发送版本的名称和正文，刷新后比对投递和面试记录。新面试仍采用发送快照，逐字稿复盘和求职分析可用。 |
| 9–10 | 主简历关联岗位仍独立。定制版改绑后原岗位失效且历史记录保留。导入模拟旧备份，检查开关缺省、版本缺失、跨岗位错绑、已删岗位版本重新归类及预选回退。 |

## 5. 演示站检查

- `npm run build:demo` 正常生成 `docs/`：`index.html`、`app.js`、`styles.css`、`views/*`（含 `resume.css`）、`lib/*`（含 `resume-layout.js`、`resume-format.js` 与新增 `resume-local-parser.js`）、`assets/profile-photo.svg`、`demo-data.json`、`demo-flag.js`、`.nojekyll` 与原有 `*.md` 文档；未手改任何构建产物；`docs/views/jobs.js` 等模板/插件并发文件在构建前后哈希一致。
- 演示模式新增 `POST /jobs/parse-image` 模拟处理：抛出带中文 message 的 `Error`（`演示模式不支持岗位截图识别；本地部署并配置支持图片理解的模型（如 qwen-vl-plus）后可用。也可以直接粘贴岗位 JD 文本体验解析，或安装浏览器插件采集岗位。`），由岗位视图展示在状态行与 toast；不发起网络请求、不产生未捕获异常。
- 演示站无后端：用 Node 静态服务器托管 `docs/` 于随机端口，由 `tests/e2e/demo.mjs` 验证；`npm run check` 对 `docs/index.html` 相对路径与外链的检查未报问题。
- 演示数据（`examples/demo-data.json`）保持原有 4 个岗位、4 条投递、3 条曾达已发简历、2 条曾达面试、1 个 Offer、2 条已完成模拟面试 + 1 条进行中、1 条真实复盘；并为虚构人物「林小满」新增 240×300 浅桃色卡通头像 PNG data URL（纯虚构、抽象桃子+「林」字，data URL 约 19KB）与默认 `layout{fontSize:9.5,lineHeight:1.35,marginMm:10}`，同步到 `profile`、3 份简历 `content` 及投递/面试快照中的 content；JSON 合法且通过 `validateImportData` 校验，投递数 ≥ 3，`weekly.limited=false`。
- 额外手动检查（临时脚本，不属于仓库 E2E）：375px 视口打开演示站简历页 `documentElement.scrollWidth=375`、`body.scrollWidth=375`、`innerWidth=375`，纸张通过 `transform: scale(0.3816)` 缩放到容器宽度不撑破页面；将字号/行距/页边距调到最大（13pt / 1.8 / 25mm）时 `resume-page-status` 切换为超页/自动分页提示，点击「恢复默认」后恢复 9.5pt 并回到「单页范围内」；演示站 `assets/screenshots/resume-layout.png` 已重新截取为 1440×900 双栏对照视图，新增 `assets/screenshots/resume-split-editor.png`（1440×900，纯虚构数据，展示左侧预览选区加粗+下划线、深灰正文、深蓝小标题、顶部「正文格式」工具栏与右侧对应富文本编辑行）。另用 375×812 视口实测演示站简历页：`documentElement.scrollWidth=375`、`body.scrollWidth=375`、`innerWidth=375`，双栏在 ≤1080px 自动堆叠为单列（工具栏 static），无横向溢出、无 console/page 错误。
- 模板配色核对：`web/views/resume.css` 纸张模板区块仅使用深蓝 `#223F72`、辅助灰 `#9A9A9A`、正文深灰 `#3D3D3D`、纯白 `#fff` 及中性阴影，未使用 `#c54934` / `--c-primary` 等应用主题珊瑚/桃色。

## 6. Chrome 扩展检查

本轮 v3.0.0 侧边栏和 MV3 加载结果见第 2.1 节。以下保留旧版弹窗测试记录。

### v2.1.0 历史基线

- 语法与清单校验（真实执行）：

  ```bash
  node --check apps/extension/popup.js
  node --check apps/extension/extract-job.js
  node -e "const m=JSON.parse(require('fs').readFileSync('apps/extension/manifest.json','utf8')); console.log(JSON.stringify({manifest_version:m.manifest_version,name:m.name,version:m.version,permissions:m.permissions,host_permissions:m.host_permissions}))"
  ```

  结果：两个 JS 文件语法通过；`manifest_version=3`、`name="JobFlow 岗位采集助手"`、`version="2.1.0"`、权限 `["activeTab","scripting","storage"]`、`host_permissions=["http://127.0.0.1/*","http://localhost/*","https://www.zhipin.com/*"]`、未请求 `<all_urls>`、未声明缺失的图标文件。

- 功能冒烟（真实执行；使用临时脚本 `/tmp/test-extension-v21.mjs`，不属于仓库测试；Chrome 无头模式 + 静态托管的扩展弹窗页 + 模拟 `chrome.tabs/scripting/storage` API + 真实本机 JobFlow 服务随机端口 4199）结果：**通过 19 步，失败 0 步**：
  - 默认地址 `http://127.0.0.1:4173` 未运行时的连接失败中文提示；设置区齿轮展开/收起与 `aria-expanded`、`label[for]` 可用。
  - 非法地址（非 `http(s)`、含空格、含 `?#`）给出错误提示且不写入 `chrome.storage.local`。
  - 配置工作台地址为 `http://127.0.0.1:4199/` 后自动去掉末尾斜杠并连接成功（显示模拟模式与统计 0/0/0/0）；输入框按 Enter 保存并重新检测；重新打开弹窗可从 `workbenchBase` 恢复地址并自动连接。
  - BOSS 风格岗位页注入 `extract-job.js` 读取标题/公司/地点/薪资/JD/链接；模拟当前标签页读取后预览字段完整；保存成功（`POST /api/jobs`，`/api/state` 出现 `source=extension` 岗位且字段一致）。
  - 「最近从插件保存的岗位」出现刚保存岗位；「在工作台查看该岗位」/最近岗位/快捷入口跳转 URL 正确（`#/jobs?id=job_...` 等）；统计正确（岗位 7 / 投递 1 / 面试中 0 / Offer 0），最近插件岗位 5 条按时间倒序且排除 `manual`。
  - 错误端口：连接状态与保存失败均提示当前地址、`npm start`、4180 示例与「设置」修改方法，按钮变为「重试保存」；改回正确地址后连接恢复并保存成功（岗位数 8）；HTTP 500 显示状态码与服务端信息，点击「重试保存」成功后岗位数 9。
  - Chrome 内置页/未授权页面显示友好提示不崩溃且按钮恢复可用；真实服务关闭后连接/保存给出明确错误与「重试保存」，重启同一端口服务后点击「重试保存」成功（岗位数 10）。
  - 420px 宽度无横向溢出（`innerWidth=420, docScrollWidth=420, bodyScrollWidth=380`）；弹窗全程 `pageerror` 0 条（预期内网络失败/HTTP 500 console 记录 14 条）。
  - 说明：该冒烟通过模拟 Chrome API 验证弹窗逻辑与页面提取脚本，**没有**在真实 `chrome://extensions` 中加载扩展走人工点击，扩展安装与 BOSS 实际页面兼容性仍需人工验证（见第 7 节）。

## 7. 未验证项与已知问题

### 未验证项

- **真实 AI 模型接口**：按规范全程未配置 Key、未调用千问/DeepSeek/OpenAI 等付费接口；`live` 模式仅由单元测试通过注入 `fetchImpl` 验证请求格式、JSON 解析与错误脱敏，「测试连接」对真实服务商的表现未验证。
- **富文本工具栏真实人工交互细节**：选区、加粗/下划线/组合/取消/重叠调整、保存刷新与 PDF 已由无头 Chrome 的程序化 Range 选区与 E2E 断言验证；真实鼠标拖选、触屏/触控板操作、中文输入法（IME）组合输入与从 Word/网页复制带格式内容粘贴（当前按纯文本单行插入）尚未人工逐项体验。
- **真实模型对页头自定义字段/分条优势的抽取**：普通简历的 `resume.structure` 与浏览器演示模式现在始终走本机确定性解析器（即使 live 模式也不调用模型），解析/规范化链路已由单元、API 与 E2E 验证；`resume.optimize`/`resume.tailor` 提示词已要求逐项保留 `customFields`、`sectionOrder`/`sectionTitles`/`customSections`、原序与分条 `summary` 换行，但没有真实付费 Key 对真实模型输出质量做人工评估。
- **本机 PDF 解析的覆盖边界**：已用合成 PDF 与隔离内存环境下的真实个人 PDF 验证常见单栏/分栏简历、四类自定义章节、粗体/下划线、两段优势、页头裁切头像与 PDF 导出；扫描件无文字层、复杂表格/图形化多栏、特殊字体编码或 Word 图片任意裁切可能无法完全还原，仍需人工核对或改用图片简历/粘贴文本。经用户明确许可生成的真实简历未脱敏验收 PDF/逐页 PNG 仅保存在用户指定的私有本地验收目录（不在仓库、演示站、测试夹具、文档、截图或日志中）；仓库与演示站只使用合成虚构数据。
- **岗位 / 简历图片视觉解析（真实付费 Key）**：`POST /api/jobs/parse-image`（`job.vision`）与图片简历导入（`resume.vision`）仅在 live 模式 + 视觉模型下调用多模态接口；请求格式、提示词、mock 模式 `VISION_REQUIRED` 拒绝、错误脱敏与返回结构由单元/API 测试通过注入 `fetchImpl` 验证，**未使用真实付费 Key 调用真实视觉模型（如 `qwen-vl-plus`）验证**；浏览器 E2E 覆盖的是本地模拟模式与演示模式的拒绝/限制提示路径。
- **真实浏览器打印对话框与操作系统打印**：PDF 导出已通过 Playwright `page.pdf()` 在真实 Chromium 打印媒体下验证（单页 A4、姓名文本、嵌入头像图片对象），未在真实 Chrome 界面中人工点击打印对话框逐项确认；打印根节点在预览渲染时预先准备并在 `beforeprint` 重新克隆，`window.print()` 实际弹窗流程仍建议本机人工体验一次。
- **真实证件照文件与超大文件提示**：E2E 使用 1×1 PNG 内存 buffer 验证选择→校验→Canvas 压缩为 JPEG→保存→刷新持久化链路；未使用真实相机/扫描的 1 寸/2 寸 JPG/PNG/WebP 照片（含 >2MB 超大文件）做人工 UI 视觉核对。
- **GitHub Pages 真实线上部署**：本环境未 push/发布，仅通过本地静态服务器验证 `docs/` 作为静态站点可运行；`pages.yml` 工作流未在 GitHub Actions 上实际运行。
- **GitHub Actions 工作流**：`ci.yml`、`pages.yml`、`e2e.yml` 已按 GitHub Actions 语法编写但未在远端运行；`e2e.yml` 依赖 ubuntu-latest 预装 Chrome，实际 runner 环境未验证。
- **Chrome 扩展真实安装**：未在真实 `chrome://extensions` 中人工加载扩展验证；未在真实 BOSS 直聘页面（需登录、页面结构可能变化）验证提取选择器；`extract-job.js` 已对旧版扩展的 BOSS 选择器做适配与容错，另有 JSON-LD/通用选择器兜底；扩展功能由模拟 Chrome API + 真实本地服务验证 19/19 步覆盖。
- **Docker 构建**：`Dockerfile` 与 `docker-compose.yml` 未在本轮执行 `docker build` / `docker compose up`。
- **Windows 启动脚本**：`启动JobFlow.bat` 未在 Windows 上执行；macOS 双击 `启动JobFlow.command` 未人工双击验证（其内容为 `npm start`，与已测试的启动路径一致）。
- **浏览器端 docx / pdf 上传**：E2E 已覆盖「上传已有简历」入口的 `.txt`、DOCX 与合成 PDF 上传（合成 PDF 覆盖版面/自定义章节/裁切头像/格式/自动适配/PDF 导出）；真实个人 PDF 另由隔离临时服务内存验证走完整导入→预览→PDF 流程（不落盘、不出现在本报告/仓库/截图）；仍未对大量真实世界 PDF（扫描件、表格、特殊字体）做系统采样。

### 已修复问题与集成复核

- 演示模式岗位截图：`web/lib/mock-backend.js` 新增 `POST /jobs/parse-image` 模拟处理，抛出带中文 message 的 `Error`（演示限制与替代方案），由岗位视图状态行与 toast 展示；演示站上传截图不发出任何网络请求、无未捕获异常、无 `/api/` 请求。
- `web/lib/mock-backend.js` 演示模式「AI 解析 JD」标题字符串曾被展开成单字关键词的问题保持修复状态（改为与真实后端同源的技能/职能词典匹配并补齐兜底）。
- 岗位分组前的集成复核（历史记录）：`npm test` **138/138** 通过；`npm run check` 通过（扫描 152 个文本文件）；`npm run build:demo` 后 `JOBFLOW_CHROME_PATH=... npm run test:e2e` **59/59** 通过（本地 21 步 + 简历导入回归 5 步 + 左右对照编辑 5 步 + 版式还原与动态章节 5 步 + 简历中心改版与 AI 优化 5 步 + 演示站 18 步，含旧版深蓝模板/原标题保留、个人情况四项/分条优势、自动适配优先级、PDF/DOCX 证件照提取与可见裁切、低置信确认/不覆盖已有头像/无图隐藏预览占位、长文本 2 页 PDF 不截断、合成 PDF 动态自定义章节/格式/编辑保存重开、三行技能小标题、31pt 姓名与页头间距、19×27mm 无边框头像、12.5pt 章节标题、单位列校准、主题蓝加粗小标题与统一 0.28em 间隔、中英数字空格清理与英文词组保留/nowrap、日期连接线与今（教育短横视觉空隙以 `.resume-date-dash` 收紧且文字层保持原字符）、PDF 文字层部首归一与可搜索性、正文左右留白对称、粘贴导入校验提示、桌面双栏左右对照/点击定位/选区独立加粗下划线/设为小标题/设为重点/重叠调整/取消/旧重点兼容/保存刷新/PDF 一致、简化首屏与移除独立编辑卡、左右对照默认展开/收起后只留预览工具条/右侧四页签能力覆盖、合并导入、模块顺序预设/上下移/重置/版本独立顺序/导入顺序选择、AI 持久错误态/取消/本地规则离线降级/模式 tab/前后对比/应用到未保存草稿/保存新版本/替换二次确认/事实与格式角色保护）；`npm_config_offline=true npm run test:clean-install` **7/7** 通过（复制 159 个发布文件，离线 npm install 复测 1.8s；在线 npm registry 连接不稳定，采用本机缓存离线验证）；扩展全部 JS 语法通过、`node --test tests/extension/backend-api.test.mjs` **3/3** 通过（未改动 `apps/extension`）；真实个人 PDF 在隔离临时服务内存中导入并仅以只读方式验证；经用户明确许可导出的未脱敏私有验收 PDF/逐页 PNG 仅保存在指定私有本地验收目录，不进入仓库/演示/测试夹具/日志/文档。

## 8. 复现方式

```bash
# 1) 单元 + API 测试（临时数据目录 + 模拟 AI）
npm test

# 2) 发布检查
npm run check

# 3) 干净安装冒烟（本轮使用本机缓存）
npm_config_offline=true npm run test:clean-install

# 4) 构建演示站 + 全量浏览器 E2E（本机需安装 Google Chrome，无头运行）
npm run build:demo
env -u E2E_ONLY npm run test:e2e

# 5) 扩展静态校验、后端接口、侧边栏与真实 MV3 加载
for f in apps/extension/*.js; do node --check "$f"; done
node --test tests/extension/backend-api.test.mjs
node tests/extension/run.mjs
node tests/extension/mv3-real.mjs
```
