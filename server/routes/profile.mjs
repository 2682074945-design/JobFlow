// 个人经历库路由
import { readJson, sendJson, HttpError } from '../http-utils.mjs'
import { normalizeProfile, BASIC_FIELDS, ITEM_TYPES } from '../../packages/shared/model.mjs'

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

export function validateProfileInput(profile, label = 'profile') {
  if (!isPlainObject(profile)) {
    throw new HttpError(400, 'VALIDATION_ERROR', `${label} 必须为对象`)
  }
  if (profile.basic !== undefined) {
    if (!isPlainObject(profile.basic)) throw new HttpError(400, 'VALIDATION_ERROR', `${label}.basic 必须为对象`)
    for (const field of BASIC_FIELDS) {
      const v = profile.basic[field]
      if (v !== undefined && v !== null && typeof v !== 'string') {
        throw new HttpError(400, 'VALIDATION_ERROR', `${label}.basic.${field} 必须为字符串`)
      }
    }
  }
  if (profile.skills !== undefined) {
    if (!Array.isArray(profile.skills)) throw new HttpError(400, 'VALIDATION_ERROR', `${label}.skills 必须为字符串数组`)
    if (profile.skills.some((s) => typeof s !== 'string')) {
      throw new HttpError(400, 'VALIDATION_ERROR', `${label}.skills 中的每一项必须为字符串`)
    }
  }
  if (profile.items !== undefined) {
    if (!Array.isArray(profile.items)) throw new HttpError(400, 'VALIDATION_ERROR', `${label}.items 必须为数组`)
    profile.items.forEach((item, index) => {
      if (!isPlainObject(item)) throw new HttpError(400, 'VALIDATION_ERROR', `${label}.items[${index}] 必须为对象`)
      if (item.type !== undefined && !ITEM_TYPES.includes(item.type)) {
        throw new HttpError(400, 'VALIDATION_ERROR', `${label}.items[${index}].type 必须为 education、experience 或 project`)
      }
      if (item.bullets !== undefined && !Array.isArray(item.bullets)) {
        throw new HttpError(400, 'VALIDATION_ERROR', `${label}.items[${index}].bullets 必须为数组`)
      }
      if (item.tags !== undefined && !Array.isArray(item.tags)) {
        throw new HttpError(400, 'VALIDATION_ERROR', `${label}.items[${index}].tags 必须为数组`)
      }
      for (const field of ['title', 'org', 'role', 'start', 'end']) {
        const v = item[field]
        if (v !== undefined && v !== null && typeof v !== 'string') {
          throw new HttpError(400, 'VALIDATION_ERROR', `${label}.items[${index}].${field} 必须为字符串`)
        }
      }
    })
  }
}

export function register(router, ctx) {
  const { store } = ctx

  router.add('PUT', '/api/profile', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)
    if (!isPlainObject(body) || body.profile === undefined) {
      throw new HttpError(400, 'VALIDATION_ERROR', '请求体必须包含 profile 对象')
    }
    validateProfileInput(body.profile)
    const profile = normalizeProfile(body.profile)
    store.setSection('profile', profile)
    sendJson(res, 200, { profile })
  })
}

export default { register }
