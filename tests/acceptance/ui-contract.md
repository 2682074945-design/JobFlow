# W4 UI 验收定位约定（联调用）

> 优先使用可访问角色/名称与可见交互；`data-testid` 作为稳定回退。集成后若 W1/W3/W7 采用不同命名，请在联调时对齐以下任一候选；否则 W4 E2E 以 `[PENDING_INTEGRATION] UI 未接入` 报告待联调。

## 简历页（W1）

- 现有（不得改名）：`resume-view`、`resume-list`、`resume-item`、`resume-editor`、`resume-save`、`resume-dirty-status`、`resume-page-status`、`resume-format-toolbar`、`toggle-split-editor`、`resume-inline-editor-pane`、`resume-preview`（`#resume-preview`）。
- 新增建议：
  - AI：`resume-ai-entry`（按钮名含“整体优化/AI 优化/智能优化/AI 助手”）、`resume-ai-scope`（select/combobox 含 整份/板块/经历/选区）、`resume-ai-instruction`（textarea/label 修改要求）、`resume-ai-submit`、`resume-ai-cancel`、`resume-ai-result`、`resume-ai-diff`、`resume-ai-reason`、`resume-ai-nochange`、`resume-ai-error`、`resume-ai-source`、`resume-selection-ai`（选区浮栏，不重复顶部入口）。
  - 锁定/手改：`resume-lock-toggle`、`resume-lock-badge`、`resume-unlock`、`resume-manual-protected`、`resume-manual-unlock`。
  - 草稿/历史：`resume-draft-status`、`resume-draft-restore`、`resume-draft-discard`、`resume-undo`、`resume-redo`、`resume-cumulative-diff`、`resume-history`、`resume-history-snapshot`。
  - 链接/推荐/压缩：`resume-links`、`resume-link-add`、`resume-link-row`、`resume-link-type`、`resume-link-label`、`resume-link-url`、`resume-link-delete`、`resume-recommendations`、`resume-recommendation`、`resume-compress`。
- 链接渲染：`#resume-preview` 与打印克隆内必须为真实 `<a href="https://..." target="_blank" rel="noopener noreferrer">标签</a>`；长 URL 不作为可见正文展开。
- 自动保存键：`jobflow-resume-edit-session-v1`（按 `resumeId || "profile-draft"` 存会话；不含 Key/设置/其他岗位数据）。

## 岗位/话术页（W3）

- 现有：`jobs-view`、`job-item`、`job-greeting-section`、`job-greeting-text`、`job-greeting-undo`、`job-tailored-status`。
- 新增建议：`greeting-template-paste`、`greeting-template-recognize`、`greeting-template-preview`、`greeting-template-confirm`、`greeting-template-save-default`、`greeting-template-temp-adjust`、`greeting-template-save-as`、`greeting-template-restore`、`greeting-preview`、`greeting-formal-generate`。
- 预览结果需可见“预览/未保存”标识，且不写岗位状态/话术/投递/模板；正式生成后显示“已标记已发送（仅标记，需手动复制发送）”与撤销入口。
- 临时调整（按岗位、简历、模板隔离）仅存各端会话，不新增持久分区；两端同步已保存模板、默认与正式话术。

## 插件侧边栏（W7 测试 + W4 独立核对）

- 试用/预览：`sidepanel-trial`、`sidepanel-trial-preview`、`sidepanel-formal-generate`；预览明确“试用/未保存”，零写请求；切岗/切简历后拦截旧预览，样例公司/薪资不串入另岗。
- 375px 无横向溢出、顶部上下文/底部操作不重叠；正式生成刷新岗位、可撤销且不代发。
- 扩展测试由 W7 编写；W4 引用其测试结果并按 `manual-evidence.md` M-06 独立核对。
