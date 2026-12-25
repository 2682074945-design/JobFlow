// JobFlow V2 — 草稿自动保存/恢复存储适配（浏览器 localStorage；可注入假存储单测）
// 键：jobflow-resume-edit-session-v1；按 resumeId || "profile-draft" 分槽存储当前会话。
// 模块顶层不访问 window/localStorage；只存会话数据，不含 Key/设置/其他岗位数据。
import { restoreSession, contentHash } from './resume-draft.js'

export const DRAFT_STORAGE_KEY = 'jobflow-resume-edit-session-v1'
export const DRAFT_SLOT_PROFILE = 'profile-draft'
export const DRAFT_AUTOSAVE_DEBOUNCE_MS = 300

export function sessionSlotKey(resumeId) {
  return resumeId ? String(resumeId) : DRAFT_SLOT_PROFILE
}

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') return storage
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage && typeof globalThis.localStorage.getItem === 'function') {
      return globalThis.localStorage
    }
  } catch {
    // 隐私模式或 Node 环境无 localStorage
  }
  return null
}

function emptyStore() {
  return { version: 1, updatedAt: null, sessions: {} }
}

function normalizeStore(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyStore()
  if (parsed.sessions && typeof parsed.sessions === 'object' && !Array.isArray(parsed.sessions)) {
    return {
      version: parsed.version || 1,
      updatedAt: parsed.updatedAt || null,
      sessions: { ...parsed.sessions }
    }
  }
  // 兼容直接存单个会话的旧形状
  if (parsed.sessionId && parsed.content) {
    const store = emptyStore()
    store.sessions[sessionSlotKey(parsed.resumeId)] = parsed
    store.updatedAt = parsed.updatedAt || null
    return store
  }
  return emptyStore()
}

export function readDraftStore(options = {}) {
  const storage = resolveStorage(options.storage)
  if (!storage) return { ok: false, error: 'NO_STORAGE', store: emptyStore() }
  let raw = null
  try {
    raw = storage.getItem(DRAFT_STORAGE_KEY)
  } catch {
    return { ok: false, error: 'READ_FAILED', store: emptyStore() }
  }
  if (!raw) return { ok: true, store: emptyStore() }
  try {
    return { ok: true, store: normalizeStore(JSON.parse(raw)) }
  } catch {
    return { ok: false, error: 'CORRUPTED_JSON', store: emptyStore() }
  }
}

function writeDraftStore(store, options = {}) {
  const storage = resolveStorage(options.storage)
  if (!storage) return { ok: false, error: 'NO_STORAGE' }
  try {
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(store))
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err && err.name === 'QuotaExceededError' ? 'QUOTA_EXCEEDED' : 'WRITE_FAILED' }
  }
}

function plainSession(session) {
  if (!session || typeof session !== 'object') return null
  const out = JSON.parse(JSON.stringify(session))
  delete out.saveError
  return out
}

export function saveDraftSession(session, options = {}) {
  const plain = plainSession(session)
  if (!plain) return { ok: false, error: 'INVALID_SESSION' }
  const read = readDraftStore(options)
  if (!read.ok && read.error === 'NO_STORAGE') return { ok: false, error: 'NO_STORAGE' }
  const store = read.store
  const slot = sessionSlotKey(plain.resumeId)
  store.sessions[slot] = plain
  store.version = 1
  store.updatedAt = options.now || new Date().toISOString()
  const written = writeDraftStore(store, options)
  if (!written.ok) return written
  return { ok: true, slot, key: DRAFT_STORAGE_KEY, updatedAt: store.updatedAt }
}

export function loadDraftSession(resumeId, options = {}) {
  const read = readDraftStore(options)
  if (!read.ok) return null
  const slot = sessionSlotKey(resumeId)
  const session = read.store.sessions[slot]
  return session && typeof session === 'object' ? session : null
}

export function clearDraftSession(resumeId, options = {}) {
  const read = readDraftStore(options)
  if (!read.ok && read.error === 'NO_STORAGE') return { ok: false, error: 'NO_STORAGE' }
  const store = read.store
  const slot = sessionSlotKey(resumeId)
  if (!Object.prototype.hasOwnProperty.call(store.sessions, slot)) return { ok: true, cleared: false, slot }
  delete store.sessions[slot]
  store.updatedAt = options.now || new Date().toISOString()
  const written = writeDraftStore(store, options)
  return written.ok ? { ok: true, cleared: true, slot } : written
}

export function clearAllDraftSessions(options = {}) {
  const storage = resolveStorage(options.storage)
  if (!storage) return { ok: false, error: 'NO_STORAGE' }
  try {
    if (typeof storage.removeItem === 'function') storage.removeItem(DRAFT_STORAGE_KEY)
    else storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(emptyStore()))
    return { ok: true }
  } catch {
    return { ok: false, error: 'WRITE_FAILED' }
  }
}

export function listDraftSessions(options = {}) {
  const read = readDraftStore(options)
  if (!read.ok) return []
  return Object.entries(read.store.sessions).map(([slot, session]) => ({
    slot,
    resumeId: session && session.resumeId !== undefined ? session.resumeId : (slot === DRAFT_SLOT_PROFILE ? null : slot),
    updatedAt: session && session.updatedAt ? session.updatedAt : read.store.updatedAt,
    dirty: Boolean(session && session.dirty),
    session
  }))
}

export function recoverDraftSession(currentResume, options = {}) {
  const current = currentResume && currentResume.resume ? currentResume.resume : (currentResume || {})
  const resumeId = options.resumeId !== undefined ? options.resumeId : (current.id ?? current.resumeId ?? null)
  const stored = loadDraftSession(resumeId, options)
  if (!stored) return { status: 'none', session: null, restorable: false, stale: false, reason: 'no_stored_session' }
  return restoreSession(stored, current, options)
}

export function discardStoredDraft(resumeId, options = {}) {
  return clearDraftSession(resumeId, options)
}

/** 300ms 防抖自动保存器；schedule/cancel 可注入以做确定性单测 */
export function createDraftAutosave(options = {}) {
  const storage = options.storage
  const debounceMs = options.debounceMs !== undefined ? Number(options.debounceMs) : DRAFT_AUTOSAVE_DEBOUNCE_MS
  const schedule = typeof options.schedule === 'function'
    ? options.schedule
    : ((fn, ms) => setTimeout(fn, ms))
  const cancel = typeof options.cancel === 'function'
    ? options.cancel
    : ((id) => clearTimeout(id))
  let timer = null
  let pendingSession = null
  let lastResult = null
  let disposed = false

  const flush = () => {
    if (timer !== null) {
      try { cancel(timer) } catch { /* ignore */ }
      timer = null
    }
    if (!pendingSession) return lastResult || { ok: true, skipped: true }
    const session = pendingSession
    pendingSession = null
    lastResult = saveDraftSession(session, { storage, now: options.now ? options.now() : undefined })
    return lastResult
  }

  const save = (session) => {
    if (disposed || !session) return { ok: false, error: disposed ? 'DISPOSED' : 'INVALID_SESSION' }
    pendingSession = session
    if (timer !== null) {
      try { cancel(timer) } catch { /* ignore */ }
    }
    timer = schedule(() => {
      timer = null
      if (pendingSession) {
        const pending = pendingSession
        pendingSession = null
        lastResult = saveDraftSession(pending, { storage, now: options.now ? options.now() : undefined })
      }
    }, debounceMs)
    return { ok: true, scheduled: true, debounceMs }
  }

  const cancelPending = () => {
    if (timer !== null) {
      try { cancel(timer) } catch { /* ignore */ }
      timer = null
    }
    pendingSession = null
  }

  const dispose = () => {
    cancelPending()
    disposed = true
  }

  return {
    save,
    flush,
    cancel: cancelPending,
    dispose,
    hasPending: () => pendingSession !== null,
    pendingCount: () => (pendingSession ? 1 : 0),
    getLastResult: () => lastResult,
    get debounceMs() { return debounceMs }
  }
}

export { contentHash }
