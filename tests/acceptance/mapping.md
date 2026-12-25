# W4 42 用例 → 可执行测试/手工证据映射

> 机器可读：`tests/acceptance/mapping.json`。阶段三A状态：42/42 全部 `passed`（自动化与手工证据均在隔离集成环境实测通过，待联调 0、阻断 0；证据见 `Stage3/evidence/`）。

| 用例 | 优先级 | 可执行测试（文件 · 测试名片段） | 手工证据 | 基线 |
|---|---|---|---|---|
| AC-FLOW-01 整份 AI 直接进入可编辑草稿，原始版本保留 | P0 | `tests/api/acceptance-skill-api.test.mjs` · S01–S06 离线本地规则<br>`tests/e2e/acceptance-resume.mjs` · 整份 AI 直接进入可编辑草稿 | M-01 | passed |
| AC-FLOW-02 经历范围重构与基于最新草稿的连续调整（按范围隔离） | P0 | `tests/api/acceptance-skill-api.test.mjs` · S01–S06 离线本地规则<br>`tests/acceptance/draft-engine.test.mjs` · 补丁：范围外/锁定/格式/结构/基础不匹配拒绝<br>`tests/e2e/acceptance-resume.mjs` · 双侧重复文字/跨句选区 | M-01 | passed |
| AC-FLOW-03 跨句选区改写且选区外文字不变 | P0 | `tests/acceptance/draft-engine.test.mjs` · 锚点：重复文本<br>`tests/api/acceptance-skill-api.test.mjs` · 重复文本按 occurrence<br>`tests/e2e/acceptance-resume.mjs` · 双侧重复文字/跨句选区 | M-01 | passed |
| AC-FLOW-04 双侧重复文字定位：预览/编辑区选中同一目标，只改该处 | P0 | `tests/acceptance/fixtures.test.mjs` · 重复文字定位表<br>`tests/acceptance/draft-engine.test.mjs` · 锚点：重复文本<br>`tests/api/acceptance-skill-api.test.mjs` · 重复文本按 occurrence<br>`tests/e2e/acceptance-resume.mjs` · 双侧重复文字/跨句选区 | M-01 | passed |
| AC-FLOW-05 作品链接增改删、紧凑展示与持久化 | P0 | `tests/api/acceptance-resume-api.test.mjs` · content.links<br>`tests/acceptance/links-pagination.test.mjs` · 链接校验<br>`tests/acceptance/links-pagination.test.mjs` · renderLinksHtml<br>`tests/e2e/acceptance-resume.mjs` · 作品链接 | M-03 | passed |
| AC-FLOW-06 锁定选区、经历、板块三类范围 | P0 | `tests/acceptance/draft-engine.test.mjs` · 锁定偏移<br>`tests/acceptance/draft-engine.test.mjs` · 补丁：范围外/锁定/格式/结构/基础不匹配拒绝<br>`tests/api/acceptance-skill-api.test.mjs` · 整份 filterLocked<br>`tests/e2e/acceptance-resume.mjs` · 锁定不穿透 | M-01 | passed |
| AC-FLOW-07 再整体重写：锁定、格式、链接、身份与版式同时保护 | P0 | `tests/acceptance/draft-engine.test.mjs` · 补丁：范围外/锁定/格式/结构/基础不匹配拒绝<br>`tests/api/acceptance-skill-api.test.mjs` · 整份 filterLocked<br>`tests/e2e/acceptance-resume.mjs` · 锁定不穿透 | M-01 | passed |
| AC-FLOW-08 压缩排版：长简历精简后页数下降、锁定与链接不丢 | P0 | `tests/acceptance/links-pagination.test.mjs` · 分页检测/压缩<br>`tests/e2e/acceptance-resume.mjs` · 压缩与保存 | M-04 | passed |
| AC-FLOW-09 保存、放弃、恢复与最后保存岗位版本全链路收尾 | P0 | `tests/api/acceptance-resume-api.test.mjs` · revision/contentHash<br>`tests/e2e/acceptance-resume.mjs` · 压缩与保存 | M-01 | passed |
| AC-FLOW-10 手改默认保护与可解除 | P0 | `tests/acceptance/draft-engine.test.mjs` · 补丁：范围外/锁定/格式/结构/基础不匹配拒绝<br>`tests/api/acceptance-skill-api.test.mjs` · 整份 filterLocked<br>`tests/e2e/acceptance-resume.mjs` · 手改保护与自动恢复 | M-01 | passed |
| AC-FLOW-11 越范围模型响应拦截（不部分应用） | P0 | `tests/acceptance/draft-engine.test.mjs` · 补丁：范围外/锁定/格式/结构/基础不匹配拒绝<br>`tests/api/acceptance-skill-api.test.mjs` · 整份 filterLocked<br>`tests/e2e/acceptance-resume.mjs` · 无变化仅一行换方向、异常模型不改稿不写库 | M-01 | passed |
| AC-FLOW-12 无变化：仅一行换方向，不显示差异/风险提醒 | P0 | `tests/acceptance/draft-engine.test.mjs` · 补丁：范围外/锁定/格式/结构/基础不匹配拒绝<br>`tests/api/acceptance-skill-api.test.mjs` · 无变化仅一行提示<br>`tests/e2e/acceptance-resume.mjs` · 无变化仅一行换方向、异常模型不改稿不写库 | M-01 | passed |
| AC-FLOW-13 异常模型全覆盖：超时、网络、500、畸形、空响应 | P0 | `tests/api/acceptance-skill-api.test.mjs` · 无变化仅一行提示，异常模型<br>`tests/e2e/acceptance-resume.mjs` · 无变化仅一行换方向、异常模型不改稿不写库 | M-01 | passed |
| AC-FLOW-14 切岗/切版本竞态与过期响应不串写 | P0 | `tests/api/acceptance-skill-api.test.mjs` · baseRevision 过期与草稿 baseHash 不符<br>`tests/e2e/acceptance-resume.mjs` · 同岗同版本在途 AI + 手改并自动保存后返回<br>`tests/e2e/acceptance-resume.mjs` · 切版本竞态 | M-01 | passed |
| AC-FLOW-15 自动保存与刷新/崩溃恢复 | P0 | `tests/e2e/acceptance-resume.mjs` · 手改保护与自动恢复 | M-01 | passed |
| AC-FLOW-16 撤销重做与累计对比 | P0 | `tests/acceptance/draft-engine.test.mjs` · W5 导出与哈希<br>`tests/e2e/acceptance-resume.mjs` · 同岗同版本在途 AI + 手改并自动保存后返回 | M-01 | passed |
| AC-FLOW-17 不同岗位/范围/内容类型推荐 3-4 个合适动作 | P0 | `tests/acceptance/skill-rules.test.mjs` · 推荐矩阵<br>`tests/api/acceptance-skill-api.test.mjs` · POST /api/resumes/skill/recommend | M-01 | passed |
| AC-FLOW-18 事实保护：缺事实不编造、JD 不写成个人经历 | P0 | `tests/api/acceptance-skill-api.test.mjs` · 整份 filterLocked<br>`tests/acceptance/draft-engine.test.mjs` · 补丁：范围外/锁定/格式/结构/基础不匹配拒绝 | M-01 | passed |
| AC-FLOW-19 无 AI/离线模式布局尽可能不变且明确标注 | P0 | `tests/api/acceptance-skill-api.test.mjs` · S01–S06 离线本地规则<br>`tests/acceptance/skill-rules.test.mjs` · W2 导出与 Skill 定义 | M-01 | passed |
| AC-FLOW-20 版本按岗位分组、历史快照与经历库/已投递快照不变 | P0 | `tests/api/acceptance-resume-api.test.mjs` · revision/contentHash<br>`tests/e2e/acceptance-resume.mjs` · 压缩与保存 | M-01、M-07 | passed |
| AC-FLOW-21 格式角色保护与标记不泄露 | P0 | `tests/acceptance/draft-engine.test.mjs` · 补丁：范围外/锁定/格式/结构/基础不匹配拒绝<br>`tests/api/acceptance-skill-api.test.mjs` · 整份 filterLocked<br>`tests/acceptance/fixtures.test.mjs` · 重复文字定位表 | M-01 | passed |
| AC-LINK-01 作品链接类型、展示与不安全 URL 拦截 | P0 | `tests/acceptance/links-pagination.test.mjs` · 链接校验<br>`tests/acceptance/links-pagination.test.mjs` · normalizeLinks<br>`tests/api/acceptance-resume-api.test.mjs` · content.links<br>`tests/e2e/acceptance-resume.mjs` · 作品链接 | M-03 | passed |
| AC-PDF-01 真实 PDF 超链接标注（GitHub/演示/作品集/自定义） | P0 | `tests/e2e/acceptance-visual.mjs` · 四类作品链接真实 <a href> 持久，导出 PDF 含 /Subtype /Link + /URI | M-04 | passed |
| AC-PDF-02 PDF 分页检测与精简后不丢链接/不截断 | P0 | `tests/acceptance/links-pagination.test.mjs` · 分页检测/压缩<br>`tests/e2e/acceptance-visual.mjs` · 四类作品链接真实 <a href> 持久，导出 PDF 含 /Subtype /Link + /URI | M-04 | passed |
| AC-GREET-01 话术粘贴参考：识别固定/动态部分、预览确认 | P0 | `tests/acceptance/greeting-template.test.mjs` · W3 解析<br>`tests/api/acceptance-greeting-api.test.mjs` · parse：识别固定/动态段<br>`tests/e2e/acceptance-greeting.mjs` · 粘贴参考识别 | M-05 | passed |
| AC-GREET-02 话术模板：保存默认、临时调整、手改另存、恢复默认 | P0 | `tests/acceptance/greeting-template.test.mjs` · W3 防泄漏与手改另存<br>`tests/api/acceptance-greeting-api.test.mjs` · 模板管理：保存默认/临时调整<br>`tests/e2e/acceptance-greeting.mjs` · 模板保存默认/手改另存/恢复默认 | M-05 | passed |
| AC-GREET-03 话术身份与经历来源：经历库优先、空简历回退、默认不写城市/求职意向 | P0 | `tests/acceptance/greeting-template.test.mjs` · W3 填充<br>`tests/api/acceptance-greeting-api.test.mjs` · preview：只读零写入 | M-05 | passed |
| AC-GREET-04 话术保留标点换行编号，不沿用示例个人信息/公司/旧岗位 | P0 | `tests/acceptance/greeting-template.test.mjs` · W3 解析<br>`tests/acceptance/greeting-template.test.mjs` · W3 防泄漏与手改另存<br>`tests/api/acceptance-greeting-api.test.mjs` · 预览过期/样本泄漏/确认校验<br>`tests/e2e/acceptance-greeting.mjs` · 粘贴参考识别 | M-05 | passed |
| AC-GREET-05 话术预览不写话术和投递状态 | P0 | `tests/api/acceptance-greeting-api.test.mjs` · preview：只读零写入<br>`tests/e2e/acceptance-greeting.mjs` · 预览零写入 | M-05 | passed |
| AC-GREET-06 正式生成刷新岗位、标记已发送可撤销、不代发 | P0 | `tests/api/acceptance-greeting-api.test.mjs` · 正式生成：刷新岗位<br>`tests/api/acceptance-greeting-api.test.mjs` · 撤销标记：仅撤销标记<br>`tests/api/acceptance-greeting-api.test.mjs` · 预览过期/样本泄漏/确认校验<br>`tests/e2e/acceptance-greeting.mjs` · 正式生成刷新岗位 | M-05 | passed |
| AC-PLUGIN-01 插件试用/预览无副作用 | P0 | `tests/api/acceptance-greeting-api.test.mjs` · preview：只读零写入 | M-06 | passed |
| AC-PLUGIN-02 插件 375 窄屏与正式生成/撤销/刷新 | P0 | `tests/api/acceptance-greeting-api.test.mjs` · 正式生成：刷新岗位<br>`tests/api/acceptance-greeting-api.test.mjs` · 撤销标记：仅撤销标记 | M-06 | passed |
| AC-LEGACY-01 旧版备份导入兼容与字段默认补齐 | P0 | `tests/api/acceptance-legacy.test.mjs` · 旧版备份<br>`tests/acceptance/fixtures.test.mjs` · 旧版数据模型<br>`tests/api/acceptance-resume-api.test.mjs` · 旧数据只读访问不写回 | M-07 | passed |
| AC-LEGACY-02 旧版异常关系与 schemaVersion 1 安全处理 | P0 | `tests/api/acceptance-legacy.test.mjs` · schemaVersion=1 导入被拒绝<br>`tests/acceptance/fixtures.test.mjs` · 旧版数据模型 | M-07 | passed |
| AC-VIS-01 1440×950 视觉与布局验收 | P0 | `tests/e2e/acceptance-visual.mjs` · 1440×950 | M-02 | passed |
| AC-VIS-02 1280×800 视觉与布局验收 | P0 | `tests/e2e/acceptance-visual.mjs` · 1280×800 | M-02 | passed |
| AC-VIS-03 375×812 网页视觉、无溢出与紧凑 AI 入口 | P0 | `tests/e2e/acceptance-visual.mjs` · 375×812 | M-02 | passed |
| AC-VIS-04 浮栏不重复、差异原因折叠与无变化一行 | P0 | `tests/e2e/acceptance-resume.mjs` · 无变化仅一行换方向<br>`tests/e2e/acceptance-resume.mjs` · 锁定不穿透<br>`tests/e2e/acceptance-resume.mjs` · 双侧重复文字/跨句选区 | M-02 | passed |
| AC-HIST-01 历史快照、保守/策略优化、格式版式导出与回退 | P0 | `tests/api/acceptance-resume-api.test.mjs` · revision/contentHash<br>`tests/e2e/acceptance-resume.mjs` · 压缩与保存 | M-01、M-02 | passed |
| AC-S07-01 S07 价值挖掘先整理（不虚构、不自动改稿） | P1 | `tests/api/acceptance-skill-api.test.mjs` · S07/S02/S08 边界<br>`tests/api/acceptance-skill-api.test.mjs` · catalog | M-08 | passed |
| AC-REG-01 现有功能全量回归（单元/API/E2E/扩展/演示构建） | P0 | `tests/acceptance/fixtures.test.mjs` · 验收 fixtures 全部<br>`tests/api/acceptance-legacy.test.mjs` · 旧版备份 | M-09 | passed |
| AC-SEC-01 安全边界：无密钥/无付费模型/无真实数据写入/无提交推送 | P0 | `tests/acceptance/fixtures.test.mjs` · 验收 fixtures 全部<br>`tests/api/acceptance-skill-api.test.mjs` · S01–S06 离线本地规则<br>`tests/api/acceptance-greeting-api.test.mjs` · preview：只读零写入 | M-09、M-10 | passed |
