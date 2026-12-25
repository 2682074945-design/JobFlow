// W2 独立 mock handler：resume.skill.S01–S06（W0 在 packages/ai/mock/index.mjs 合并）
// 说明：路由在无 Key/offline 时直接走 runSkillLocal；本文件用于 mock 通道/测试替身。
import { normalizeContent } from '../../shared/model.mjs'
import { runSkillLocal } from '../../resume/skills.mjs'

function handlerFor(skillId) {
  return (payload = {}) => {
    const content = normalizeContent(payload.content || payload.profile || payload.draft || {})
    const scope = payload.scope || { kind: 'resume' }
    const result = runSkillLocal({
      ...payload,
      skillId,
      content,
      scope,
      job: payload.job || null
    })
    return {
      content: result.content,
      changes: (result.preview && result.preview.diff) || [],
      suggestions: result.suggestions || [],
      matchMatrix: result.matchMatrix || null,
      audit: result.audit || null,
      noChange: result.status === 'no_change'
        ? { direction: (result.preview && result.preview.oneLineHint) || '当前范围内没有安全改动' }
        : null
    }
  }
}

export const handlers = {
  'resume.skill.S01': handlerFor('S01'),
  'resume.skill.S02': handlerFor('S02'),
  'resume.skill.S03': handlerFor('S03'),
  'resume.skill.S04': handlerFor('S04'),
  'resume.skill.S05': handlerFor('S05'),
  'resume.skill.S06': handlerFor('S06')
}

export default { handlers }
