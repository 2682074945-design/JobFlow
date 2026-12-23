// 路由总注册：A（settings/profile/resumes/data）、C（jobs/applications/analytics）、D（interviews/reviews）
import { register as registerSettings } from './settings.mjs'
import { register as registerProfile } from './profile.mjs'
import { register as registerResumes } from './resumes.mjs'
import { register as registerData } from './data.mjs'
import { register as registerJobs } from './jobs.mjs'
import { register as registerApplications } from './applications.mjs'
import { register as registerAnalytics } from './analytics.mjs'
import { register as registerInterviews } from './interviews.mjs'
import { register as registerReviews } from './reviews.mjs'

export const routeRegistrars = [
  ['settings', registerSettings],
  ['profile', registerProfile],
  ['resumes', registerResumes],
  ['data', registerData],
  ['jobs', registerJobs],
  ['applications', registerApplications],
  ['analytics', registerAnalytics],
  ['interviews', registerInterviews],
  ['reviews', registerReviews]
]

export function registerRoutes(router, ctx) {
  for (const [, register] of routeRegistrars) {
    if (typeof register === 'function') register(router, ctx)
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
  registerInterviews,
  registerReviews
}

export default { registerRoutes }
