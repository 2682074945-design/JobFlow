// server/ai.mjs：统一导出 AI 客户端与错误类型（与 packages/ai/client.mjs 共享同一个 AIError 类）
import { createAI, AIError } from '../packages/ai/client.mjs'

export { createAI, AIError }

export default { createAI, AIError }
