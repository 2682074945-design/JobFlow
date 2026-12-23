// Mock AI 总入口：合并 resume / jobs / interview 的处理器
import { handlers as resumeHandlers } from './resume.mjs'
import { handlers as jobHandlers } from './jobs.mjs'
import { handlers as interviewHandlers } from './interview.mjs'
import { deepClone } from '../../resume/rules.mjs'

export const handlers = {
  ...resumeHandlers,
  ...jobHandlers,
  ...interviewHandlers
}

function normalizePayload(payload) {
  if (payload === null || payload === undefined) return {}
  if (typeof payload !== 'object') return { value: payload }
  return deepClone(payload)
}

export function mockRespond(task, payload = {}) {
  const taskName = String(task || '')
  const handler = handlers[taskName]
  if (typeof handler !== 'function') {
    const err = new Error(`模拟 AI 暂不支持的任务：${taskName}`)
    err.name = 'AIError'
    err.isAIError = true
    err.code = 'AI_TASK_UNSUPPORTED'
    err.status = 400
    throw err
  }
  const input = normalizePayload(payload)
  try {
    return handler(input)
  } catch (error) {
    if (error && error.name === 'AIError') throw error
    const err = new Error(`模拟 AI 处理任务 ${taskName} 失败：${error && error.message ? error.message : '未知错误'}`)
    err.name = 'AIError'
    err.isAIError = true
    err.code = 'AI_MOCK_ERROR'
    err.status = 500
    throw err
  }
}

export default { handlers, mockRespond }
