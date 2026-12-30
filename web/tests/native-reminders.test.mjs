import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { loadTs } from './helpers/load-ts.mjs'

const memoryStorage = new Map()
const listeners = new Map()

globalThis.localStorage = {
  getItem: (k) => (memoryStorage.has(k) ? memoryStorage.get(k) : null),
  setItem: (k, v) => {
    memoryStorage.set(k, String(v))
  },
  removeItem: (k) => {
    memoryStorage.delete(k)
  },
  clear: () => {
    memoryStorage.clear()
  },
}

globalThis.window = {
  addEventListener: (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set())
    listeners.get(type).add(fn)
  },
  removeEventListener: (type, fn) => {
    listeners.get(type)?.delete(fn)
  },
  dispatchEvent: (ev) => {
    for (const fn of listeners.get(ev.type) || []) fn(ev)
    return true
  },
}

const nativeBridge = loadTs(new URL('../src/lib/nativeBridge.ts', import.meta.url))
const examDates = loadTs(new URL('../src/lib/examDates.ts', import.meta.url))

function setFinnaNative(bridge) {
  if (bridge === undefined) {
    delete globalThis.window.FinnaNative
  } else {
    globalThis.window.FinnaNative = bridge
  }
}

test('hasNativeReminders and helpers degrade safely when bridge is missing or versionCode <= 4', async () => {
  // Missing bridge (standard web browser)
  setFinnaNative(undefined)
  assert.equal(nativeBridge.hasNativeReminders(), false)
  assert.equal(nativeBridge.getNativeNotificationPermission(), 'unsupported')
  assert.equal(await nativeBridge.requestNativeNotificationPermission(50), 'unsupported')
  assert.deepEqual(
    nativeBridge.scheduleNativeExamReminders({
      examId: 'udc',
      examTitle: 'UDC',
      examDate: '2027-05-01',
      route: '/exams/udc',
      leadDays: [7, 1, 0],
    }),
    { ok: false, scheduled: 0, error: 'Native reminders unavailable' },
  )
  assert.deepEqual(nativeBridge.cancelNativeExamReminders('udc'), {
    ok: false,
    error: 'Native reminders unavailable',
  })

  // Older APK (versionCode <= 4): has FinnaNative without reminder methods
  setFinnaNative({
    setTheme: () => {},
    printPage: () => {},
    setModalOpen: () => {},
    saveBase64File: () => {},
  })
  assert.equal(nativeBridge.hasNativeReminders(), false)
  assert.equal(nativeBridge.getNativeNotificationPermission(), 'unsupported')
  assert.equal(await nativeBridge.requestNativeNotificationPermission(50), 'unsupported')
  assert.equal(
    nativeBridge.scheduleNativeExamReminders({
      examId: 'udc',
      examTitle: 'UDC',
      examDate: '2027-05-01',
      route: '/exams/udc',
      leadDays: [7, 1, 0],
    }).ok,
    false,
  )
  assert.equal(nativeBridge.cancelNativeExamReminders('udc').ok, false)
})

test('versionCode 5 bridge schedules, cancels, and handles bridge exceptions cleanly', () => {
  const scheduledPayloads = []
  const cancelledIds = []

  setFinnaNative({
    getNotificationPermissionStatus: () => 'granted',
    requestNotificationPermission: () => {},
    scheduleExamReminders: (json) => {
      const parsed = JSON.parse(json)
      scheduledPayloads.push(parsed)
      return JSON.stringify({ ok: true, scheduled: parsed.leadDays.length })
    },
    cancelExamReminders: (examId) => {
      cancelledIds.push(examId)
      return JSON.stringify({ ok: true })
    },
  })

  assert.equal(nativeBridge.hasNativeReminders(), true)
  assert.equal(nativeBridge.getNativeNotificationPermission(), 'granted')

  const res = nativeBridge.scheduleNativeExamReminders({
    examId: 'mes',
    examTitle: 'Mizoram Engineering Service (MES)',
    examDate: '2027-08-12',
    route: '/exams/mes',
    leadDays: [30, 7, 1, 0],
  })
  assert.deepEqual(res, { ok: true, scheduled: 4 })
  assert.equal(scheduledPayloads.length, 1)
  assert.deepEqual(scheduledPayloads[0], {
    examId: 'mes',
    examTitle: 'Mizoram Engineering Service (MES)',
    examDate: '2027-08-12',
    route: '/exams/mes',
    leadDays: [30, 7, 1, 0],
    hour: 9,
    minute: 0,
  })

  const cancelRes = nativeBridge.cancelNativeExamReminders('mes')
  assert.deepEqual(cancelRes, { ok: true })
  assert.deepEqual(cancelledIds, ['mes'])

  // Malformed JSON returned by native side is handled gracefully
  setFinnaNative({
    scheduleExamReminders: () => '{bad-json',
    cancelExamReminders: () => {
      throw new Error('bridge crash')
    },
  })
  const badSched = nativeBridge.scheduleNativeExamReminders({
    examId: 'mes',
    examTitle: 'MES',
    examDate: '2027-08-12',
    route: '/exams/mes',
    leadDays: [7],
  })
  assert.equal(badSched.ok, false)
  assert.equal(badSched.scheduled, 0)
  const badCancel = nativeBridge.cancelNativeExamReminders('mes')
  assert.equal(badCancel.ok, false)
  assert.equal(badCancel.error, 'bridge crash')
})

test('requestNativeNotificationPermission resolves on event, short-circuits if granted, and handles timeout', async () => {
  let requestCalls = 0
  let currentStatus = 'granted'

  setFinnaNative({
    getNotificationPermissionStatus: () => currentStatus,
    requestNotificationPermission: () => {
      requestCalls += 1
    },
    scheduleExamReminders: () => '{"ok":true,"scheduled":0}',
    cancelExamReminders: () => '{"ok":true}',
  })

  // Already granted -> resolves immediately without prompting
  assert.equal(await nativeBridge.requestNativeNotificationPermission(50), 'granted')
  assert.equal(requestCalls, 0)

  // Prompt -> native dispatches granted event
  currentStatus = 'prompt'
  setFinnaNative({
    getNotificationPermissionStatus: () => currentStatus,
    requestNotificationPermission: () => {
      requestCalls += 1
      queueMicrotask(() => {
        currentStatus = 'granted'
        globalThis.window.dispatchEvent({
          type: nativeBridge.NATIVE_NOTIFICATION_PERMISSION_EVENT,
          detail: { status: 'granted' },
        })
      })
    },
    scheduleExamReminders: () => '{"ok":true,"scheduled":0}',
    cancelExamReminders: () => '{"ok":true}',
  })
  assert.equal(await nativeBridge.requestNativeNotificationPermission(500), 'granted')
  assert.equal(requestCalls, 1)

  // Prompt -> native dispatches denied event
  currentStatus = 'prompt'
  setFinnaNative({
    getNotificationPermissionStatus: () => currentStatus,
    requestNotificationPermission: () => {
      queueMicrotask(() => {
        currentStatus = 'denied'
        globalThis.window.dispatchEvent({
          type: nativeBridge.NATIVE_NOTIFICATION_PERMISSION_EVENT,
          detail: { status: 'denied' },
        })
      })
    },
    scheduleExamReminders: () => '{"ok":true,"scheduled":0}',
    cancelExamReminders: () => '{"ok":true}',
  })
  assert.equal(await nativeBridge.requestNativeNotificationPermission(500), 'denied')

  // Timeout fallback when no event arrives
  currentStatus = 'prompt'
  setFinnaNative({
    getNotificationPermissionStatus: () => currentStatus,
    requestNotificationPermission: () => {},
    scheduleExamReminders: () => '{"ok":true,"scheduled":0}',
    cancelExamReminders: () => '{"ok":true}',
  })
  assert.equal(await nativeBridge.requestNativeNotificationPermission(25), 'denied')
  assert.equal(listeners.get(nativeBridge.NATIVE_NOTIFICATION_PERMISSION_EVENT)?.size || 0, 0)
})

test('examDates automatically schedules, updates, cancels, and bulk-syncs native Android reminders', async () => {
  memoryStorage.clear()
  const scheduled = []
  const cancelled = []

  setFinnaNative({
    getNotificationPermissionStatus: () => 'granted',
    requestNotificationPermission: () => {},
    scheduleExamReminders: (json) => {
      const parsed = JSON.parse(json)
      scheduled.push(parsed)
      return JSON.stringify({ ok: true, scheduled: parsed.leadDays.length })
    },
    cancelExamReminders: (examId) => {
      cancelled.push(examId)
      return JSON.stringify({ ok: true })
    },
  })

  // Saving an exam target schedules native reminders at 09:00
  await examDates.savePersonalExamTarget(
    {
      examId: 'group-b-gazetted',
      examTitle: 'Group B · Gazetted',
      examDate: '2027-06-20',
      dailyGoal: 40,
      milestones: [30, 14, 7, 1, 0],
    },
    false,
  )

  assert.equal(scheduled.length, 1)
  assert.deepEqual(scheduled[0], {
    examId: 'group-b-gazetted',
    examTitle: 'Group B · Gazetted',
    examDate: '2027-06-20',
    route: '/exams/group-b-gazetted',
    leadDays: [30, 14, 7, 1, 0],
    hour: 9,
    minute: 0,
  })
  assert.equal(cancelled.length, 0)

  // Saving with empty milestones cancels native reminders for that exam
  await examDates.savePersonalExamTarget(
    {
      examId: 'group-b-gazetted',
      examTitle: 'Group B · Gazetted',
      examDate: '2027-06-20',
      dailyGoal: 40,
      milestones: [],
    },
    false,
  )
  assert.equal(scheduled.length, 1)
  assert.deepEqual(cancelled, ['group-b-gazetted'])

  // Save two active exams and verify syncAllNativeExamReminders schedules both
  await examDates.savePersonalExamTarget(
    {
      examId: 'ldc',
      examTitle: 'LDC',
      examDate: '2027-07-01',
      dailyGoal: 60,
      milestones: [14, 7, 1],
    },
    false,
  )
  await examDates.savePersonalExamTarget(
    {
      examId: 'udc',
      examTitle: 'UDC',
      examDate: '2027-09-10',
      dailyGoal: 40,
      milestones: [30, 0],
    },
    false,
  )

  scheduled.length = 0
  cancelled.length = 0
  const totalSynced = examDates.syncAllNativeExamReminders()
  assert.equal(totalSynced, 5)
  assert.equal(scheduled.length, 2)
  assert.deepEqual(
    scheduled.map((s) => s.examId),
    ['ldc', 'udc'],
  )
  assert.deepEqual(cancelled, ['group-b-gazetted'])

  // Removing an exam target cancels native reminders
  cancelled.length = 0
  await examDates.removePersonalExamTarget('ldc', false)
  assert.deepEqual(cancelled, ['ldc'])
})

test('Play-Store safety, version bump, and Human-Voice Guardrail across Android & web reminder files', async () => {
  const manifest = await fs.readFile(
    new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url),
    'utf8',
  )
  assert.ok(manifest.includes('android.permission.POST_NOTIFICATIONS'))
  assert.ok(manifest.includes('android.permission.RECEIVE_BOOT_COMPLETED'))
  assert.ok(manifest.includes('in.hawayu.finna.FinnaReminderReceiver'))
  assert.ok(!manifest.includes('USE_EXACT_ALARM'), 'Must never request Play-Store-restricted USE_EXACT_ALARM')
  assert.ok(!manifest.includes('SCHEDULE_EXACT_ALARM'), 'Must never request Play-Store-restricted SCHEDULE_EXACT_ALARM')

  const gradle = await fs.readFile(new URL('../android/app/build.gradle', import.meta.url), 'utf8')
  assert.match(gradle, /versionCode\s+5/)
  assert.match(gradle, /versionName\s+"1\.0\.4"/)

  const forbidden = /\b(ai|llm|large language model|chatgpt|openai|anthropic|claude|gemini|gpt-[345o]|groq|llama|qwen|auto-generated|ai-assisted|ai-generated)\b/i
  for (const rel of [
    '../src/lib/nativeBridge.ts',
    '../src/lib/examDates.ts',
    '../src/components/ExamCountdownBanner.tsx',
    '../android/app/src/main/java/in/hawayu/finna/FinnaReminderScheduler.java',
    '../android/app/src/main/java/in/hawayu/finna/FinnaReminderReceiver.java',
  ]) {
    const src = await fs.readFile(new URL(rel, import.meta.url), 'utf8')
    const match = src.match(forbidden)
    assert.equal(match, null, `${rel} must not mention AI/LLM/models, found: ${match?.[0]}`)
  }
})
