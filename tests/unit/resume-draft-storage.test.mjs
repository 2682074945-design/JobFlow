import test from 'node:test'
import assert from 'node:assert/strict'
import * as draft from '../../web/lib/resume-draft.js'
import {
  DRAFT_STORAGE_KEY,
  sessionSlotKey,
  saveDraftSession,
  loadDraftSession,
  clearDraftSession,
  clearAllDraftSessions,
  listDraftSessions,
  createDraftAutosave,
  recoverDraftSession,
  discardStoredDraft,
  readDraftStore
} from '../../web/lib/resume-draft-storage.js'

function fakeStorage() {
  const map = new Map()
  return {
    map,
    getItem(key) { return map.has(key) ? map.get(key) : null },
    setItem(key, value) { map.set(key, String(value)) },
    removeItem(key) { map.delete(key) }
  }
}

function makeContent() {
  return {
    basic: { name: '示例用户', summary: '负责需求调研与竞品分析' },
    items: [{ id: 'item_a', type: 'experience', title: '产品经理', org: '示例科技', bullets: ['负责需求调研与竞品分析'] }]
  }
}

test('草稿存储：按 resumeId / profile-draft 分槽保存读取清除，多简历互不覆盖', () => {
  const storage = fakeStorage()
  const c = makeContent()
  const s1 = draft.createSession(c, { resumeId: 'res_1', baseRevision: 2, now: '2026-01-01T00:00:00.000Z' })
  const s1edit = draft.applyManualEdit(s1, { targetId: 'item:item_a:bullets:0', newRaw: '草稿一' }, { now: '2026-01-01T00:00:01.000Z' })
  const s2 = draft.createSession(c, { resumeId: 'res_2', baseRevision: 1, now: '2026-01-01T00:00:00.000Z' })
  const profile = draft.createSession(c, { now: '2026-01-01T00:00:00.000Z' })
  assert.equal(sessionSlotKey('res_1'), 'res_1')
  assert.equal(sessionSlotKey(null), 'profile-draft')
  assert.equal(saveDraftSession(s1edit, { storage, now: '2026-01-01T00:00:02.000Z' }).ok, true)
  assert.equal(saveDraftSession(s2, { storage }).ok, true)
  assert.equal(saveDraftSession(profile, { storage }).ok, true)
  assert.ok(storage.getItem(DRAFT_STORAGE_KEY))
  const loaded1 = loadDraftSession('res_1', { storage })
  assert.equal(loaded1.content.items[0].bullets[0], '草稿一')
  assert.equal(loaded1.locks.length, 1)
  assert.equal(loaded1.dirty, true)
  assert.equal(loadDraftSession('res_2', { storage }).content.items[0].bullets[0], '负责需求调研与竞品分析')
  assert.equal(loadDraftSession(null, { storage }).isProfileDraft, true)
  assert.equal(listDraftSessions({ storage }).length, 3)
  assert.equal(clearDraftSession('res_1', { storage }).cleared, true)
  assert.equal(loadDraftSession('res_1', { storage }), null)
  assert.ok(loadDraftSession('res_2', { storage }))
  assert.equal(discardStoredDraft('res_2', { storage }).cleared, true)
  assert.equal(loadDraftSession('res_2', { storage }), null)
  assert.equal(clearAllDraftSessions({ storage }).ok, true)
  assert.equal(storage.getItem(DRAFT_STORAGE_KEY), null)
  assert.equal(listDraftSessions({ storage }).length, 0)
})

test('草稿存储：损坏 JSON 安全降级，不抛异常', () => {
  const storage = fakeStorage()
  storage.setItem(DRAFT_STORAGE_KEY, '{broken json')
  const read = readDraftStore({ storage })
  assert.equal(read.ok, false)
  assert.equal(read.error, 'CORRUPTED_JSON')
  assert.equal(loadDraftSession('res_1', { storage }), null)
  assert.deepEqual(listDraftSessions({ storage }), [])
  // 可重新写入覆盖损坏数据
  const session = draft.createSession(makeContent(), { resumeId: 'res_1', baseRevision: 1 })
  assert.equal(saveDraftSession(session, { storage }).ok, true)
  assert.ok(loadDraftSession('res_1', { storage }))
})

test('自动保存：300ms 防抖、连续保存只落最后一次、flush 立即写、cancel/dispose 生效', () => {
  const storage = fakeStorage()
  const timers = []
  const cancelled = []
  const schedule = (fn, ms) => {
    const entry = { fn, ms, id: timers.length + 1, cancelled: false }
    timers.push(entry)
    return entry.id
  }
  const cancel = (id) => {
    cancelled.push(id)
    const entry = timers.find((t) => t.id === id)
    if (entry) entry.cancelled = true
  }
  const autosave = createDraftAutosave({ storage, schedule, cancel, now: () => '2026-01-01T00:00:00.000Z' })
  assert.equal(autosave.debounceMs, 300)
  const c = makeContent()
  const s1 = draft.createSession(c, { resumeId: 'res_1', baseRevision: 1 })
  const s2 = draft.applyManualEdit(s1, { targetId: 'item:item_a:bullets:0', newRaw: '第一次' })
  const s3 = draft.applyManualEdit(s2, { targetId: 'item:item_a:bullets:0', newRaw: '第二次' })
  autosave.save(s2)
  assert.equal(timers.length, 1)
  assert.equal(timers[0].ms, 300)
  autosave.save(s3)
  assert.equal(timers.length, 2)
  assert.equal(timers[0].cancelled, true)
  assert.equal(cancelled.length, 1)
  assert.equal(loadDraftSession('res_1', { storage }), null)
  // 触发最后一次定时器
  timers[1].fn()
  assert.equal(loadDraftSession('res_1', { storage }).content.items[0].bullets[0], '第二次')
  // flush 立即写入未调度保存
  const s4 = draft.applyManualEdit(s3, { targetId: 'item:item_a:bullets:0', newRaw: '第三次' })
  autosave.save(s4)
  const result = autosave.flush()
  assert.equal(result.ok, true)
  assert.equal(loadDraftSession('res_1', { storage }).content.items[0].bullets[0], '第三次')
  assert.equal(autosave.hasPending(), false)
  // cancel 丢弃待保存
  const s5 = draft.applyManualEdit(s4, { targetId: 'item:item_a:bullets:0', newRaw: '第四次' })
  autosave.save(s5)
  autosave.cancel()
  assert.equal(autosave.hasPending(), false)
  autosave.flush()
  assert.equal(loadDraftSession('res_1', { storage }).content.items[0].bullets[0], '第三次')
  // dispose 后不再保存
  autosave.dispose()
  assert.equal(autosave.save(s5).ok, false)
})

test('刷新恢复接入存储：recoverDraftSession 恢复最新草稿，服务端版本变化标记过期', () => {
  const storage = fakeStorage()
  const c = makeContent()
  const session = draft.createSession(c, { resumeId: 'res_1', baseRevision: 2, now: '2026-01-01T00:00:00.000Z' })
  const edited = draft.applyManualEdit(session, { targetId: 'item:item_a:bullets:0', newRaw: '刷新前未保存' }, { now: '2026-01-01T00:00:01.000Z' })
  saveDraftSession(edited, { storage, now: '2026-01-01T00:00:02.000Z' })
  const restored = recoverDraftSession({ id: 'res_1', revision: 2, content: c }, { storage })
  assert.equal(restored.status, 'restored')
  assert.equal(restored.session.content.items[0].bullets[0], '刷新前未保存')
  assert.equal(restored.session.locks.length, 1)
  const stale = recoverDraftSession({ id: 'res_1', revision: 3, content: c }, { storage })
  assert.equal(stale.status, 'stale')
  assert.equal(stale.autoApply, false)
  const none = recoverDraftSession({ id: 'res_2', revision: 1, content: c }, { storage })
  assert.equal(none.status, 'none')
})
