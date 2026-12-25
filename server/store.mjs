// JSON 文件存储：data/<section>.json + data/settings.json（0600）+ data/backups/
// 说明：存储方法均为同步实现（本地小 JSON 文件），调用方既可同步调用也可 await（await 非 Promise 值同样有效）。
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  SCHEMA_VERSION,
  SECTION_NAMES,
  ARRAY_SECTIONS,
  emptyProfile,
  normalizeProfile,
  hasTailoredResume,
  validateImportData,
  nowIso
} from '../packages/shared/model.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')

export const DEFAULT_SETTINGS = {
  provider: 'qwen',
  apiKey: '',
  baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  textModel: 'qwen-plus',
  visionModel: 'qwen-vl-plus',
  audioModel: ''
}

export class StoreValidationError extends Error {
  constructor(errors) {
    const list = Array.isArray(errors) ? errors : [String(errors || '数据校验失败')]
    super(`导入数据校验失败：${list.join('；')}`)
    this.name = 'StoreValidationError'
    this.status = 400
    this.httpStatus = 400
    this.code = 'VALIDATION_ERROR'
    this.errors = list
  }
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function defaultSectionValue(name) {
  if (name === 'profile') return emptyProfile()
  return []
}

function atomicWriteFile(filePath, content, mode) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`)
  fs.writeFileSync(tmp, content, mode ? { encoding: 'utf8', mode } : 'utf8')
  if (mode) {
    try {
      fs.chmodSync(tmp, mode)
    } catch {
      // 某些文件系统不支持 chmod，忽略
    }
  }
  try {
    fs.renameSync(tmp, filePath)
  } catch (err) {
    try {
      fs.unlinkSync(tmp)
    } catch {
      // ignore
    }
    throw err
  }
  if (mode) {
    try {
      fs.chmodSync(filePath, mode)
    } catch {
      // ignore
    }
  }
}

function safeTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

export function createStore({ dataDir, env } = {}) {
  const activeEnv = env && typeof env === 'object' ? env : process.env
  const resolvedDataDir = path.resolve(
    nonEmpty(dataDir) || nonEmpty(activeEnv.JOBFLOW_DATA_DIR) || path.join(REPO_ROOT, 'data')
  )
  const backupsDir = path.join(resolvedDataDir, 'backups')

  const sectionPath = (name) => path.join(resolvedDataDir, `${name}.json`)
  const settingsPath = path.join(resolvedDataDir, 'settings.json')

  function readJsonOrUndefined(filePath) {
    let raw
    try {
      raw = fs.readFileSync(filePath, 'utf8')
    } catch (err) {
      if (err && err.code === 'ENOENT') return undefined
      throw err
    }
    const trimmed = raw.trim()
    if (!trimmed) return undefined
    try {
      return JSON.parse(trimmed)
    } catch {
      throw new Error(`数据文件损坏，无法解析：${path.basename(filePath)}`)
    }
  }

  function assertSectionName(name) {
    if (!SECTION_NAMES.includes(name)) {
      throw new Error(`未知的数据分区：${String(name)}`)
    }
  }

  function mergeSettings(raw = {}) {
    const disk = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
    const apiKey =
      nonEmpty(disk.apiKey) ||
      nonEmpty(activeEnv.QWEN_API_KEY) ||
      nonEmpty(activeEnv.DASHSCOPE_API_KEY) ||
      ''
    const pick = (diskValue, envValue, fallback) => {
      const d = nonEmpty(diskValue)
      const e = nonEmpty(envValue)
      // 磁盘中非默认值优先于环境变量；若磁盘仅保存默认值或为空，则环境变量作为默认值生效
      if (d && d !== fallback) return d
      return e || d || fallback
    }
    return {
      provider: nonEmpty(disk.provider) || 'qwen',
      apiKey,
      baseUrl: pick(disk.baseUrl, activeEnv.QWEN_BASE_URL, DEFAULT_SETTINGS.baseUrl),
      textModel: pick(disk.textModel, activeEnv.QWEN_TEXT_MODEL, DEFAULT_SETTINGS.textModel),
      visionModel: pick(disk.visionModel, activeEnv.QWEN_VISION_MODEL, DEFAULT_SETTINGS.visionModel),
      audioModel: nonEmpty(disk.audioModel) || ''
    }
  }

  function readDiskSettings() {
    const raw = readJsonOrUndefined(settingsPath)
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
    return { ...DEFAULT_SETTINGS, ...src }
  }

  // 旧数据缺省关闭。只在有开启记录时读取简历，读取岗位本身不触发写盘。
  function normalizeJobDefaults(jobs, resumes) {
    if (!resumes && jobs.some((job) => job?.useTailoredResume === true)) {
      resumes = store.getSection('resumes')
    }
    return jobs.map((job) => {
      if (!job || typeof job !== 'object') return job
      const enabled = job.useTailoredResume === true && hasTailoredResume(job, resumes)
      return job.useTailoredResume === enabled ? job : { ...job, useTailoredResume: enabled }
    })
  }

  const store = {
    dataDir: resolvedDataDir,
    backupsDir,
    repoRoot: REPO_ROOT,

    init() {
      fs.mkdirSync(resolvedDataDir, { recursive: true })
      fs.mkdirSync(backupsDir, { recursive: true })
      for (const name of SECTION_NAMES) {
        // greetingTemplates 为可选新分区：旧库启动不创建空文件，首次显式写模板时再落盘
        if (name === 'greetingTemplates') continue
        const file = sectionPath(name)
        if (!fs.existsSync(file)) {
          atomicWriteFile(file, JSON.stringify(defaultSectionValue(name), null, 2) + '\n')
        }
      }
      if (!fs.existsSync(settingsPath)) {
        atomicWriteFile(settingsPath, JSON.stringify(DEFAULT_SETTINGS, null, 2) + '\n', 0o600)
      }
      return store
    },

    getSection(name) {
      assertSectionName(name)
      const value = readJsonOrUndefined(sectionPath(name))
      if (value === undefined || value === null) return defaultSectionValue(name)
      if (name === 'profile') return normalizeProfile(value)
      if (!Array.isArray(value)) return []
      if (name === 'jobs') return normalizeJobDefaults(value)
      return value
    },

    setSection(name, value) {
      assertSectionName(name)
      let toWrite
      if (name === 'profile') {
        toWrite = normalizeProfile(value || {})
      } else {
        if (!Array.isArray(value)) {
          const err = new Error(`${name} 必须为数组`)
          err.status = 400
          err.httpStatus = 400
          err.code = 'VALIDATION_ERROR'
          throw err
        }
        toWrite = name === 'jobs' ? normalizeJobDefaults(value) : value
      }
      atomicWriteFile(sectionPath(name), JSON.stringify(toWrite, null, 2) + '\n')
      // 删除或改绑后持久关闭，避免简历重新关联时意外恢复预选。保留定制记录 ID。
      if (name === 'resumes') {
        const jobs = readJsonOrUndefined(sectionPath('jobs'))
        if (Array.isArray(jobs) && jobs.some((job) => job?.useTailoredResume === true && !hasTailoredResume(job, toWrite))) {
          atomicWriteFile(sectionPath('jobs'), JSON.stringify(normalizeJobDefaults(jobs, toWrite), null, 2) + '\n')
        }
      }
      return toWrite
    },

    getSettings() {
      return mergeSettings(readDiskSettings())
    },

    saveSettings(patch = {}) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        const err = new Error('设置参数必须为对象')
        err.status = 400
        err.httpStatus = 400
        err.code = 'VALIDATION_ERROR'
        throw err
      }
      const disk = readDiskSettings()
      const next = { ...disk }

      if (patch.clearKey === true) {
        next.apiKey = ''
      } else if (typeof patch.apiKey === 'string') {
        const key = patch.apiKey.trim()
        // 忽略空串与掩码值，避免把掩码写回磁盘
        if (key && !key.includes('***')) next.apiKey = key
      }
      if (typeof patch.provider === 'string' && patch.provider.trim()) {
        next.provider = patch.provider.trim()
      }
      for (const field of ['baseUrl', 'textModel', 'visionModel']) {
        if (typeof patch[field] === 'string') {
          const v = patch[field].trim()
          next[field] = v || DEFAULT_SETTINGS[field]
        }
      }
      if (typeof patch.audioModel === 'string') {
        next.audioModel = patch.audioModel.trim()
      }

      const normalized = {
        provider: next.provider || DEFAULT_SETTINGS.provider,
        apiKey: next.apiKey || '',
        baseUrl: next.baseUrl || DEFAULT_SETTINGS.baseUrl,
        textModel: next.textModel || DEFAULT_SETTINGS.textModel,
        visionModel: next.visionModel || DEFAULT_SETTINGS.visionModel,
        audioModel: next.audioModel || ''
      }
      atomicWriteFile(settingsPath, JSON.stringify(normalized, null, 2) + '\n', 0o600)
      return mergeSettings(normalized)
    },

    exportAll() {
      const out = {
        schemaVersion: SCHEMA_VERSION,
        exportedAt: nowIso(),
        profile: store.getSection('profile'),
        resumes: [],
        jobs: [],
        applications: [],
        interviews: [],
        reviews: [],
        greetingTemplates: store.getSection('greetingTemplates')
      }
      for (const name of ARRAY_SECTIONS) {
        out[name] = store.getSection(name)
      }
      return out
    },

    importAll(data) {
      const result = validateImportData(data)
      if (!result.ok) throw new StoreValidationError(result.errors)

      // 先备份现有全部数据（包括本机设置）
      const backup = store.exportAll()
      backup.settings = readDiskSettings()
      const backupName = `${safeTimestamp()}.json`
      fs.mkdirSync(backupsDir, { recursive: true })
      atomicWriteFile(path.join(backupsDir, backupName), JSON.stringify(backup, null, 2) + '\n', 0o600)

      // 再替换
      store.setSection('profile', data.profile)
      for (const name of ARRAY_SECTIONS) {
        store.setSection(name, Array.isArray(data[name]) ? data[name] : [])
      }
      // 可选新分区：仅当导入数据显式包含模板分区时才落盘；旧备份缺省不新建文件、不改写其他业务文件
      if (Array.isArray(data.greetingTemplates)) {
        store.setSection('greetingTemplates', data.greetingTemplates)
      }

      return {
        backup: backupName,
        counts: {
          resumes: Array.isArray(data.resumes) ? data.resumes.length : 0,
          jobs: Array.isArray(data.jobs) ? data.jobs.length : 0,
          applications: Array.isArray(data.applications) ? data.applications.length : 0,
          interviews: Array.isArray(data.interviews) ? data.interviews.length : 0,
          reviews: Array.isArray(data.reviews) ? data.reviews.length : 0
        }
      }
    }
  }

  return store
}

export default createStore
