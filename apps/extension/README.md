# JobFlow 2.0 岗位采集助手（Chrome 扩展）

可选的浏览器扩展：在招聘网站（如 BOSS 直聘）的岗位详情页**手动点击**「读取当前岗位」，确认/编辑预览后保存到本机 JobFlow 工作台。不安装扩展也完全不影响网页版全部功能。

## 功能

- 读取当前页可见的岗位信息：岗位名称、公司、地点、薪资、岗位链接与 JD 正文（对 BOSS 直聘详情页/搜索页右侧详情做了选择器容错，其他页面使用 `JSON-LD JobPosting` 与通用选择器兜底）。
- 预览并编辑后再保存：`POST http://127.0.0.1:4173/api/jobs`，`source: "extension"`。
- 查看本机投递概况（读取 `GET /api/state` 中的岗位与投递记录，含阶段分布）。
- 快捷打开工作台：岗位中心 `#/jobs`、投递看板 `#/applications`、首页 `#/dashboard`。
- 草稿保存在扩展本地存储，弹窗关闭后再打开可恢复上次未保存/未修改完的内容。

## 隐私与权限

| 权限 | 用途 |
|---|---|
| `activeTab` | 仅在你点击扩展按钮后，临时获得当前标签页的访问权限 |
| `scripting` | 点击「读取当前岗位」时注入 `extract-job.js`，读取当前页可见文本 |
| `storage` | 仅保存扩展弹窗里的岗位草稿（`chrome.storage.local`） |
| `host_permissions: http://127.0.0.1:4173/*` | 访问本机 JobFlow 服务（保存岗位、读取投递概况） |
| `host_permissions: https://www.zhipin.com/*` | 读取 BOSS 直聘岗位页可见内容 |

- **不请求 `<all_urls>`**，不读取聊天记录、Cookie、浏览历史或整页源码。
- **不接触 API Key**，所有 AI 请求仍由本机 JobFlow 服务完成。
- **不会自动发送消息、简历或投递**：读取和保存都只在你主动点击时发生。

## 安装（开发者模式加载）

1. 确认已在本机启动 JobFlow：在项目根目录执行 `npm start`，打开 <http://127.0.0.1:4173/> 能看到工作台。
2. 打开 Chrome（或 Edge）浏览器，地址栏输入 `chrome://extensions`（Edge 为 `edge://extensions`）并回车。
3. 打开右上角的「开发者模式」开关。
4. 点击左上角「加载已解压的扩展程序」，选择本仓库的 `apps/extension` 目录。
5. 建议把「JobFlow 2.0 岗位采集助手」固定到工具栏，方便随时打开。

## 使用流程

1. 打开 BOSS 直聘等招聘网站的岗位详情页（或搜索页中选中某个岗位）。
2. 点击工具栏中的 JobFlow 扩展图标，在弹窗中点击 **「读取当前岗位」**。
3. 核对预览中的岗位名称、公司、地点、薪资与 JD（可手动补全/删改），点击 **「保存到 JobFlow」**。
4. 保存成功后可直接点击「在工作台查看该岗位」或「打开岗位中心」，继续做匹配分析、生成定制简历、生成打招呼话术并创建投递记录。
5. 如需记录求职进展，请在 JobFlow 工作台的「投递看板」中手动更新阶段；扩展不会代你发送任何消息或投递。

## 本地校验

```bash
node --check apps/extension/popup.js
node --check apps/extension/extract-job.js
node -e "JSON.parse(require('fs').readFileSync('apps/extension/manifest.json','utf8')); console.log('manifest ok')"
```

## 常见问题

- **提示「未检测到本机 JobFlow 服务」**：请在项目根目录运行 `npm start`，确认 <http://127.0.0.1:4173/api/health> 可以访问后点击弹窗里的「刷新」。
- **提示「当前页面不支持读取」**：Chrome 内置页面（`chrome://`、扩展商店等）禁止脚本注入，请切换到招聘网站岗位页再读取。
- **岗位链接是本机地址或无法打开**：扩展只保存页面上的链接文本，不会打开或登录招聘网站。
- **修改了服务端口**：JobFlow 2.0 默认监听 `127.0.0.1:4173`；如修改端口，需要同步修改 `apps/extension/manifest.json` 的 `host_permissions` 与 `popup.js` 中的 `API_BASE`，并在 `chrome://extensions` 中点击刷新。
