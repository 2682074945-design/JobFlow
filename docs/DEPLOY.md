# JobFlow 部署指南

JobFlow 有两种使用形态：

1. **本地部署（完整功能，推荐）**：在本机运行 Node 服务，数据保存在本机 `data/`，可配置自己的 API Key 使用真实模型。
2. **GitHub Pages 静态演示站（零后端）**：把 `docs/` 目录发布为静态站点，使用虚构示例数据与浏览器内模拟 AI，适合在线展示与体验。

---

## 1. 本地部署

### 1.1 直接运行（推荐）

要求：**Node.js ≥ 18**（开发验证使用 Node 24）。

```bash
npm install
npm start
```

- 启动后访问 <http://127.0.0.1:4173/>（服务只监听本机回环地址 `127.0.0.1`）。
- 可用环境变量：
  - `PORT`：监听端口，默认 `4173`。如使用浏览器插件，更换端口后无需修改扩展代码，在插件弹窗右上角「设置」中填写新的工作台地址（如 `http://127.0.0.1:4180`）即可（见 `apps/extension/README.md`）。
  - `JOBFLOW_DATA_DIR`：数据目录，默认项目根目录下的 `data/`。
  - `NO_OPEN=1`：不自动打开浏览器。
  - `QWEN_API_KEY`（或 `DASHSCOPE_API_KEY`）、`QWEN_BASE_URL`、`QWEN_TEXT_MODEL`、`QWEN_VISION_MODEL`：AI 默认配置（也可在页面「设置」中填写，磁盘设置优先于环境变量）。
- `npm start`（`scripts/start.mjs`）会检查 Node 版本、在缺少 `node_modules` 且存在依赖时自动执行 `npm install`，然后启动服务并打开浏览器。
- macOS 可双击 `启动JobFlow.command`；Windows 可双击 `启动JobFlow.bat`。
- 想让局域网内其他设备访问（**不推荐**，会暴露本机数据与 Key 使用能力）：需要自行修改监听地址并注意安全；默认配置仅本机可访问。

### 1.2 无需 Key 的模拟模式

不配置任何 Key 即可启动并使用全部页面：AI 功能返回确定性中文模拟结果，页面顶部显示「模拟模式」横幅。需要真实模型时在「设置」填入 API Key 并保存，或使用 `.env`（参考 `.env.example`）。真实模型接口需兼容 `POST {baseUrl}/chat/completions` 与 `Authorization: Bearer <key>`（如阿里云百炼千问、DeepSeek、OpenAI 等）。

### 1.3 数据与备份

- 所有数据保存在 `data/`（`profile.json`、`resumes.json`、`jobs.json`、`applications.json`、`interviews.json`、`reviews.json`、`settings.json`），写入采用临时文件 + rename 的原子替换。
- `settings.json` 含 API Key，权限为 `0600`，请勿提交到版本库；`.gitignore` 已忽略 `data/`、`.env` 等。
- 设置页可导出/导入完整 JSON 备份；导入前会自动把当前数据备份到 `data/backups/`。
- 目录迁移时复制整个 `data/` 即可（注意 Key 也会一起迁移）。

### 1.4 常用校验命令

```bash
npm test                  # 单元 + API 测试（临时数据目录 + mock AI）
npm run check             # 发布前敏感信息与产物检查
npm run test:clean-install # 在临时目录做干净安装与启动冒烟
npm run build:demo        # 重新生成 docs/ 演示站
npm run test:e2e          # 浏览器 E2E（需本机 Chrome）
```

---

## 2. GitHub Pages 演示部署

`docs/` 目录就是可直接托管的静态演示站，由 `npm run build:demo` 生成（包含 `web/**`、`examples/demo-data.json`、`demo-flag.js`、`.nojekyll` 与文档 Markdown）。

### 2.1 最简方式：Deploy from a branch

1. 确保 `docs/` 最新（修改 `web/` 或 `examples/demo-data.json` 后执行 `npm run build:demo` 并提交）。
2. 把仓库推送到 GitHub（`main` 分支）。
3. 打开仓库 `Settings → Pages → Build and deployment`。
4. `Source` 选择 **`Deploy from a branch`**，分支选择 **`main`**，目录选择 **`/docs`**，点击 Save。
5. 等待 1–2 分钟构建完成，访问：

   ```text
   https://<你的 GitHub 用户名>.github.io/<仓库名>/
   ```

   例如仓库名为 `JobFlow`，地址为 `https://<用户名>.github.io/JobFlow/`。

### 2.2 可选方式：GitHub Actions 工作流

仓库提供 `.github/workflows/pages.yml`（手动触发），使用 `actions/configure-pages`、`actions/upload-pages-artifact`（上传 `docs/`）与 `actions/deploy-pages`：

1. 在 `Settings → Pages → Source` 选择 **`GitHub Actions`**。
2. 在 Actions 页面手动运行 `Deploy Pages` 工作流；部署完成后页面地址会显示在工作流输出中。
3. 如希望每次 `push main` 自动部署，取消 `pages.yml` 中 `push` 触发器的注释即可。

> 注意：`pages.yml` 与「Deploy from a branch」是两种互斥的 Pages 发布来源；如果使用 branch 方式，不必运行该工作流。

### 2.3 演示站特性与限制

- `docs/demo-flag.js` 设置 `window.__JOBFLOW_DEMO__ = true`，前端检测到后使用浏览器内 `web/lib/mock-backend.js`，不请求 `/api/`，不发起任何外部网络请求，不索要 API Key。
- 初始数据来自 `docs/demo-data.json`（即 `examples/demo-data.json`）；改动保存在浏览器 `localStorage`，设置页可重置演示数据。
- 演示模式上传已有简历仅支持 `.txt` / `.md` 文本（不支持 `.pdf` / `.docx` / 图片简历，会给出演示限制提示），也可直接粘贴纯文本；AI 结果为确定性模拟。
- 演示模式不支持岗位截图识别（上传 PNG/JPG/WebP 会提示演示限制，可改用粘贴岗位 JD 文本或体验浏览器插件说明面板），AI 结果为确定性模拟。
- 首次发布若 404：确认 Pages 已启用、分支/目录选择正确、仓库为 Public（或当前账号有 Pages 权限）；`.nojekyll` 可避免 Jekyll 忽略以下划线开头的路径。

### 2.4 其它静态托管

`docs/` 是纯静态文件，也可以部署到任意静态托管（对象存储、Nginx、Caddy 等）。注意：

- 保持相对路径（`build:demo` 生成的文件已使用 `./` 相对引用），放在子路径下也能正常工作。
- 不要开启会改写未知路径的服务端路由到 `/api`；演示模式不需要任何后端。

### 2.5 工作流概览

| 工作流 | 触发 | 内容 |
|---|---|---|
| `.github/workflows/ci.yml` | `push main` / `pull_request` | Node 20，`npm ci`（无 lock 时 `npm install`）、`npm test`、`npm run check`、验证 `npm run build:demo` 可生成产物 |
| `.github/workflows/pages.yml` | 手动 `workflow_dispatch`（可取消注释改为 push 触发） | 上传 `docs/` 并部署到 GitHub Pages |
| `.github/workflows/e2e.yml` | 手动 `workflow_dispatch` / 指向 `main` 的 PR | 使用 runner 预装 Chrome 跑 `npm run build:demo` 与 `npm run test:e2e` |

---

## 3. Docker 部署

仓库提供 `Dockerfile` 与 `docker-compose.yml`：

```bash
docker compose up -d
# 查看日志
docker compose logs -f
# 停止
docker compose down
```

- 镜像基于 `node:20-alpine`，只安装生产依赖（`npm ci --omit=dev`），暴露 `4173`，数据卷为容器内 `/app/data`。
- `docker-compose.yml` 将端口映射为 `127.0.0.1:4173:4173`（仅本机可访问），并把宿主机 `./data` 挂载到 `/app/data`。
- 可通过宿主机环境变量或 `.env` 传入 `QWEN_API_KEY`、`QWEN_BASE_URL`、`QWEN_TEXT_MODEL` 等；也可以启动后在页面「设置」中填写并保存在挂载的 `data/settings.json`。
- 修改端口示例：`PORT=4180 docker compose up -d` 并同步修改 compose 的端口映射。

```bash
docker build -t jobflow .
docker run --rm -p 127.0.0.1:4173:4173 -v "$(pwd)/data:/app/data" jobflow
```

---

## 4. 可选：公网部署的注意事项

本项目定位为**本地优先的个人工具**，默认不对公网开放。如果确实需要部署到公网（例如放在个人服务器或内网穿透后访问），请评估以下风险并自行加保护：

- **没有内置登录与多用户隔离**：所有能访问服务的人都能读取/修改全部求职数据与简历，也能使用你配置的 API Key 触发 AI 请求。公网部署前务必在反向代理层增加身份认证（如 Basic Auth、OAuth 代理）与 HTTPS。
- **API Key 安全**：Key 保存在服务端 `data/settings.json`，虽然接口不返回明文，但任何能调用 AI 接口的人都可消耗你的额度；建议为部署单独申请限额 Key。
- **请求体与 CORS**：服务限制请求体 10MB，未提供跨域开放策略；不要把服务直接暴露给不可信来源。
- **数据备份**：公网环境请定期备份 `data/`，并避免把 `data/`、`.env` 提交到仓库。
- **浏览器扩展**：扩展默认连接本机 `http://127.0.0.1:4173`；`host_permissions` 已覆盖 `http://127.0.0.1/*` 与 `http://localhost/*`（任意端口），改用 4180 等端口时在插件弹窗右上角「设置」中填写工作台地址即可，无需改代码。若使用非 `127.0.0.1`/`localhost` 主机名（如局域网 IP 或公网域名），需自行在 `apps/extension/manifest.json` 的 `host_permissions` 中添加对应来源并在 `chrome://extensions` 重新加载扩展，同时谨慎授予权限。
- **HTTPS**：若通过公网使用，请始终通过 HTTPS 访问，避免 Key 与本机数据在传输中泄露。
- **演示站**：GitHub Pages 演示站是纯静态页面、无后端、无 Key，可安全公开；不要把本机 `data/` 或 `.env` 发布到任何公开分支。
