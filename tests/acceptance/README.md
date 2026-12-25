# W4 独立验收套件（阶段二）

> 仅写 §9.1 W4 测试路径：`tests/fixtures/acceptance/**`、`tests/acceptance/**`、`tests/e2e/acceptance*.mjs`、`tests/api/acceptance*.test.mjs`、`W4/**`。不改产品源码与其他窗口测试。

## 1. 文件

| 路径 | 说明 |
|---|---|
| `tests/fixtures/acceptance/` | 契约适配脱敏 fixtures：`profile.json`、`state.json`、`jobs.json`、`links.json`、`long-resume.json`、`legacy-v1.json`、`legacy-schema1.json`、`greeting.json`、`greeting-reference.txt`、`ai-scenarios.json` |
| `tests/acceptance/support.mjs` | 临时实例/API/哈希/锚点/模型桩/待联调标记（`[PENDING_INTEGRATION]`） |
| `tests/acceptance/fixtures.test.mjs` | fixtures 脱敏/引用/重复偏移/旧模型兼容（基线可运行） |
| `tests/acceptance/draft-engine.test.mjs` | W5 草稿/锚点/锁/补丁纯模块（待联调） |
| `tests/acceptance/skill-rules.test.mjs` | W2 Skill 定义/分类/内容类型/推荐矩阵（待联调） |
| `tests/acceptance/links-pagination.test.mjs` | W6 链接校验/分组/HTML/分页（待联调） |
| `tests/acceptance/greeting-template.test.mjs` | W3 模板解析/填充/防泄漏/另存（待联调） |
| `tests/acceptance/selectors.mjs` | UI 定位适配：优先 role/可见交互，回退 testid；缺失抛待联调 |
| `tests/acceptance/page-helpers.mjs` | E2E 选区/API/状态辅助 |
| `tests/acceptance/mapping.json` / `.md` | 42 条验收用例 → 可执行测试/手工证据映射 |
| `tests/acceptance/manual-evidence.md` | 明确的手工证据清单 M-01..M-10 |
| `tests/acceptance/ui-contract.md` | 期望的可访问名称/testid 与联调说明 |
| `tests/api/acceptance-legacy.test.mjs` | 旧版导入兼容、schemaVersion=1 拒绝零写、旧数据只读不写回、既有 optimize 兼容（基线通过） |
| `tests/api/acceptance-skill-api.test.mjs` | Skill catalog/recommend/run、离线/过滤锁定/违规拒绝/竞态/异常模型（待联调） |
| `tests/api/acceptance-greeting-api.test.mjs` | 模板/预览零写/正式生成/撤销恢复原状态/临时隔离/预览过期/样本泄漏（待联调） |
| `tests/api/acceptance-resume-api.test.mjs` | content.links/revision/contentHash/expectedRevision/history/快照不变（待联调） |
| `tests/e2e/acceptance-run.mjs` | E2E 调度器，输出通过/待联调/失败；待联调退出码 2，不计为通过 |
| `tests/e2e/acceptance-resume.mjs` | 全链路/双侧重复文字/跨句/链接/锁定/压缩/保存/手改保护/自动恢复/同草稿竞态/无变化/异常/切版本 |
| `tests/e2e/acceptance-greeting.mjs` | 模板识别/预览零写/正式生成/撤销/临时调整隔离/切岗旧预览拦截 |
| `tests/e2e/acceptance-visual.mjs` | 375/1280/1440 视觉 + 真实 PDF `/Subtype /Link` `/URI` |

## 2. 运行

```sh
# fixtures 自检（基线通过）
node --test tests/acceptance/fixtures.test.mjs

# 基线可运行 API 验收
node --test tests/api/acceptance-legacy.test.mjs

# 待联调契约验收（基线会以 [PENDING_INTEGRATION] 失败，非跳过）
node --test tests/acceptance/draft-engine.test.mjs tests/acceptance/skill-rules.test.mjs tests/acceptance/links-pagination.test.mjs tests/acceptance/greeting-template.test.mjs
node --test tests/api/acceptance-skill-api.test.mjs tests/api/acceptance-greeting-api.test.mjs tests/api/acceptance-resume-api.test.mjs

# E2E（临时服务 + 本机 Chrome；待联调退出码 2）
node tests/e2e/acceptance-run.mjs
```

## 3. 状态口径

- **已通过**：当前 stage2 基线可运行并通过的检查（fixtures、旧版导入兼容/拒绝零写/只读不写回、既有 optimize 兼容）。
- **待联调**：契约新接口/模块/UI 尚未集成；测试以 `[PENDING_INTEGRATION]` 明确失败或 E2E 退出码 2，**不使用 skip 冒充通过**。集成后逐项复跑，通过后才计入通过。
- **阻断**：基线可运行项失败、真实服务/数据/密钥被触碰、或集成后 P0 失败。
- 扩展测试由 W7 编写；W4 独立验收引用 W7 测试结果并按 `manual-evidence.md` M-06 核对（不写扩展测试）。
