// 路由总注册：A（settings/profile/resumes/data）、C（jobs/applications/analytics）、D（interviews/reviews）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { register as registerSettings } from './settings.mjs'
import { register as registerProfile } from './profile.mjs'
import { register as registerResumes } from './resumes.mjs'
import { register as registerData } from './data.mjs'
import { register as registerJobs } from './jobs.mjs'
import { register as registerApplications } from './applications.mjs'
import { register as registerAnalytics } from './analytics.mjs'
import { register as registerInterviewAttempts } from './interview-attempts.mjs'
import { register as registerInterviewReverses } from './interview-reverses.mjs'
import { register as registerInterviews } from './interviews.mjs'
import { register as registerReviews } from './reviews.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// 阶段二可选增量路由：文件存在则自动注册（W2 resume-skills / W3 greeting-templates 等），
// 不存在则跳过；避免 W0 提前创建占位业务文件或覆盖其他窗口交付。
export const OPTIONAL_ROUTE_FILES = ['resume-skills.mjs', 'greeting-templates.mjs']

export const routeRegistrars = [
  ['settings', registerSettings],
  ['profile', registerProfile],
  ['resumes', registerResumes],
  ['data', registerData],
  ['jobs', registerJobs],
  ['applications', registerApplications],
  ['analytics', registerAnalytics],
  ['interview-attempts', registerInterviewAttempts],
  ['interview-reverses', registerInterviewReverses],
  ['interviews', registerInterviews],
  ['reviews', registerReviews]
]

export async function registerRoutes(router, ctx, options = {}) {
  for (const [, register] of routeRegistrars) {
    if (typeof register === 'function') register(router, ctx)
  }
  const routesDir = options && typeof options.routesDir === 'string' && options.routesDir ? options.routesDir : __dirname
  const optionalFiles = options && Array.isArray(options.optionalFiles) ? options.optionalFiles : OPTIONAL_ROUTE_FILES
  for (const file of optionalFiles) {
    const fullPath = path.join(routesDir, file)
    if (!fs.existsSync(fullPath)) continue
    let mod
    try {
      mod = await import(pathToFileURL(fullPath).href)
    } catch (err) {
      const wrapped = new Error(`加载可选路由 ${file} 失败：${err && err.message ? err.message : err}`)
      wrapped.cause = err
      throw wrapped
    }
    const register = mod && typeof mod.register === 'function'
      ? mod.register
      : (mod && mod.default && typeof mod.default.register === 'function' ? mod.default.register : null)
    if (typeof register !== 'function') {
      throw new Error(`可选路由 ${file} 已存在但未导出 register 函数`)
    }
    // 不吞掉已存在文件内部错误：同步异常或 async rejection 都向上抛出
    await register(router, ctx)
  }
  return router
}

export {
  registerSettings,
  registerProfile,
  registerResumes,
  registerData,
  registerJobs,
  registerApplications,
  registerAnalytics,
  registerInterviewAttempts,
  registerInterviewReverses,
  registerInterviews,
  registerReviews
}

export default { registerRoutes }
