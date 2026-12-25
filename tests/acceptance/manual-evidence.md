# W4 手工证据清单（阶段二/集成后验收）

> 仅使用隔离临时实例（临时 `JOBFLOW_DATA_DIR` + 随机回环端口 + 空 Key/本地模型桩）；**禁止任何真实 4180/4190 写入、真实数据、密钥、付费模型**。手工项不得替代可执行测试；阶段三A证据已归档到 `Stage3/evidence/`（不写主树、不进入增量）。

| 编号 | 场景 | 操作步骤 | 通过标准 | 证据文件 | 对应用例 | 阶段三A状态 |
|---|---|---|---|---|---|---|
| M-01 | 简历连续编辑全链路人工复核 | 临时实例导入 `state.json`；按 整份→经历→跨句/重复文字→链接→锁定→再整体→压缩→保存 操作；同时检查差异/原因折叠、无变化一行、错误态、手改保护、撤销/重做/累计对比、同草稿在途手改+自动保存竞态 | 草稿直接可编辑、原版本/经历库/投递快照不变；锁定不穿透；手改不被覆盖；同草稿旧响应不覆盖正文/撤销栈；无变化无风险提醒；错误可操作且不改稿 | `Stage3/evidence/m01-state-before-after.json`、`Stage3/evidence/w4-acceptance-e2e.log`、`Stage3/evidence/screenshots/m01-ai-panel-1440.png` | AC-FLOW-01..21、AC-HIST-01 | 已通过（阶段三A隔离实测） |
| M-02 | 375/1280/1440 视觉与浮栏 | 三个视口打开简历页、岗位页、话术区；保存截图；检查暖白/橙色/深蓝、左预览右编辑、工具栏紧凑、AI 入口按需展开、选区浮栏不重复顶部、差异/原因折叠、锁定标记、无横向溢出 | 375 无横向溢出且可切换/堆叠；1280/1440 双栏不重叠；颜色/层级/浮栏/折叠符合；无 console/page 错误 | `Stage3/evidence/m02-metrics.json`、`Stage3/evidence/screenshots/resume-{375,1280,1440}.png`、`Stage3/evidence/screenshots/m02-jobs-1440.png` | AC-VIS-01..04 | 已通过（阶段三A隔离实测） |
| M-03 | 作品链接紧凑展示与增改删 | 在项目标题下新增 GitHub/演示/作品集/自定义四类链接，修改标签、删除一条、保存刷新；尝试非法 URL | 四类链接持久；按项目标题紧凑展示；长 URL 不展开为正文；非法协议被拒绝/清洗；删除项不再出现 | `Stage3/evidence/m03-links.json`、`Stage3/evidence/screenshots/resume-1440-links.png` | AC-FLOW-05、AC-LINK-01 | 已通过（阶段三A隔离实测） |
| M-04 | 真实 PDF 超链接与分页精简 | 导出含四类链接的 PDF；用 `pdfjs-dist` 读取 annotations 并保留原始 PDF 字节检查；对长简历压缩前后导出比较页数/首尾/链接 | PDF 含 `/Subtype /Link` 与 `/URI` 覆盖四类链接；非法协议不存在；压缩后页数下降、不截断、链接注释不减少 | `Stage3/evidence/pdf/links.pdf`、`Stage3/evidence/pdf/link-annotations.json`、`Stage3/evidence/m04-pagination.json`、`Stage3/evidence/pdf-uri-check.log` | AC-PDF-01/02、AC-FLOW-08 | 已通过（阶段三A隔离实测） |
| M-05 | 话术模板/预览/正式生成/撤销 | 粘贴参考识别固定/动态；预览确认；保存默认/临时调整/手改另存/恢复默认；预览后检查服务端状态；正式生成；撤销标记；切岗/切简历检查旧预览拦截与样例公司/薪资不串岗 | 预览零写入；模板与临时调整隔离（不新增持久分区）；正式生成刷新岗位、标记已发送、不建/不推进投递、不代发；撤销仅撤销标记、恢复生成前状态、保留文本/临时手改、不回滚时间/投递、旧/过期 undoId 409、禁硬重置 new；两端同步已保存模板/默认/正式话术 | `Stage3/evidence/m05-state-diff.json`、`Stage3/evidence/m05-undo.log`、`Stage3/evidence/w7-greeting-real-backend.log`、`Stage3/evidence/screenshots/m05-greeting-panel-375.png` | AC-GREET-01..06 | 已通过（阶段三A隔离实测） |
| M-06 | 插件试用无副作用与 375 窄屏 | 运行 W7 扩展测试（`tests/extension/run.mjs`、`mv3-real.mjs`、`compact-layout.mjs` 等）并独立核对：试用/预览零写请求；切岗/切简历后旧预览被拦截；样例公司/薪资不串入另岗；正式生成/撤销同步；375 无溢出 | 试用/预览服务端状态深度相等、写请求 0；切岗旧预览不写入；样例公司/薪资不串岗；正式生成/撤销正确；375 无横向溢出/不重叠 | `Stage3/evidence/w7-template-flow.log`、`Stage3/evidence/w7-context-guard.log`、`Stage3/evidence/w7-compact-layout.log`、`Stage3/evidence/w7-run.log`、`Stage3/evidence/w7-mv3-real.log`、`Stage3/evidence/w7-greeting-real-backend.log`、`Stage3/evidence/screenshots/ext-compact/`、`Stage3/evidence/screenshots/sidepanel-375-*.png` | AC-PLUGIN-01/02 | 已通过（阶段三A隔离实测） |
| M-07 | 旧版数据 UI 与异常关联 | 临时实例导入 `legacy-v1.json`，查看旧重点渲染、孤儿简历、失效岗位开关、旧投递；确认读取不写回；导入 `legacy-schema1.json` 确认 400 且数据不变 | 旧 `[[旧重点成果]]` 正确渲染不泄露标记；孤儿/失效关联安全回退；旧数据只读不隐式迁移；schemaVersion=1 拒绝且零写入 | `Stage3/evidence/m07-legacy-state.json`、`Stage3/evidence/m07-legacy-ui.json`、`Stage3/evidence/screenshots/m07-legacy-1440.png` | AC-LEGACY-01/02 | 已通过（阶段三A隔离实测） |
| M-08 | S07 价值挖掘仅整理 | 在岗位/简历范围查看 S07 目录/入口与触发结果 | 显示未启用/仅整理，不自动改稿、不编造；运行返回 `SKILL_NOT_ENABLED` | `Stage3/evidence/m08-s07.log` | AC-S07-01 | 已通过（阶段三A隔离实测） |
| M-09 | 回归与发布检查 | 在隔离基线运行 `W4/02-回归清单.md` 中 P0 项（既有单元/API/E2E/扩展/发布检查）；记录命令与结果 | 既有 P0 回归全部通过；无新增 console/page 错误；无密钥/真实手机号/本机路径；无外网/付费模型 | `Stage3/evidence/npm-test.log`、`Stage3/evidence/w4-selfcheck.log`、`Stage3/evidence/w4-acceptance-e2e.log`、`Stage3/evidence/e2e-job-resumes.log`、`Stage3/evidence/e2e-full-run.log`、`Stage3/evidence/w7-*.log`、`Stage3/evidence/npm-check.log`、`Stage3/evidence/regression/` | AC-REG-01、AC-SEC-01 | 已通过（阶段三A隔离实测） |
| M-10 | 安全边界与本机 4180 只读冒烟 | 确认测试全部使用临时目录/端口/空 Key；确认无真实 4180 写入、无临时记录、无提交/推送/PR/删除/重置；阶段三按 `W4/03-发布阻断条件.md` 做 4180 只读健康/静态检查 | 无真实服务写入/临时记录；无密钥/账号数据读取；无付费模型；无 git 提交/推送；4180 仅只读健康检查 | `Stage3/evidence/security/boundary.log`、`Stage3/evidence/security/4180-readonly.log` | AC-SEC-01 | 已通过（阶段三A隔离实测） |

## 阶段三A集成后状态记录

- 自动化验收：`npm test` 379/379 通过；`node tests/acceptance/run-selfcheck.mjs` 通过 65 / 待联调 0 / 阻断 0；`node tests/e2e/acceptance-run.mjs` 通过 22 / 待联调 0 / 失败 0。
- 手工证据 M-01..M-10 已按上表全部复核并归档真实截图、PDF 注解核验输出与联调日志到 `Stage3/evidence/`，状态均为已通过。
- 安全边界：全部测试使用临时数据目录、随机回环端口、空 Key/本地模型桩；4180 仅执行只读 `GET /api/health` 与 `GET /` 预检；未提交、未推送、未改动真实数据/密钥/服务。
- 遗留提示：`npm run check` 仅报告基线快照固有 4 项排除文件提示（`docs/demo-data.json`、`docs/.nojekyll`、`.gitignore`、`.jf-baseline-manifest.json` 路径），零新增密钥/隐私/真实手机号/路径泄漏。
