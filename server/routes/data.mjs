// 数据导出/导入路由（导入前自动备份，校验失败不改动现有数据）
import { readJson, sendJson, HttpError } from '../http-utils.mjs'

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

export function register(router, ctx) {
  const { store } = ctx

  router.add('GET', '/api/data/export', async (req, res) => {
    sendJson(res, 200, store.exportAll())
  })

  router.add('POST', '/api/data/import', async (req, res) => {
    const body = req.body !== undefined ? req.body : await readJson(req)
    if (!isPlainObject(body)) {
      throw new HttpError(400, 'VALIDATION_ERROR', '请求体必须为 JSON 对象')
    }
    const data = body.data !== undefined ? body.data : body
    if (!isPlainObject(data)) {
      throw new HttpError(400, 'VALIDATION_ERROR', '请求体必须包含 data 对象')
    }
    let result
    try {
      result = store.importAll(data)
    } catch (err) {
      if (err && (err.name === 'StoreValidationError' || err.code === 'VALIDATION_ERROR' || err.status === 400)) {
        throw new HttpError(400, 'VALIDATION_ERROR', err.message || '导入数据校验失败')
      }
      throw err
    }
    sendJson(res, 200, {
      ok: true,
      backup: result.backup,
      counts: result.counts
    })
  })
}

export default { register }
