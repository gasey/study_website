import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const React = require('react')
const { create, act } = require('react-test-renderer')

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')

function loadComponent(entryPath, overrides = {}) {
  const cache = new Map()
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports
    const mod = { exports: {} }
    cache.set(file, mod)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText
    new Function('require', 'module', 'exports', code)(
      (id) => {
        if (overrides[id]) return overrides[id]
        if (!id.startsWith('.')) return require(id)
        const base = path.resolve(path.dirname(file), id)
        const resolved = [base, base + '.ts', base + '.tsx', base + '.json'].find(
          (c) => fs.existsSync(c) && fs.statSync(c).isFile(),
        )
        if (!resolved) throw new Error(`Cannot resolve ${id} from ${file}`)
        if (overrides[resolved]) return overrides[resolved]
        return load(resolved)
      },
      mod,
      mod.exports,
    )
    return mod.exports
  }
  return load(entryPath)
}

function extractText(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  return extractText(node.children || [])
}

function setupBrowserGlobals() {
  globalThis.window = {
    setTimeout,
    clearTimeout,
    location: { origin: 'https://finna.hawayu.in' },
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.document = {
    referrer: '',
    body: { style: { overflow: '' } },
  }
}

test('Feedback screen handles category selection, validation, submission receipt, and My tickets replies', async () => {
  setupBrowserGlobals()

  let currentParams = new URLSearchParams('from=%2Fexams%2Fudc')
  const submittedPayloads = []

  const existingTicket = {
    id: 'fb_existing1',
    reference_code: 'FIN-7Q4W2',
    category: 'question_error',
    severity: 'normal',
    subject: 'Q42 answer key typo in UDC 2023',
    message: 'Option B should be Mizoram Legislative Assembly instead of Parliament.',
    status: 'resolved',
    page_url: '/bank/q_42',
    platform: 'web',
    has_screenshot: true,
    admin_reply: 'Thanks for spotting this! We checked the official key and updated Q42.',
    created_at: new Date(Date.now() - 3600_000).toISOString(),
    updated_at: new Date().toISOString(),
    resolved_at: new Date().toISOString(),
  }

  const feedbackLib = loadComponent(path.join(ROOT, 'src/lib/feedback.ts'), {
    './accountContext': {
      accountContext: async () => ({ authenticated: false }),
      checkSessionRejected: async () => {},
    },
    './deskFeed': {
      compressFeedImage: async () => 'data:image/webp;base64,AAAA',
      getDeskDeviceId: () => 'device-test-12345678',
    },
    './nativeBridge': {
      isCapacitorNative: () => false,
    },
    './review': {
      clearAdminReadCache: () => {},
      reviewRequest: async () => ({}),
      reviewSession: async () => ({ csrf: 'csrf-token' }),
    },
  })

  const { default: Feedback } = loadComponent(path.join(ROOT, 'src/screens/Feedback.tsx'), {
    'react-router-dom': {
      Link: ({ to, children, ...rest }) => React.createElement('a', { href: to, ...rest }, children),
      useSearchParams: () => [
        currentParams,
        (updater) => {
          currentParams = typeof updater === 'function' ? updater(currentParams) : new URLSearchParams(updater)
        },
      ],
    },
    '../lib/api': {
      getAccountSession: async () => ({
        authenticated: true,
        email: 'learner@mizoram.in',
      }),
    },
    '../lib/feedback': {
      ...feedbackLib,
      detectFeedbackPlatform: () => 'web',
      listMyFeedback: async () => ({
        items: [existingTicket],
        total: 1,
      }),
      submitFeedback: async (payload) => {
        submittedPayloads.push(payload)
        return {
          id: 'fb_new999',
          reference_code: 'FIN-9K2M4',
          category: payload.category,
          severity: payload.severity || 'normal',
          subject: payload.subject,
          message: payload.message,
          status: 'open',
          page_url: payload.page_url || '/feedback',
          platform: payload.platform || 'web',
          has_screenshot: Boolean(payload.screenshot_data),
          admin_reply: '',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          resolved_at: null,
        }
      },
    },
    '../lib/nativeBridge': {
      copyText: async () => true,
    },
  })

  let tree
  await act(async () => {
    tree = create(React.createElement(Feedback))
  })

  // Auto-captured page context from ?from= and live ticket count badge
  const initialText = extractText(tree.toJSON())
  assert.ok(initialText.includes('Page: /exams/udc'))
  const myTicketsTab = tree.root.find(
    (n) => n.type === 'button' && n.props.role === 'tab' && extractText(n.children).includes('My tickets'),
  )
  assert.ok(extractText(myTicketsTab.children).includes('1'), 'My tickets tab shows live badge count')

  // Select category: Wrong question / Answer key + Urgency: Urgent
  const questionCatBtn = tree.root.find(
    (n) => n.type === 'button' && extractText(n.children).includes('Wrong question / Answer key'),
  )
  const urgentBtn = tree.root.find(
    (n) => n.type === 'button' && extractText(n.children).includes('Urgent'),
  )
  await act(async () => {
    questionCatBtn.props.onClick()
    urgentBtn.props.onClick()
  })
  assert.equal(questionCatBtn.props['aria-pressed'], true)
  assert.equal(urgentBtn.props['aria-pressed'], true)

  // Validation: empty subject & details must block submit and show alert
  const form = tree.root.findByType('form')
  await act(async () => {
    await form.props.onSubmit({ preventDefault() {} })
  })
  assert.equal(submittedPayloads.length, 0)
  assert.ok(extractText(tree.toJSON()).includes('at least 3 characters'))

  // Fill valid subject, short details -> still blocked
  const subjectInput = tree.root.findByProps({ id: 'feedback-subject' })
  const detailsTextarea = tree.root.findByProps({ id: 'feedback-details' })
  await act(async () => {
    subjectInput.props.onChange({ target: { value: 'Incorrect key on Q18' } })
    detailsTextarea.props.onChange({ target: { value: 'Short' } })
  })
  await act(async () => {
    await tree.root.findByType('form').props.onSubmit({ preventDefault() {} })
  })
  assert.equal(submittedPayloads.length, 0)
  assert.ok(extractText(tree.toJSON()).includes('at least 10 characters'))

  // Fill full valid details -> submits and renders receipt with FIN-9K2M4
  await act(async () => {
    tree.root
      .findByProps({ id: 'feedback-details' })
      .props.onChange({ target: { value: 'The official MPSC key lists Option C for Q18 in 2024.' } })
  })
  await act(async () => {
    await tree.root.findByType('form').props.onSubmit({ preventDefault() {} })
  })

  assert.equal(submittedPayloads.length, 1)
  assert.equal(submittedPayloads[0].category, 'question_error')
  assert.equal(submittedPayloads[0].severity, 'urgent')
  assert.equal(submittedPayloads[0].page_url, '/exams/udc')
  assert.equal(submittedPayloads[0].contact_email, 'learner@mizoram.in')

  const receiptText = extractText(tree.toJSON())
  assert.ok(receiptText.includes('FIN-9K2M4'), 'Receipt shows ticket reference code')
  assert.ok(receiptText.includes('View in My tickets'))
  assert.ok(receiptText.includes('Send another'))

  // Switch to My tickets via receipt CTA -> renders admin_reply box
  const viewTicketsBtn = tree.root.find(
    (n) => n.type === 'button' && extractText(n.children) === 'View in My tickets',
  )
  await act(async () => {
    viewTicketsBtn.props.onClick()
  })

  const ticketsText = extractText(tree.toJSON())
  assert.ok(ticketsText.includes('FIN-7Q4W2'))
  assert.ok(ticketsText.includes('Finna team reply'))
  assert.ok(
    ticketsText.includes('We checked the official key and updated Q42.'),
    'My tickets renders highlighted Finna team reply',
  )

  await act(async () => {
    tree.unmount()
  })
})

test('AdminFeedbackInbox filters tickets, saves reply & status, and deletes after confirmation', async () => {
  setupBrowserGlobals()

  const sampleTicket = {
    id: 'fb_admin1',
    reference_code: 'FIN-3P8X9',
    category: 'complaint',
    severity: 'urgent',
    subject: 'Mock timer froze on mobile',
    message: 'During timed UDC mock the countdown stopped at 12:00.',
    status: 'open',
    page_url: '/exams/udc/mock',
    platform: 'expo_native',
    app_version: '1.4.0',
    contact_name: 'Zuala',
    contact_email: 'zuala@example.com',
    screenshot_data: null,
    has_screenshot: false,
    user_id: 'usr_123',
    admin_reply: '',
    admin_notes: '',
    resolved_by: null,
    resolved_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }

  let updatedCall = null
  let deletedId = null

  const feedbackLib = loadComponent(path.join(ROOT, 'src/lib/feedback.ts'), {
    './accountContext': {
      accountContext: async () => ({ authenticated: true, csrf: 'csrf' }),
      checkSessionRejected: async () => {},
    },
    './deskFeed': {
      compressFeedImage: async () => 'data:image/webp;base64,AAAA',
      getDeskDeviceId: () => 'device-admin-12345678',
    },
    './nativeBridge': {
      isCapacitorNative: () => false,
    },
    './review': {
      clearAdminReadCache: () => {},
      reviewRequest: async () => ({}),
      reviewSession: async () => ({ csrf: 'csrf-token' }),
    },
  })

  const { default: AdminFeedbackInbox } = loadComponent(
    path.join(ROOT, 'src/components/AdminFeedbackInbox.tsx'),
    {
      '../lib/feedback': {
        ...feedbackLib,
        listAdminFeedback: async () => ({
          items: [sampleTicket],
          total: 1,
          has_more: false,
          counts: { open: 1, in_review: 2, resolved: 5, closed: 0, all: 8 },
        }),
        updateAdminFeedback: async (id, patch) => {
          updatedCall = { id, patch }
          return { ...sampleTicket, ...patch }
        },
        deleteAdminFeedback: async (id) => {
          deletedId = id
          return { deleted: true, id }
        },
      },
      '../lib/nativeBridge': {
        registerBackHandler: () => () => {},
      },
    },
  )

  let tree
  await act(async () => {
    tree = create(React.createElement(AdminFeedbackInbox))
  })

  const rendered = extractText(tree.toJSON())
  assert.ok(rendered.includes('FIN-3P8X9'))
  assert.ok(rendered.includes('Urgent'))
  assert.ok(rendered.includes('Finna Native'))
  assert.ok(rendered.includes('Zuala'))

  // Edit reply, internal notes, and save
  const textareas = tree.root.findAllByType('textarea')
  assert.equal(textareas.length, 2)
  await act(async () => {
    textareas[0].props.onChange({ target: { value: 'We fixed the timer pause in v1.4.1.' } })
    textareas[1].props.onChange({ target: { value: 'Verified on Android 14.' } })
  })
  const saveBtn = tree.root.find(
    (n) => n.type === 'button' && extractText(n.children) === 'Save & update',
  )
  await act(async () => {
    await saveBtn.props.onClick()
  })
  assert.deepEqual(updatedCall, {
    id: 'fb_admin1',
    patch: {
      status: 'open',
      admin_reply: 'We fixed the timer pause in v1.4.1.',
      admin_notes: 'Verified on Android 14.',
    },
  })

  // Confirmable Delete flow
  const deleteBtn = tree.root.find(
    (n) => n.type === 'button' && extractText(n.children) === 'Delete',
  )
  await act(async () => {
    deleteBtn.props.onClick()
  })
  const confirmBtn = tree.root.find(
    (n) => n.type === 'button' && extractText(n.children) === 'Confirm delete',
  )
  await act(async () => {
    await confirmBtn.props.onClick()
  })
  assert.equal(deletedId, 'fb_admin1')

  await act(async () => {
    tree.unmount()
  })
})
