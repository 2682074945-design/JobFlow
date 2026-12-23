// 个人经历库路由
import { readJson, sendJson, HttpError } from '../http-utils.mjs'
import {
  normalizeProfile,
  normalizeLayout,
  BASIC_FIELDS,
  ITEM_TYPES,
  isValidPhoto
} from '../../packages/shared/model.mjs'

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
    const photo = profile.basic.photo
    if (typeof photo === 'string' && photo.trim() && !isValidPhoto(photo)) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        `${label}.basic.photo 必须为空或合法的 data:image/(png|jpeg|jpg|webp);base64 数据 URL`
      )
    }
  }
  if (profile.layout !== undefined && profile.layout !== null) {
    if (!isPlainObject(profile.layout)) {
      throw new HttpError(400, 'VALIDATION_ERROR', `${label}.layout 必须为对象`)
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
    const current = store.getSection('profile')
    const raw = body.profile
    const hasPhoto =
      isPlainObject(raw.basic) && Object.prototype.hasOwnProperty.call(raw.basic, 'photo')
    const hasLayout = Object.prototype.hasOwnProperty.call(raw, 'layout')
    const profile = normalizeProfile(raw)
    // 旧客户端/局部提交未携带 photo 或 layout 时，保留原值而不是清空
    if (!hasPhoto) profile.basic.photo = isPlainObject(current) && current.basic ? current.basic.photo || '' : ''
    if (!hasLayout) profile.layout = normalizeLayout(isPlainObject(current) ? current.layout : undefined)
    store.setSection('profile', profile)
    sendJson(res, 200, { profile })
  })
}

export default { register }
