# JobFlow 测试报告

> 本报告只记录**真实执行过**的命令与结果。测试全部使用系统临时数据目录、虚构测试数据与模拟 AI（`QWEN_API_KEY=''`），未调用任何真实付费模型接口，也未触碰仓库 `data/`。

## 1. 测试环境

| 项目 | 值 |
|---|---|
| 操作系统 | macOS 14.8（x86_64） |
| Node.js | v24.24.0（CI 目标 Node 20，项目要求 ≥ 18） |
| 浏览器 | Google Chrome 159.0.8154.113（无头模式） |
| `playwright-core` | 1.66.1（devDependency） |
| 测试日期 | 2026-12-23 |
| 数据目录 | 系统临时目录（`JOBFLOW_DATA_DIR` / `fs.mkdtemp`），非仓库 `data/` |
| AI 模式 | 无 Key 模拟模式（`mode: mock`） |

## 2. 结果总览

| 检查项 | 执行命令 | 结果 | 摘要 |
|---|---|---|---|
| 单元 + API 测试 | `npm test` | ✅ 通过 | **102 个测试全部通过**（102 pass / 0 fail，约 2.0s），含新增证件照/版式读写、AI 剥离/恢复与导出导入往返测试 |
| 发布前检查 | `npm run check` | ✅ 通过 | `✅ release check passed`，扫描 126 个文本文件，无密钥样式/本机绝对路径/真实手机号/外链问题 |
| 干净安装冒烟 | `npm run test:clean-install` | ✅ 通过 | 复制 **130** 个发布文件到临时目录；`npm install` 1.9s；健康检查、状态、首页、写入岗位、分析接口 7/7 项通过 |
| 演示站构建 | `npm run build:demo` | ✅ 通过 | 生成 `docs/index.html`、`docs/app.js`、`docs/demo-data.json`、`docs/views/resume.css`、`docs/lib/resume-layout.js`、`docs/assets/profile-photo.svg`、`docs/demo-flag.js`、`docs/.nojekyll` 等，`index.html` 已注入 `demo-flag.js`，`docs/demo-data.json` 与 `examples/demo-data.json` 字节一致 |
| 浏览器 E2E | `npm run test:e2e` | ✅ 通过 | **39 步全部通过**（本地服务 21 步 + 演示站 18 步），0 失败 0 跳过，无 console/page 错误；实测 PDF 1 页 A4（594.96×841.92 pt）且含图片对象；直接编辑、重点强调添加/保存/刷新/取消全链路通过 |
| 扩展语法与 Manifest | `node --check apps/extension/popup.js && node --check apps/extension/extract-job.js` + `JSON.parse(manifest.json)` | ✅ 通过 | 两个 JS 文件语法通过；Manifest V3、版本 **2.1.0**、权限 `activeTab/scripting/storage`，`host_permissions` 为 `http://127.0.0.1/*`、`http://localhost/*`、`https://www.zhipin.com/*` |
| 扩展功能冒烟（临时脚本，非仓库测试） | 见第 6 节 | ✅ 通过 | 模拟 Chrome API + 真实本机服务验证 **19/19 步**（可配置工作台地址/任意端口、连接状态/AI 模式/统计、读取预览保存 `source: extension`、最近保存岗位与跳转、错误端口/HTTP 500/服务重启重试、420px 无溢出） |
| `npm ci` 可复现性 | `npm ci --dry-run --no-audit --no-fund` | ✅ 通过 | `up to date in 583ms`，`package-lock.json` 与 `package.json` 同步 |

## 3. 单元与 API 测试

命令：`npm test`（等价于 `node --test tests/unit/*.test.mjs tests/api/*.test.mjs`）

真实输出摘要：

```text
ℹ tests 102
ℹ suites 0
ℹ pass 102
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms ~2029.6
```

覆盖范围（按测试文件）：

- `tests/unit/server.test.mjs`：数据模型与规范化、导入校验、store 原子写入与权限、环境变量与磁盘设置优先级、导出/导入备份、路由与请求体限制、txt/md/docx/pdf 解析、mock AI 各任务、AI client（mock/live/错误脱敏/JSON 宽松解析）、简历事实约束。
- `tests/unit/resume-media.test.mjs`：`emptyProfile`/`normalizeProfile` 的 `basic.photo` 与 `layout` 校验/钳制/默认值、导入校验兼容旧数据与非法值中文报错、`photo` 剥离与恢复、mock optimize/tailor 保留 photo/layout 与 `[[重点]]` 标记。
- `tests/unit/resume-vision.test.mjs`：图片简历识别（扩展名 / data URL）、视觉提示词与错误摘要脱敏、视觉任务 mock 拒绝与 live 多模态请求格式（注入 `fetchImpl`，不调用真实付费模型）。
- `tests/unit/jobs-vision.test.mjs`：岗位截图识别（扩展名 / data URL）、岗位视觉中文提示词、字段清洗与截断、错误摘要与密钥脱敏、`job.vision` live 多模态请求格式与 mock 拒绝。
- `tests/unit/jobs.test.mjs`、`tests/unit/interview.test.mjs`：JD 解析、匹配分析、定制简历、话术、模拟面试评分/追问/报告/复练、复盘提取与分析、分析漏斗 ever/current 规则与周报 limited 规则。
- `tests/api/core.test.mjs`：健康检查、settings 不泄露 Key、mock 模式、数据导出/导入往返、非法导入 400 且不改数据、路径穿越拒绝、静态资源、简历文本与图片导入（图片 mock 返回 400 `VISION_REQUIRED`、注入 `fetchImpl` 验证视觉成功返回 `kind:image + profile` 与错误脱敏）等。
- `tests/api/profile-media.test.mjs`：`PUT /api/profile`、简历 POST/PUT、optimize/tailor、投递快照、导出/导入对 `photo`/`layout` 与 `[[...]]` 的保留；非法 photo/layout 400；live 模式下 AI 请求不携带头像 data URL 且响应恢复源 photo/layout。
- `tests/api/jobs-image.test.mjs`：岗位截图接口 `POST /api/jobs/parse-image` 的格式校验、mock 模式 `VISION_REQUIRED`、注入 `fetchImpl` 的 live 视觉成功返回 `fields`、错误脱敏与不落库。
- `tests/api/jobs.test.mjs`、`tests/api/applications.test.mjs`、`tests/api/analytics.test.mjs`、`tests/api/interviews.test.mjs`、`tests/api/reviews.test.mjs`：岗位/投递/分析/面试/复盘全链路 API 行为，包括 `resume_sent` 锁定快照、重复阶段幂等、面试轮次自动推进、漏斗口径、会话持久化（重建 app 后续练）、发送时快照出题等。

## 4. 浏览器端到端测试（E2E）

命令：`npm run test:e2e`（`tests/e2e/run.mjs`）

- 浏览器：本机 Chrome（`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`），无头模式，`playwright-core@1.66.1`。
- 本地服务：`spawn node server/index.mjs`，临时 `JOBFLOW_DATA_DIR`（`fs.mkdtemp`）+ 空闲端口 + `QWEN_API_KEY=''` + `NO_OPEN=1`，等待 `/api/health` 返回 `mode: mock`。
- 失败时自动保存整页截图到系统临时目录（`/var/folders/.../T/jobflow-e2e-shots-*`）；全部通过时不保留截图，不向仓库提交截图。
- `tests/e2e/lib.mjs` 收集 console error 时附带来源 URL；本地上传岗位截图返回 400 时，测试步骤仅精确提取并移除该请求对应的一条 Chrome 资源级错误（并断言恰好出现 1 条），其它任何 console/page 错误仍会导致失败。

### 4.1 本地服务流程（21 步，全部 ✓）

| 步骤 | 验证点 |
|---|---|
| 启动本地服务 | 健康检查 `ok:true`，`ai.mode === 'mock'` |
| 首页加载 | `app-shell`、`dashboard-view`、`ai-mode-banner` 可见；横幅提示未配置 API Key / 模拟模式，且不是演示模式；无 console error |
| 简历页 | 在 `profile-form` 填写姓名/方向/邮箱/城市/简介/技能 → `profile-save`（PUT `/api/profile`）→ `resume-new` 新建主简历并显示 `resume-item`、`resume-editor`、`resume-preview` → `resume-save` → 导入文本 `resume-import-parse` 解析（POST `/api/resumes/structure`）解析出姓名「测试用户」→ 再次保存经历库 |
| 上传已有简历 | 简历中心首屏可见 `resume-upload-btn`；向 `resume-upload-file` 选择临时目录生成的虚构 `.txt` 简历（含「上传测试用户」「AI 产品经理」）→ 等待 POST `/api/resumes/import` 与 `/api/resumes/structure` 均成功 → `resume-upload-status` 显示「已解析…保存经历库」→ `profile-form [data-bind="basic.name"]` 为「上传测试用户」且求职方向含「AI 产品经理」→ 点击 `profile-save` 保存成功 |
| 证件照上传与旧版排版 | 收起编辑器后向隐藏的 `profile-photo-file` 设置 1×1 PNG（内存 buffer）→ `profile-photo-preview` 与 `profile-photo-remove` 更新 → 点击 `profile-save`（PUT `/api/profile`）→ 断言预览 `.resume-photo` 的 `src` 以 `data:image/` 开头且图片加载成功，预览包含 `.name-panel`（姓名「上传测试用户」）、`.resume-photo-frame`、至少 3 个 `.resume-section-title`，章节标题包含「个人优势 / 工作经历 / 教育经历」且不再出现旧章节名「个人简介 / 教育背景」 |
| 排版设置 | `layout-font-size` 调为 10.5 → 断言 `#resume-preview .resume-paper` 的 `--resume-font-size` 变为 `10.5pt`、字号标签显示 10.5、`resume-page-status` 文案为「单页范围内」或「内容超出一页…」→ 点击 `profile-save` 保存后仍为 10.5pt |
| 新建/优化保留头像与排版 | 点击 `resume-new`（POST `/api/resumes`）→ 预览 `.resume-photo` 为 `data:image/` 且字号 10.5pt、`layout-font-size` 为 10.5 → `resume-save`（PUT `/api/resumes/:id`）后仍保留 → 点击 `btn-optimize-conservative`（POST `/api/resumes/optimize`）并 `optimize-save-new`（POST `/api/resumes`）→ 选中新优化版本后预览、编辑器证件照缩略图与 10.5pt 排版仍在 |
| 直接编辑与重点强调 | 编辑器初始 `resume-dirty-status` 显示「已保存」；修改基本信息求职方向为「AI 产品经理（直接编辑）」→ 预览 `.name-panel` 实时更新且状态变为「有未保存修改」；在要点 textarea（`edit.item.bullets`）中用 `setSelectionRange` 选中一段普通文字，点击通过 `data-emphasis-for` 关联的 `resume-emphasis-toggle`（`data-testid="resume-emphasis-toggle"`）→ textarea 值出现 `[[...]]`、预览渲染 `.resume-emphasis` 且预览/打印克隆均不显示 `[[ ]]` 符号、状态提示「已将所选文字设为加粗＋下划线」→ `resume-save`（PUT）后状态回「已保存」→ `page.reload()` 后点开「保守优化版」确认编辑后的方向与 `[[...]]`、`.resume-emphasis` 仍在 → 在已有重点内部再次设置选区并点击同一按钮 → textarea 与预览均取消标记/重点，提示「已取消所选重点的加粗＋下划线」并保存成功 |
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

### 4.2 演示站流程（18 步，全部 ✓）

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

真实输出摘要：

```text
浏览器：本机 Chrome（/Applications/Google Chrome.app/Contents/MacOS/Google Chrome）headless=true
通过 39 步，失败 0 步，跳过 0 步
  插件导入岗位计数：0 → 1
  已捕获插件导入 toast：已从浏览器插件导入新岗位：插件示例科技 · 插件导入测试岗（可在列表中查看）
  直接编辑/重点强调实测：textarea 标记 [[.7/4.0]]，预览 .resume-emphasis 可见且无 [[ ]] 符号
  PDF 实测：1 页，594.96×841.92 pt，图片对象=true
  演示站共发出 93 个请求，全部为同源白名单静态资源（无外部请求、无 /api/ 请求）
  375px 首页宽度检查：documentElement.scrollWidth=375, body.scrollWidth=375, innerWidth=375
```

## 5. 演示站检查

- `npm run build:demo` 正常生成 `docs/`：`index.html`、`app.js`、`styles.css`、`views/*`（含新增 `resume.css`）、`lib/*`（含新增 `resume-layout.js`）、`assets/profile-photo.svg`、`demo-data.json`、`demo-flag.js`、`.nojekyll` 与原有 `*.md` 文档；未手改任何构建产物。
- 演示模式新增 `POST /jobs/parse-image` 模拟处理：抛出带中文 message 的 `Error`（`演示模式不支持岗位截图识别；本地部署并配置支持图片理解的模型（如 qwen-vl-plus）后可用。也可以直接粘贴岗位 JD 文本体验解析，或安装浏览器插件采集岗位。`），由岗位视图展示在状态行与 toast；不发起网络请求、不产生未捕获异常。
- 演示站无后端：用 Node 静态服务器托管 `docs/` 于随机端口，由 `tests/e2e/demo.mjs` 验证；`npm run check` 对 `docs/index.html` 相对路径与外链的检查未报问题。
- 演示数据（`examples/demo-data.json`）保持原有 4 个岗位、4 条投递、3 条曾达已发简历、2 条曾达面试、1 个 Offer、2 条已完成模拟面试 + 1 条进行中、1 条真实复盘；并为虚构人物「林小满」新增 240×300 浅桃色卡通头像 PNG data URL（纯虚构、抽象桃子+「林」字，data URL 约 19KB）与默认 `layout{fontSize:9.5,lineHeight:1.35,marginMm:10}`，同步到 `profile`、3 份简历 `content` 及投递/面试快照中的 content；JSON 合法且通过 `validateImportData` 校验，投递数 ≥ 3，`weekly.limited=false`。
- 额外手动检查（临时脚本，不属于仓库 E2E）：375px 视口打开演示站简历页 `documentElement.scrollWidth=375`、`body.scrollWidth=375`、`innerWidth=375`，纸张通过 `transform: scale(0.3816)` 缩放到容器宽度不撑破页面；将字号/行距/页边距调到最大（13pt / 1.8 / 25mm）时 `resume-page-status` 切换为「内容超出一页，可调小字号/行距或精简内容」，点击「恢复默认」后恢复 9.5pt 并回到「单页范围内」；演示站 `assets/screenshots/resume-layout.png` 已重新截取为 1440×900 深蓝模板（白底左上角姓名 + 方角头像）。
- 模板配色核对：`web/views/resume.css` 纸张模板区块仅使用深蓝 `#223F72`、辅助灰 `#9A9A9A`、正文深灰 `#3D3D3D`、纯白 `#fff` 及中性阴影，未使用 `#c54934` / `--c-primary` 等应用主题珊瑚/桃色。

## 6. Chrome 扩展检查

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
- **岗位 / 简历图片视觉解析（真实付费 Key）**：`POST /api/jobs/parse-image`（`job.vision`）与图片简历导入（`resume.vision`）仅在 live 模式 + 视觉模型下调用多模态接口；请求格式、提示词、mock 模式 `VISION_REQUIRED` 拒绝、错误脱敏与返回结构由单元/API 测试通过注入 `fetchImpl` 验证，**未使用真实付费 Key 调用真实视觉模型（如 `qwen-vl-plus`）验证**；浏览器 E2E 覆盖的是本地模拟模式与演示模式的拒绝/限制提示路径。
- **真实浏览器打印对话框与操作系统打印**：PDF 导出已通过 Playwright `page.pdf()` 在真实 Chromium 打印媒体下验证（单页 A4、姓名文本、嵌入头像图片对象），未在真实 Chrome 界面中人工点击打印对话框逐项确认；打印根节点在预览渲染时预先准备并在 `beforeprint` 重新克隆，`window.print()` 实际弹窗流程仍建议本机人工体验一次。
- **真实证件照文件与超大文件提示**：E2E 使用 1×1 PNG 内存 buffer 验证选择→校验→Canvas 压缩为 JPEG→保存→刷新持久化链路；未使用真实相机/扫描的 1 寸/2 寸 JPG/PNG/WebP 照片（含 >2MB 超大文件）做人工 UI 视觉核对。
- **GitHub Pages 真实线上部署**：本环境未 push/发布，仅通过本地静态服务器验证 `docs/` 作为静态站点可运行；`pages.yml` 工作流未在 GitHub Actions 上实际运行。
- **GitHub Actions 工作流**：`ci.yml`、`pages.yml`、`e2e.yml` 已按 GitHub Actions 语法编写但未在远端运行；`e2e.yml` 依赖 ubuntu-latest 预装 Chrome，实际 runner 环境未验证。
- **Chrome 扩展真实安装**：未在真实 `chrome://extensions` 中人工加载扩展验证；未在真实 BOSS 直聘页面（需登录、页面结构可能变化）验证提取选择器；`extract-job.js` 已对旧版扩展的 BOSS 选择器做适配与容错，另有 JSON-LD/通用选择器兜底；扩展功能由模拟 Chrome API + 真实本地服务验证 19/19 步覆盖。
- **Docker 构建**：`Dockerfile` 与 `docker-compose.yml` 未在本轮执行 `docker build` / `docker compose up`。
- **Windows 启动脚本**：`启动JobFlow.bat` 未在 Windows 上执行；macOS 双击 `启动JobFlow.command` 未人工双击验证（其内容为 `npm start`，与已测试的启动路径一致）。
- **浏览器端 docx / pdf 上传**：E2E 已覆盖「上传已有简历」入口的 `.txt` 上传、自动解析填入经历库与保存；docx/pdf 解析由 `tests/unit/server.test.mjs` 以构造的最小文件覆盖，未在浏览器文件选择框中端到端上传真实 docx/pdf 文件。

### 已修复问题与集成复核

- 演示模式岗位截图：`web/lib/mock-backend.js` 新增 `POST /jobs/parse-image` 模拟处理，抛出带中文 message 的 `Error`（演示限制与替代方案），由岗位视图状态行与 toast 展示；演示站上传截图不发出任何网络请求、无未捕获异常、无 `/api/` 请求。
- `web/lib/mock-backend.js` 演示模式「AI 解析 JD」标题字符串曾被展开成单字关键词的问题保持修复状态（改为与真实后端同源的技能/职能词典匹配并补齐兜底）。
- 本轮集成复核（真实执行）：`npm test` 102/102 通过；`npm run check` 通过（扫描 126 个文本文件）；`npm run build:demo` 后 `npm run test:e2e` **39/39** 通过（本地 21 步 + 演示站 18 步，含旧版深蓝模板章节顺序/白底姓名/深蓝配色断言、直接编辑 + 重点强调添加/保存/刷新/取消与 PDF 实测 1 页 A4 594.96×841.92 pt 且嵌入头像图片对象）；`npm run test:clean-install` 7/7 通过（复制 130 个发布文件，npm install 1.9s）；扩展静态校验通过；扩展功能冒烟 19/19 通过；`npm ci --dry-run` 通过。

## 8. 复现方式

```bash
# 1) 单元 + API 测试（临时数据目录 + 模拟 AI）
npm test

# 2) 发布检查
npm run check

# 3) 干净安装冒烟
npm run test:clean-install

# 4) 构建演示站 + 浏览器 E2E（本机需安装 Google Chrome；无头运行）
npm run build:demo
npm run test:e2e

# 5) 扩展静态校验
node --check apps/extension/popup.js
node --check apps/extension/extract-job.js
node -e "JSON.parse(require('fs').readFileSync('apps/extension/manifest.json','utf8')); console.log('manifest ok')"
```
