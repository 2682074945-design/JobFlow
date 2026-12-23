# JobFlow 2.0 测试报告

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
| 单元 + API 测试 | `npm test` | ✅ 通过 | **67 个测试全部通过**（67 pass / 0 fail，约 2.0s） |
| 发布前检查 | `npm run check` | ✅ 通过 | `✅ release check passed`，扫描 113 个文本文件，无密钥样式/本机绝对路径/真实手机号/外链问题 |
| 干净安装冒烟 | `npm run test:clean-install` | ✅ 通过 | 复制 116 个发布文件到临时目录；`npm install` 2.0s；健康检查、状态、首页、写入岗位、分析接口 7/7 项通过 |
| 演示站构建 | `npm run build:demo` | ✅ 通过 | 生成 `docs/index.html`、`docs/app.js`、`docs/demo-data.json`、`docs/demo-flag.js`、`docs/.nojekyll` 等，`index.html` 已注入 `demo-flag.js`，`docs/demo-data.json` 与 `examples/demo-data.json` 字节一致 |
| 浏览器 E2E | `npm run test:e2e` | ✅ 通过 | **28 步全部通过**（本地服务 13 步 + 演示站 15 步），0 失败 0 跳过，无 console/page 错误 |
| 扩展语法与 Manifest | `node --check apps/extension/popup.js && node --check apps/extension/extract-job.js` + `JSON.parse(manifest.json)` | ✅ 通过 | 两个 JS 文件语法通过；Manifest V3、版本 2.0.0、权限 `activeTab/scripting/storage`，`host_permissions` 仅 `http://127.0.0.1:4173/*` 与 `https://www.zhipin.com/*` |
| 扩展功能冒烟（临时脚本，非仓库测试） | 见第 6 节 | ✅ 通过 | 模拟 Chrome API + 真实本机服务验证读取、预览、保存失败提示与重试、保存成功（`source: extension`）、概况刷新与快捷打开 |
| `npm ci` 可复现性 | `npm ci --dry-run --no-audit --no-fund` | ✅ 通过 | `up to date`，`package-lock.json` 与 `package.json` 同步 |

## 3. 单元与 API 测试

命令：`npm test`（等价于 `node --test tests/unit/*.test.mjs tests/api/*.test.mjs`）

真实输出摘要：

```text
ℹ tests 67
ℹ suites 0
ℹ pass 67
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms ~2015
```

覆盖范围（按测试文件）：

- `tests/unit/server.test.mjs`：数据模型与规范化、导入校验、store 原子写入与权限、环境变量与磁盘设置优先级、导出/导入备份、路由与请求体限制、txt/md/docx/pdf 解析、mock AI 各任务、AI client（mock/live/错误脱敏/JSON 宽松解析）、简历事实约束。
- `tests/unit/jobs.test.mjs`、`tests/unit/interview.test.mjs`：JD 解析、匹配分析、定制简历、话术、模拟面试评分/追问/报告/复练、复盘提取与分析、分析漏斗 ever/current 规则与周报 limited 规则。
- `tests/api/core.test.mjs`：健康检查、settings 不泄露 Key、mock 模式、数据导出/导入往返、非法导入 400 且不改数据、路径穿越拒绝、静态资源等。
- `tests/api/jobs.test.mjs`、`tests/api/applications.test.mjs`、`tests/api/analytics.test.mjs`、`tests/api/interviews.test.mjs`、`tests/api/reviews.test.mjs`：岗位/投递/分析/面试/复盘全链路 API 行为，包括 `resume_sent` 锁定快照、重复阶段幂等、面试轮次自动推进、漏斗口径、会话持久化（重建 app 后续练）、发送时快照出题等。

## 4. 浏览器端到端测试（E2E）

命令：`npm run test:e2e`（`tests/e2e/run.mjs`）

- 浏览器：本机 Chrome（`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`），无头模式，`playwright-core@1.66.1`。
- 本地服务：`spawn node server/index.mjs`，临时 `JOBFLOW_DATA_DIR`（`fs.mkdtemp`）+ 空闲端口 + `QWEN_API_KEY=''` + `NO_OPEN=1`，等待 `/api/health` 返回 `mode: mock`。
- 失败时自动保存整页截图到系统临时目录（`/var/folders/.../T/jobflow-e2e-shots-*`）；全部通过时不保留截图，不向仓库提交截图。

### 4.1 本地服务流程（13 步，全部 ✓）

| 步骤 | 验证点 |
|---|---|
| 启动本地服务 | 健康检查 `ok:true`，`ai.mode === 'mock'` |
| 首页加载 | `app-shell`、`dashboard-view`、`ai-mode-banner` 可见；横幅提示未配置 API Key / 模拟模式，且不是演示模式；无 console error |
| 简历页 | 在 `profile-form` 填写姓名/方向/邮箱/城市/简介/技能 → `profile-save`（PUT `/api/profile`）→ `resume-new` 新建主简历并显示 `resume-item`、`resume-editor`、`resume-preview` → `resume-save` → 导入文本 `resume-import-parse` 解析（POST `/api/resumes/structure`）解析出姓名「测试用户」→ 再次保存经历库 |
| 岗位页 | 粘贴虚构 JD 到 `job-add-text` → `job-add-parse`（POST `/api/jobs/parse`）解析出标题/公司 → `job-add-save`（POST `/api/jobs`）列表出现岗位 → `job-analyze` 后 `job-score` 出现数字 → `job-tailor` 后 `job-tailored-info` 与链接出现 → `job-greeting` 后 `job-greeting-text` 非空 |
| 投递页 | `app-create` 弹窗选择岗位创建投递（POST `/api/applications`）→ `app-stage-select` 选 `resume_sent` 弹出 `app-resume-pick` 选择简历并确认（POST `.../stage`）→ 卡片显示「发送快照」→ `app-add-interview` 确认（POST `.../interviews`）→ 卡片自动进入 `interviewing` 且显示「1 轮 / 面试中」 |
| 模拟面试页 | 选择岗位、简历、风格、轮次 → `interview-start` → `interview-room` 与 `interview-question` 出现 → `interview-answer` 输入中文回答并 `interview-submit` 两次（每次等待 `interview-log-item` 增加且显示分数）→ `interview-finish` 确认弹窗（`modal-confirm`）→ `interview-report` 出现「综合得分」「已作答 2 题」 |
| 复盘页 | 粘贴中文逐字稿到 `review-transcript` → `review-analyze` → `review-detail` 出现且包含点评内容 |
| 分析页 | `analytics-view`、`analytics-funnel`、`analytics-weekly` 加载；漏斗包含「待投递」与数字；周报内容 ≥ 10 字；仅 1 条投递时显示 `analytics-limitation` 样本不足提示 |
| 设置页 | `settings-view`、`settings-mode` 显示 mock/模拟；`data-export`、`data-import-file` 存在 |
| 刷新持久化 | `page.reload()` 后投递卡片仍在（含新建岗位信息），岗位列表仍包含新增岗位「示例未来科技」 |
| 8 个导航 | 依次点击 `nav-dashboard/resume/jobs/applications/interview/review/analytics/settings`，各视图加载完成，无新增 console/page 错误 |
| 375px 响应式 | 视口 375×812 打开首页：`documentElement.scrollWidth=375`、`body.scrollWidth=375`、`innerWidth=375`，满足 `scrollWidth <= innerWidth + 2` |
| 全程报错检查 | 收集 `console.error` 与 `pageerror`，全程为空 |

### 4.2 演示站流程（15 步，全部 ✓）

| 步骤 | 验证点 |
|---|---|
| 构建演示站 | `scripts/build-demo.mjs` exit 0；产物齐全；`docs/index.html` 包含 `demo-flag.js`；`docs/demo-data.json` 与 `examples/demo-data.json` 一致 |
| 首页 | `ai-mode-banner` 显示「演示模式」；示例统计与 `examples/demo-data.json` 一致（收藏岗位 4、已沟通 3、已发简历 3、面试中 2、Offer 1）；`dashboard-todos` 有内容、`dashboard-practice-btn` 存在 |
| 简历页 | `resume-list` 可见，`resume-item` 数量 ≥ 3 |
| 岗位页 | `job-list` 可见，`job-item` 数量 ≥ 4，包含示例岗位 |
| 投递看板 | `applications-board` 可见，`app-card` 数量 ≥ 4 |
| 模拟面试页 | `interview-setup`、`interview-history` 可见，历史记录 ≥ 2 条 |
| 复盘页 | `review-list` 可见，`review-list-item` ≥ 1 |
| 分析页 | `analytics-funnel` 包含「待投递」与数字；`analytics-weekly` 有内容；4 条投递时无样本不足提示 |
| 设置页 | `settings-mode` 显示 demo/演示；`data-export` 与 `demo-reset` 可见 |
| 演示交互：新增岗位 | 粘贴虚构 JD → `job-add-parse`（浏览器内模拟解析）→ `job-add-save` → 岗位数量变为 5，包含新公司「示例未来科技有限公司」 |
| 演示交互：模拟 AI | `job-analyze` 后 `job-score` 出现分数；`job-greeting` 后 `job-greeting-text` 文案 ≥ 10 字 |
| 演示交互：推进阶段 | `app-stage-select` 将示例 `todo` 投递推进到 `contacted`，卡片 `data-stage` 更新 |
| 刷新持久化 | 刷新后投递阶段仍为 `contacted`，新增岗位仍在列表；`localStorage['jobflow-demo-v2']` 存在 |
| hash 深链 | 新开页面直接打开 `#/jobs`、`#/applications`、`#/analytics`、`#/settings` 均加载出对应视图（岗位与投递数据来自 localStorage） |
| 零外部请求 / 无 API / 无报错 | 演示站共发出 64 个请求，全部为同源白名单静态资源（`/`、`/app.js`、`/styles.css`、`/views/*`、`/lib/*`、`/demo-data.json`、`/demo-flag.js`）；无外部请求、无 `/api/` 请求、无 console/page 错误 |

真实输出摘要：

```text
浏览器：本机 Chrome（/Applications/Google Chrome.app/Contents/MacOS/Google Chrome）headless=true
通过 28 步，失败 0 步，跳过 0 步
  演示站共发出 64 个请求，全部为同源白名单静态资源（无外部请求、无 /api/ 请求）
  375px 首页宽度检查：documentElement.scrollWidth=375, body.scrollWidth=375, innerWidth=375
```

## 5. 演示站检查

- `npm run build:demo` 正常生成 `docs/`：`index.html`、`app.js`、`styles.css`、`views/*`、`lib/*`、`demo-data.json`、`demo-flag.js`、`.nojekyll` 与原有 `*.md` 文档；未手改任何构建产物。
- `npm run check` 已校验 `docs/index.html` 使用相对路径、无外部 CDN/外链资源；`docs/demo-data.json` 与示例数据一致。
- 演示数据（`examples/demo-data.json`）通过 `validateImportData` 校验，并通过 `packages/analytics` 的 `buildAnalytics` 逻辑计算（4 个岗位、4 条投递、3 条曾达已发简历、2 条曾达面试、1 个 Offer、2 条已完成模拟面试 + 1 条进行中、1 条真实复盘；投递数 ≥ 3，`weekly.limited=false`）。
- 演示站无后端：用 Node 静态服务器托管 `docs/` 于随机端口，由 `tests/e2e/demo.mjs` 验证。

## 6. Chrome 扩展检查

- 语法与清单校验（真实执行）：

  ```bash
  node --check apps/extension/popup.js
  node --check apps/extension/extract-job.js
  node -e "JSON.parse(require('fs').readFileSync('apps/extension/manifest.json','utf8'))"
  ```

  结果：全部通过；`manifest_version=3`、`name="JobFlow 2.0 岗位采集助手"`、`version="2.0.0"`、权限 `["activeTab","scripting","storage"]`、`host_permissions=["http://127.0.0.1:4173/*","https://www.zhipin.com/*"]`、未请求 `<all_urls>`、未声明缺失的图标文件（未写 icons）。

- 功能冒烟（使用临时脚本 `/tmp/test-extension.mjs`，不属于仓库测试；Chrome 无头模式 + 模拟 `chrome.tabs/scripting/storage` API + 真实本机 JobFlow 服务 4173）：
  - BOSS 直聘风格详情页（通过路由模拟 `https://www.zhipin.com/job_detail/test.html`）注入 `extract-job.js`：正确提取标题「AI 产品经理」、公司「示例未来科技有限公司」、地点「杭州」、薪资「25-40K·14薪」与 JD 正文，无警告。
  - 通用页面（JSON-LD `JobPosting`）：正确提取标题、公司、地点、薪资、JD 与 URL。
  - 弹窗流程：打开 `popup.html` 后显示「已连接本机工作台（模拟 AI 模式）」；点击「读取当前岗位」填充预览与警告；首次保存模拟网络失败后显示错误并变为「重试保存」；再次点击保存成功（本机 `/api/state` 出现 `source: "extension"` 的岗位），概况刷新显示岗位数 1；「在工作台查看该岗位」「投递看板」按钮生成正确 URL（`#/jobs?id=job_...`、`#/applications`）；弹窗宽度 420px 无横向溢出。
  - 说明：该冒烟通过模拟 Chrome API 验证弹窗逻辑与页面提取脚本，**没有**在真实 `chrome://extensions` 中加载扩展走人工点击，扩展安装与 BOSS 实际页面兼容性仍需人工验证（见第 7 节）。

## 7. 未验证项与已知问题

### 未验证项

- **真实 AI 模型接口**：按规范全程未配置 Key、未调用千问/DeepSeek/OpenAI 等付费接口；`live` 模式仅由单元测试通过注入 `fetchImpl` 验证请求格式、JSON 解析与错误脱敏，「测试连接」对真实服务商的表现未验证。
- **GitHub Pages 真实线上部署**：本环境未 push/发布，仅通过本地静态服务器验证 `docs/` 作为静态站点可运行；`pages.yml` 工作流未在 GitHub Actions 上实际运行。
- **GitHub Actions 工作流**：`ci.yml`、`pages.yml`、`e2e.yml` 已按 GitHub Actions 语法编写但未在远端运行；`e2e.yml` 依赖 ubuntu-latest 预装 Chrome，实际 runner 环境未验证。
- **Chrome 扩展真实安装**：未在 `chrome://extensions` 手动加载扩展测试；未在真实 BOSS 直聘页面（需登录、页面结构可能变化）验证提取选择器；`extract-job.js` 已对旧版扩展的 BOSS 选择器做适配与容错，另有 JSON-LD/通用选择器兜底。
- **Docker 构建**：`Dockerfile` 与 `docker-compose.yml` 未在本轮执行 `docker build` / `docker compose up`。
- **Windows 启动脚本**：`启动JobFlow.bat` 未在 Windows 上执行；macOS 双击 `启动JobFlow.command` 未人工双击验证（其内容为 `npm start`，与已测试的启动路径一致）。
- **浏览器文件上传解析（docx/pdf）**：E2E 中简历导入验证的是粘贴文本解析；docx/pdf 解析由 `tests/unit/server.test.mjs` 以构造的最小文件覆盖，未在浏览器文件选择框中端到端上传真实文件。

### 已修复问题（修复后复测通过）

- `web/lib/mock-backend.js`（owner B）原第 440 行对标题字符串做了展开运算，导致**演示模式**「AI 解析 JD」返回的关键词变成岗位标题单个字符。已改为与真实后端同源的技能/职能词典匹配并补齐兜底；复测示例 JD 解析关键词与真实后端逐项一致（`["产品经理","需求分析","大模型","Prompt","数据分析","用户研究"]`），演示站与本地流程 E2E 28/28 通过。
- 交付前最终复核（协调者执行）：`npm test` 67/67 通过；`npm run check` 通过（扫描 113 个文本文件）；`npm run test:clean-install` 7/7 通过（复制 116 个发布文件）；`npm run build:demo` 后 `npm run test:e2e` 28/28 通过。README 已加入 3 张真实演示站截图（`assets/screenshots/`）。内部开发契约 `SPEC-2.0.md` 已移出公开仓库与 `docs/`。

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
