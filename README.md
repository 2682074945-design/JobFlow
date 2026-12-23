# JobFlow

> 本地优先、自带 API Key 的 AI 求职全流程工作台：个人经历库 → 简历版本 → 岗位中心 → 投递看板 → AI 模拟面试 → 真实面试复盘 → 求职分析，一条链路走完。

`Node.js ≥ 18` · `零构建原生 ES Modules` · `本地优先` · `模拟 AI 开箱即用` · `MIT`

## 在线体验（GitHub Pages 演示）

无需安装、无需后端、不发起任何外部请求：

**<https://2682074945-design.github.io/JobFlow/>**

仓库地址：<https://github.com/2682074945-design/JobFlow>

演示站使用纯虚构示例数据（`examples/demo-data.json`）与浏览器内模拟 AI，可直接体验全部页面与主要流程（新建简历、解析岗位、生成定制简历与话术、推进投递、模拟面试、复盘分析等）；演示模式下的改动保存在浏览器 `localStorage`，设置页可一键重置演示数据。

**启用 GitHub Pages 的最简方法**：把仓库推送到 GitHub 后，进入仓库 `Settings → Pages → Build and deployment → Source: Deploy from a branch`，选择分支 `main`、目录 `/docs`，保存后等待 1–2 分钟即可通过上面的地址访问（`docs/` 由 `npm run build:demo` 生成并随仓库提交）。也可以在 `Settings → Pages → Source` 选择 `GitHub Actions`，再手动运行仓库里的 `Deploy Pages` 工作流。

## 界面预览

以下截图均由 `docs/` 演示站（1440×900，纯虚构示例数据 + 浏览器内模拟 AI）实际渲染截取，不含任何真实个人数据：

**首页 · 仪表盘**：今日统计、待办与即将到来的面试

![首页仪表盘](assets/screenshots/dashboard.png)

**求职分析**：投递漏斗、AI 周报、方向与简历版本转化

![求职分析](assets/screenshots/jobs-or-analytics.png)

**AI 模拟面试**：按岗位与简历配置模拟面试，支持历史记录、续练与报告

![AI 模拟面试](assets/screenshots/interview-or-applications.png)

**简历中心 · 旧版深蓝 A4 排版与证件照**：参考旧版 PDF 模板（主色 `#223F72`、白底左上角深蓝姓名、方角证件照），字号、行距、页边距可调

![简历中心排版](assets/screenshots/resume-layout.png)

## 功能亮点

| 模块 | 能做什么 |
|---|---|
| **首页（仪表盘）** | 今日概览：待投递/已沟通/已发简历/面试中/Offer 统计、今日待办、近期动态、快捷开始模拟面试 |
| **经历与简历** | 上传已有简历：PDF / Word(.docx) / TXT / Markdown，配置视觉模型后支持 JPG/PNG/WebP 截图，自动解析填入经历库；维护个人经历库（教育/实习/项目）并上传/更换/移除证件照头像；生成主简历、保守/策略优化版与岗位定制简历；简历编辑器支持直接改文字并实时预览、选中文字点「重点强调」（加粗＋下划线、`[[...]]` 标记保留）；按旧版 PDF 模板还原深蓝 A4 简历排版（主色 `#223F72`、白底左上角姓名、方角证件照、章节名 个人优势/工作经历/项目经历/教育经历/专业技能、字号/行距/页边距可调、单页提示）；PDF 导出保留头像与深蓝版式并保留修改记录 |
| **岗位中心** | 手动粘贴岗位 JD、上传岗位截图（PNG/JPG/WebP，需配置视觉模型）识别填入，或使用浏览器扩展采集；AI 解析岗位字段与关键词；匹配度分析（分数/匹配项/差距/建议）；一键生成定制简历与打招呼话术 |
| **投递看板** | 6 阶段看板（待投递/已沟通/已发简历/面试中/Offer/未通过）；阶段推进记录事件；进入「已发简历」时自动锁定当时的简历快照；添加面试轮次与备注 |
| **AI 模拟面试** | 按岗位、简历与风格（温和/标准/压力）出题，逐题作答即时评分（内容/结构/论据/深度/表达五维）与追问，结束后生成总分报告与复练建议；支持续练与一键复练 |
| **面试复盘** | 粘贴真实面试逐字稿，AI 提取问答并生成整体评分、逐题点评与改进版回答 |
| **求职分析** | 投递漏斗（历史到达/当前分布）、方向转化率、简历版本表现、打招呼回复情况、模拟面试五维与趋势、周报总结与行动建议 |
| **设置** | 配置通义千问或任意 OpenAI 兼容接口的 API Key / Base URL / 模型；测试连接；数据导出与导入备份；演示模式重置 |

> 不填 API Key 也能使用全部页面与流程：AI 功能会返回确定性的中文模拟结果，并在页面顶部提示「模拟模式」。填写 Key 后同一套界面即切换为真实大模型。

## 快速开始（本地）

环境要求：**Node.js ≥ 18**（开发验证使用 Node 24）。运行时依赖只有 `mammoth`（解析 docx）与 `pdfjs-dist`（解析 PDF），无原生编译依赖。

```bash
git clone https://github.com/2682074945-design/JobFlow.git
cd JobFlow
npm install
npm start
```

启动后会自动打开 <http://127.0.0.1:4173/>（仅监听本机回环地址）。

- **macOS**：也可以直接双击 `启动JobFlow.command`。
- **Windows**：也可以直接双击 `启动JobFlow.bat`。
- **Docker**：

  ```bash
  docker compose up -d
  # 打开 http://127.0.0.1:4173/ ，数据保存在本机 ./data
  ```

### 配置 AI（可选）

- 不填 Key：自动进入**模拟模式**，所有 AI 操作返回确定性中文结果，适合先体验流程与界面。
- 真实模型（推荐通义千问）：启动后打开 `设置`，填入阿里云百炼 API Key 并点击「保存设置」「测试连接」；或者复制 `.env.example` 为 `.env`，填写 `QWEN_API_KEY` 后重启服务。
- Key 只保存在本机 `data/settings.json`（文件权限 `0600`），浏览器接口只返回掩码，不会返回明文。
- 图片简历（JPG / PNG / WebP 截图）需要配置支持图片理解的视觉模型（如 `qwen-vl-plus`）并在 live 模式下解析；模拟模式与演示站不支持图片简历，可用 `.txt` / `.md` 文本或粘贴文本。
- 岗位截图识别（PNG / JPG / WebP）同样需要配置视觉模型并在 live 模式下使用；未配置 Key 的模拟模式与演示站会提示改用粘贴 JD 文本或浏览器插件。

### 常用命令

| 命令 | 作用 |
|---|---|
| `npm start` | 启动本地服务并打开浏览器（等价于 `node scripts/start.mjs`） |
| `npm run dev` | 启动本地服务但不自动打开浏览器 |
| `npm test` | 运行单元测试与 API 测试（`node --test`，全程使用临时数据目录与模拟 AI，不调用真实付费模型） |
| `npm run test:e2e` | 用本机 Chrome + `playwright-core` 跑浏览器端到端测试（本地服务器流程 + 演示站流程） |
| `npm run build:demo` | 重新生成 GitHub Pages 演示站到 `docs/`（替换 `examples/demo-data.json` 后需执行） |
| `npm run test:clean-install` | 在系统临时目录中模拟陌生用户干净安装、启动并做接口冒烟 |
| `npm run check` | 发布前检查：密钥样式、本机绝对路径、真实手机号、必需文件与演示页外链 |

更多说明见 [docs/USAGE.md](docs/USAGE.md)、[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、[docs/DEPLOY.md](docs/DEPLOY.md)。

## 浏览器插件（可选）

`apps/extension/` 提供零构建的 Chrome（Manifest V3）岗位采集扩展 v2.1，与主站完全解耦：

- **任意本机端口**：不再写死端口；打开插件弹窗右上角齿轮「设置」，把工作台地址改为当前地址（如 `http://127.0.0.1:4180`）并点击「保存并重新检测」即可，无需修改扩展代码。
- **连接状态与最近保存岗位**：显示工作台连接状态、AI 模式（模拟 / 已连接模型）、岗位/投递/面试/Offer 概况与「最近从插件保存的岗位」；保存成功后可直接点击「在工作台查看该岗位」跳转 `#/jobs?id=...`。
- **工作台自动刷新**：保存时写入 `POST /api/jobs`（`source: "extension"`）；工作台岗位中心会显示「浏览器扩展」来源徽章并自动轮询刷新（约 5 秒，窗口聚焦/页面可见时也触发），无需手动刷新页面。
- **权限边界**：仅请求 `activeTab`、`scripting`、`storage` 与 `http://127.0.0.1/*`、`http://localhost/*`、`https://www.zhipin.com/*`，不接触 API Key、不读取聊天记录和浏览历史、不自动发送消息或投递。安装与配置步骤见 [apps/extension/README.md](apps/extension/README.md)。

## 架构一览

```text
┌──────────────────────────── 浏览器（零构建原生 ES Modules） ────────────────────────────┐
│  web/index.html · app.js（hash 路由） · styles.css · lib/(dom/ui/store/mock-backend)     │
│  views/  dashboard · resume · jobs · applications · interview · review · analytics · settings │
│                                                                                         │
│  本地模式：fetch('./api/...')  ──────────────┐      演示模式：window.__JOBFLOW_DEMO__=true │
│                                              │      → mock-backend.js（localStorage 持久化）│
└──────────────────────────────────────────────┼──────────────────────────────────────────┘
                                               ▼
┌──────────────────────── 本机 Node 服务（127.0.0.1:4173） ────────────────────────┐
│ server/index.mjs（静态文件 + API 路由）  server/routes/*（settings/profile/resumes/   │
│ jobs/applications/analytics/interviews/reviews/data）                              │
│ server/store.mjs（data/*.json 原子写入）   server/parsers.mjs（txt/md/docx/pdf）      │
│ server/ai.mjs → packages/ai/client.mjs（live: OpenAI 兼容接口 / mock: 确定性模拟）    │
│ packages/resume · jobs · interview · analytics · knowledge · shared                  │
└────────────────────────────────────────────────────────────────────────────────────┘
        ▲ 可选：apps/extension（Chrome MV3 扩展示例，手动读取当前岗位并 POST /api/jobs）
```

- **数据模型**：单一 `schemaVersion: 2`，包含 `profile`、`resumes`、`jobs`、`applications`、`interviews`、`reviews` 六个区段，全部以 JSON 文件保存在本机 `data/`。
- **AI 层**：所有 AI 能力统一通过 `packages/ai/client.mjs` 的 `chat({ task, payload })` 调用；无 Key 时路由到 `packages/ai/mock/*` 的确定性中文模拟实现，有 Key 时请求 `${baseUrl}/chat/completions` 并解析 JSON。
- **演示站**：`npm run build:demo` 把 `web/**`、`examples/demo-data.json`、`docs/demo-flag.js` 写入 `docs/`，前端在演示模式下把 API 请求交给浏览器内模拟后端，不发出任何外部网络请求。
- **两套入口共用同一份前端代码**，本地与 GitHub Pages 行为一致，区别只在数据来源。

## 隐私与数据说明

- **本地优先**：个人经历、简历、岗位、投递记录、面试与复盘全部保存在本机 `data/` 目录（或环境变量 `JOBFLOW_DATA_DIR` 指定的目录）；服务只监听 `127.0.0.1`，不对局域网或公网开放。
- **API Key 只存本机**：Key 写入 `data/settings.json`（`0600` 权限）或从环境变量读取；不会写入导出备份，也不会通过接口返回明文。
- **AI 会发送哪些资料**：上传的简历与岗位截图在本机读取，不会上传到外部服务器；只有当你主动触发某个 AI 功能时，才会把该功能所需的资料（例如简历文本/图片简历、岗位截图、岗位 JD、你的回答或复盘逐字稿以及当前请求的提示词）发送到你配置的模型服务（默认阿里云百炼千问兼容接口）；不调用 AI 时不会联网。
- **演示站零外联**：GitHub Pages 演示模式下不请求任何 `/api/` 或外部地址，数据仅存在浏览器 `localStorage`。
- **示例数据纯虚构**：`examples/demo-data.json`、文档与测试中的姓名、公司、学校、邮箱（`example.com`）、手机号（`13800000000`）、业绩数字均为虚构演示内容。
- **浏览器扩展**：可选安装，只在你点击时读取当前页可见岗位内容；不接触 API Key，不读取聊天记录或浏览历史，不自动发送消息或投递。

## 常见问题

**Q：不填 API Key 为什么也能用？**
A：无 Key 时服务处于 `mock`（模拟）模式，AI 任务由内置的确定性规则生成中文结果并标注来源，方便离线体验完整流程；页面顶部会显示「模拟模式」提示。配置 Key 后自动切换为 `live` 模式，无需改代码。

**Q：如何接入 DeepSeek、OpenAI 或其他 OpenAI 兼容接口？**
A：在「设置」中填写对应的 API Key、Base URL 与文本模型名即可，例如 DeepSeek：`https://api.deepseek.com/v1` / `deepseek-chat`；OpenAI：`https://api.openai.com/v1` / `gpt-4o-mini`（以服务商当前文档为准）。也可以使用 `.env` 中的 `QWEN_API_KEY`、`QWEN_BASE_URL`、`QWEN_TEXT_MODEL` 覆盖默认值。只要接口兼容 `POST {baseUrl}/chat/completions` 与 `Authorization: Bearer <key>` 即可工作。

**Q：如何修改服务端口？**
A：启动前设置环境变量 `PORT`，例如 `PORT=4180 npm start`（Windows PowerShell：`$env:PORT=4180; npm start`），然后访问 `http://127.0.0.1:4180/`。如使用浏览器扩展，无需改代码：打开插件右上角「设置」，把工作台地址改为 `http://127.0.0.1:4180` 并点击「保存并重新检测」即可（扩展已授权 `127.0.0.1/*` 与 `localhost/*` 任意端口；只有改用非 `127.0.0.1`/`localhost` 主机名时才需自行添加 host 权限）。

**Q：需要微信小程序、微信云开发或 Chrome 扩展吗？**
A：都不需要。Web 工作台承担全部核心功能；`apps/extension` 只是可选的岗位采集小工具，不安装不影响任何页面与流程。本项目不依赖微信配置、Dify 或任何在线 CDN / 外链字体。

**Q：数据怎么备份和迁移？**
A：设置页「数据备份」可导出完整 JSON；导入时会先自动备份当前数据到 `data/backups/`，校验失败不会改动现有数据。也可以直接复制整个 `data/` 目录。

**Q：上传简历支持哪些格式？图片简历需要什么配置？**
A：本地部署版支持 PDF / Word(.docx) / TXT / Markdown；JPG / PNG / WebP 截图需要在「设置」中配置支持图片理解的视觉模型（如 `qwen-vl-plus`）并在 live 模式下解析。演示模式（GitHub Pages）仅支持 `.txt` / `.md` 文本上传与粘贴文本；扫描件 PDF 提取不到文字时，可改用图片简历（需视觉模型）或直接粘贴文本。

**Q：演示站为什么不能调用真实模型？**
A：演示站是纯静态站点（GitHub Pages），没有后端，也不会索要或保存 API Key；它用示例数据与浏览器内模拟 AI 展示完整界面与交互。需要真实 AI 时请在本地运行 `npm start` 并填入自己的 Key。

## 致谢与许可证

- 感谢所有开源依赖与工具：Node.js、`mammoth`、`pdfjs-dist`、`playwright-core` 等。
- 本项目基于 [MIT License](LICENSE) 开源。示例数据、界面文案与业绩数字均为虚构演示内容，不代表任何真实个人或公司。
