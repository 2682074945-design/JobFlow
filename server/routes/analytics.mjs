// 求职分析路由：聚合投递漏斗、方向、简历版本、打招呼、模拟面试与 AI 周报
import { HttpError } from '../http-utils.mjs';
import { buildAnalytics } from '../../packages/analytics/index.mjs';

export function register(router, ctx = {}) {
  const { store, ai } = ctx;

  router.add('GET', '/api/analytics', async () => {
    if (!store) throw new HttpError(500, 'STORE_UNAVAILABLE', '数据存储未初始化');
    const [applications, jobs, interviews, reviews, resumes] = await Promise.all([
      store.getSection('applications'),
      store.getSection('jobs'),
      store.getSection('interviews'),
      store.getSection('reviews'),
      store.getSection('resumes')
    ]);
    const analytics = await buildAnalytics({
      applications: Array.isArray(applications) ? applications : [],
      jobs: Array.isArray(jobs) ? jobs : [],
      interviews: Array.isArray(interviews) ? interviews : [],
      reviews: Array.isArray(reviews) ? reviews : [],
      resumes: Array.isArray(resumes) ? resumes : [],
      ai
    });
    return analytics;
  });
}

export default { register };
