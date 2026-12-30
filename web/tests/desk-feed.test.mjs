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

function makeStorage() {
  const store = new Map()
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  }
}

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

test('HomeEssayPanel starts collapsed and lazy-fetches prompts only once expanded', async () => {
  let fetchCalls = 0
  const sampleCatalog = {
    essay_kind: 'essay',
    kinds: { essay: 2, letter: 1, precis: 0, comprehension: 0 },
    years: [{ year: 2024, count: 2 }],
    written_tiers: { composition: 3 },
    prompts: [
      {
        id: 'essay-1',
        essay_kind: 'essay',
        year: 2024,
        exam: 'MCS Mains',
        paper: 'I',
        qnum: '1',
        question: 'Write an essay on Climate Resilience in Mizoram.',
      },
    ],
  }

  const { default: HomeEssayPanel } = loadComponent(
    path.join(ROOT, 'src/components/HomeEssayPanel.tsx'),
    {
      'react-router-dom': {
        Link: ({ to, children, ...rest }) => React.createElement('a', { href: to, ...rest }, children),
      },
      '../lib/api': {
        getEssayCatalog: async () => {
          fetchCalls += 1
          return sampleCatalog
        },
      },
    },
  )

  let tree
  await act(async () => {
    tree = create(React.createElement(HomeEssayPanel, { retry: 0 }))
  })

  assert.equal(fetchCalls, 0, 'collapsed essay panel must not fetch catalog on initial mount')
  const toggleBtn = tree.root.find((n) => n.type === 'button' && n.props.className?.includes('fhome-essay-toggle'))
  assert.equal(toggleBtn.props['aria-expanded'], false)
  assert.equal(extractText(toggleBtn.children), 'Expand prompts ▾')

  await act(async () => {
    toggleBtn.props.onClick()
  })

  assert.equal(fetchCalls, 1, 'expanding essay panel triggers a single lazy catalog fetch')
  const openBtn = tree.root.find((n) => n.type === 'button' && n.props.className?.includes('fhome-essay-toggle'))
  assert.equal(openBtn.props['aria-expanded'], true)
  assert.equal(extractText(openBtn.children), 'Fold ▲')
  assert.ok(extractText(tree.toJSON()).includes('Climate Resilience in Mizoram'))

  await act(async () => {
    openBtn.props.onClick()
  })
  await act(async () => {
    const reopen = tree.root.find((n) => n.type === 'button' && n.props.className?.includes('fhome-essay-toggle'))
    reopen.props.onClick()
  })
  assert.equal(fetchCalls, 1, 're-expanding cached essay panel does not refetch redundantly')

  await act(async () => {
    tree.unmount()
  })
})

test('HomeDeskFeed renders formatted posts, handles quiz poll voting, emoji reactions, and staff composer', async () => {
  globalThis.localStorage = makeStorage()
  globalThis.window = {
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.document = { body: { style: { overflow: '' } } }

  const samplePost = {
    id: 'post_abc123',
    kind: 'poll',
    tag: 'Quiz Poll',
    title: 'Article 371G Quick Check',
    body: 'Remember *Article 371G* for _Mizoram_ special provisions.\nRead more: https://mpsc.mizoram.gov.in/',
    poster_name: 'Sir Mapuia',
    poster_role: 'Mentor',
    credit_text: 'MPSC 2023 Prelims',
    source_url: 'https://mpsc.mizoram.gov.in/notices',
    image_data: null,
    image_caption: '',
    images: [],
    reply_to_id: null,
    reply_to: null,
    allow_comments: true,
    comment_count: 1,
    cta_label: 'Practise MPSC UDC',
    cta_path: '/exams/udc',
    view_count: 42,
    is_saved: false,
    publish_at: null,
    poll_question: 'Which Article grants special provisions to Mizoram?',
    poll_options: [
      { index: 0, text: 'Article 371A', votes: 2, pct: 25 },
      { index: 1, text: 'Article 371G', votes: 6, pct: 75 },
    ],
    poll_total_votes: 8,
    my_vote: null,
    is_quiz_poll: true,
    poll_correct_index: null,
    poll_explanation: '',
    reactions: { fire: 3, like: 1, bulb: 0, heart: 0, clap: 0 },
    my_reactions: [],
    pinned: true,
    published: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }

  let votedPayload = null
  let reactedPayload = null
  let bookmarkedPostId = null
  let copiedText = null
  const viewedIds = []

  const { default: HomeDeskFeed } = loadComponent(
    path.join(ROOT, 'src/components/HomeDeskFeed.tsx'),
    {
      'react-router-dom': {
        Link: ({ to, children, ...rest }) => React.createElement('a', { href: to, ...rest }, children),
      },
      '../lib/deskFeed': {
        DESK_FEED_EMOJIS: [
          { key: 'fire', symbol: '🔥', label: 'Fire' },
          { key: 'like', symbol: '👍', label: 'Helpful' },
          { key: 'bulb', symbol: '💡', label: 'Insightful' },
          { key: 'heart', symbol: '❤️', label: 'Love' },
          { key: 'clap', symbol: '🙏', label: 'Thanks' },
        ],
        DESK_FEED_ROLES: ['Admin', 'Mentor', 'Contributor', 'Finna Desk'],
        DESK_FEED_TAGS: ['Daily Fact', 'Quiz Poll', 'Maths Trick', 'Mizoram News', 'MPSC Notice', 'SSC Tip', 'Poster', 'General'],
        FINNA_CTA_PRESETS: [
          { label: 'UDC', ctaLabel: 'Practise MPSC UDC', path: '/exams/udc' },
          { label: 'Computer Knowledge', ctaLabel: 'Practise Basic Computer Knowledge', path: '/library/subjects/computer-science' },
        ],
        listDeskFeed: async () => ({ items: [samplePost], total: 1, has_more: false }),
        voteDeskPoll: async (postId, idx) => {
          votedPayload = { postId, idx }
          return {
            post_id: postId,
            my_vote: idx,
            poll_options: [
              { index: 0, text: 'Article 371A', votes: 2, pct: 22 },
              { index: 1, text: 'Article 371G', votes: 7, pct: 78 },
            ],
            poll_total_votes: 9,
            is_quiz_poll: true,
            poll_correct_index: 1,
            poll_explanation: 'Article 371G protects Mizo religious/social practices and customary law.',
          }
        },
        reactDeskPost: async (postId, emoji) => {
          reactedPayload = { postId, emoji }
          return {
            post_id: postId,
            reactions: { fire: 4, like: 1, bulb: 0, heart: 0, clap: 0 },
            my_reactions: ['fire'],
          }
        },
        toggleDeskBookmark: async (postId) => {
          bookmarkedPostId = postId
          return { post_id: postId, is_saved: true }
        },
        recordDeskView: async (postId) => {
          viewedIds.push(postId)
        },
        listDeskComments: async () => ({ items: [], total: 0 }),
        postDeskComment: async (postId, body) => ({
          id: 'cmt_1',
          post_id: postId,
          author_name: 'Staff',
          is_staff: true,
          body,
          created_at: new Date().toISOString(),
        }),
        deleteDeskComment: async (id) => ({ deleted: true, id }),
        isDeskViewerSignedIn: async () => true,
        createDeskPost: async (payload) => ({ ...samplePost, ...payload, id: 'post_new' }),
        updateDeskPost: async (_id, payload) => ({ ...samplePost, ...payload }),
        deleteDeskPost: async (id) => ({ deleted: true, id }),
        compressFeedImage: async () => 'data:image/webp;base64,AAAA',
      },
      '../lib/nativeBridge': {
        copyText: async (text) => {
          copiedText = text
          return true
        },
        registerBackHandler: () => () => {},
      },
    },
  )

  let tree
  await act(async () => {
    tree = create(React.createElement(HomeDeskFeed, { isStaff: true, retry: 0 }))
  })

  // Safe rich text formatting (<strong>, <em>, <a>)
  assert.ok(tree.root.findAllByType('strong').some((n) => extractText(n.children) === 'Article 371G'))
  assert.ok(tree.root.findAllByType('em').some((n) => extractText(n.children) === 'Mizoram'))
  assert.ok(
    tree.root.findAllByType('a').some((n) => n.props.href === 'https://mpsc.mizoram.gov.in/'),
  )
  assert.ok(extractText(tree.toJSON()).includes('Credit: MPSC 2023 Prelims'))
  assert.deepEqual(viewedIds, ['post_abc123'], 'view beacon fires once on load')

  // Vote on Quiz Poll option 1 -> reveals answer & worked note
  const pollOpts = tree.root.findAll((n) => n.type === 'button' && n.props.className?.includes('fhome-poll-opt'))
  assert.equal(pollOpts.length, 2)
  await act(async () => {
    await pollOpts[1].props.onClick()
  })
  assert.deepEqual(votedPayload, { postId: 'post_abc123', idx: 1 })
  assert.ok(extractText(tree.toJSON()).includes('Spot on ✓'))
  assert.ok(extractText(tree.toJSON()).includes('protects Mizo religious/social practices'))

  // React with 🔥
  const fireBtn = tree.root.find((n) => n.type === 'button' && n.props['aria-label']?.startsWith('Fire'))
  await act(async () => {
    await fireBtn.props.onClick()
  })
  assert.deepEqual(reactedPayload, { postId: 'post_abc123', emoji: 'fire' })

  // Bookmark toggle
  const bookmarkBtn = tree.root.find((n) => n.type === 'button' && n.props.className?.includes('fhome-feed-bookmark'))
  assert.equal(bookmarkBtn.props['aria-pressed'], false)
  await act(async () => {
    await bookmarkBtn.props.onClick()
  })
  assert.equal(bookmarkedPostId, 'post_abc123')
  const savedBtn = tree.root.find((n) => n.type === 'button' && n.props.className?.includes('fhome-feed-bookmark'))
  assert.equal(savedBtn.props['aria-pressed'], true)
  assert.ok(extractText(savedBtn.children).includes('Saved'))

  // Copy / Share includes shareable permalink URL
  const shareBtn = tree.root.find((n) => n.type === 'button' && n.props.className?.includes('fhome-feed-share'))
  await act(async () => {
    await shareBtn.props.onClick()
  })
  assert.ok(copiedText && copiedText.includes('*Article 371G Quick Check*'))
  assert.ok(copiedText.includes('Credit: MPSC 2023 Prelims'))
  assert.ok(
    copiedText.includes('https://study.hawayu.in/home?post=post_abc123'),
    'Copy / Share text includes shareable permalink URL',
  )

  // Staff composer opens cleanly
  const newBtn = tree.root.find((n) => n.type === 'button' && n.props.className?.includes('fhome-feed-new-btn'))
  await act(async () => {
    newBtn.props.onClick()
  })
  assert.ok(extractText(tree.toJSON()).includes('New channel post'))

  await act(async () => {
    tree.unmount()
  })
})

test('HomeDeskFeed v2 renders multi-image carousel, quoted reply, Finna CTA, deep-link banner, and composer Learner preview', async () => {
  globalThis.localStorage = makeStorage()
  globalThis.window = {
    location: {
      search: '?post=post_v2_carousel',
      href: 'https://study.hawayu.in/home?post=post_v2_carousel',
      pathname: '/home',
    },
    history: {
      replaceState() {},
    },
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.document = { body: { style: { overflow: '' } } }

  const v2Post = {
    id: 'post_v2_carousel',
    kind: 'poster',
    tag: 'Poster',
    title: 'Shortcut Keys Poster Set',
    body: 'Swipe through all 3 slides before the UDC Computer test.',
    poster_name: 'Finna Desk',
    poster_role: 'Admin',
    credit_text: 'Finna Editorial',
    source_url: '',
    image_data: 'data:image/webp;base64,SLIDE1',
    image_caption: 'Slide 1: MS Word shortcuts',
    images: [
      { data: 'data:image/webp;base64,SLIDE1', caption: 'Slide 1: MS Word shortcuts' },
      { data: 'data:image/webp;base64,SLIDE2', caption: 'Slide 2: MS Excel formulas' },
      { data: 'data:image/webp;base64,SLIDE3', caption: 'Slide 3: Browser hotkeys' },
    ],
    reply_to_id: 'post_parent_1',
    reply_to: {
      id: 'post_parent_1',
      poster_name: 'Sir Mapuia',
      title: 'Computer Knowledge Weightage',
      snippet: 'Expect 20 direct shortcut and MS Office questions in UDC.',
      has_image: true,
    },
    allow_comments: true,
    comment_count: 2,
    cta_label: 'Practise Basic Computer Knowledge',
    cta_path: '/library/subjects/computer-science',
    view_count: 128,
    is_saved: false,
    publish_at: null,
    poll_question: '',
    poll_options: [],
    poll_total_votes: 0,
    my_vote: null,
    is_quiz_poll: false,
    poll_correct_index: null,
    poll_explanation: '',
    reactions: { fire: 5, like: 2, bulb: 1, heart: 0, clap: 0 },
    my_reactions: [],
    pinned: false,
    published: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }

  let requestedPostId = null

  const { default: HomeDeskFeed, DeskPostComposerModal } = loadComponent(
    path.join(ROOT, 'src/components/HomeDeskFeed.tsx'),
    {
      'react-router-dom': {
        Link: ({ to, children, ...rest }) => React.createElement('a', { href: to, ...rest }, children),
      },
      '../lib/deskFeed': {
        DESK_FEED_EMOJIS: [
          { key: 'fire', symbol: '🔥', label: 'Fire' },
          { key: 'like', symbol: '👍', label: 'Helpful' },
          { key: 'bulb', symbol: '💡', label: 'Insightful' },
          { key: 'heart', symbol: '❤️', label: 'Love' },
          { key: 'clap', symbol: '🙏', label: 'Thanks' },
        ],
        DESK_FEED_ROLES: ['Admin', 'Mentor', 'Contributor', 'Finna Desk'],
        DESK_FEED_TAGS: ['Daily Fact', 'Quiz Poll', 'Maths Trick', 'Mizoram News', 'MPSC Notice', 'SSC Tip', 'Poster', 'General'],
        FINNA_CTA_PRESETS: [
          { label: 'UDC', ctaLabel: 'Practise MPSC UDC', path: '/exams/udc' },
          { label: 'Computer Knowledge', ctaLabel: 'Practise Basic Computer Knowledge', path: '/library/subjects/computer-science' },
        ],
        listDeskFeed: async (params = {}) => {
          if (params.post_id) requestedPostId = params.post_id
          return { items: [v2Post], total: 1, has_more: false }
        },
        voteDeskPoll: async () => {
          throw new Error('not called')
        },
        reactDeskPost: async () => {
          throw new Error('not called')
        },
        toggleDeskBookmark: async (postId) => ({ post_id: postId, is_saved: true }),
        recordDeskView: async () => {},
        listDeskComments: async () => ({
          items: [
            {
              id: 'cmt_a',
              post_id: v2Post.id,
              author_name: 'Lalnunsangi',
              is_staff: false,
              body: 'Very helpful for UDC prep!',
              created_at: new Date().toISOString(),
            },
          ],
          total: 1,
        }),
        postDeskComment: async (postId, body) => ({
          id: 'cmt_b',
          post_id: postId,
          author_name: 'Admin',
          is_staff: true,
          body,
          created_at: new Date().toISOString(),
        }),
        deleteDeskComment: async (id) => ({ deleted: true, id }),
        isDeskViewerSignedIn: async () => true,
        createDeskPost: async (payload) => ({ ...v2Post, ...payload, id: 'post_created_v2' }),
        updateDeskPost: async (_id, payload) => ({ ...v2Post, ...payload }),
        deleteDeskPost: async (id) => ({ deleted: true, id }),
        compressFeedImage: async () => 'data:image/webp;base64,BBBB',
      },
      '../lib/nativeBridge': {
        copyText: async () => true,
        registerBackHandler: () => () => {},
      },
    },
  )

  let tree
  await act(async () => {
    tree = create(React.createElement(HomeDeskFeed, { isStaff: true, retry: 0 }))
  })

  // Deep-link query param (?post=) fetches specific post and renders banner
  assert.equal(requestedPostId, 'post_v2_carousel')
  assert.ok(extractText(tree.toJSON()).includes('Showing shared post'))
  assert.ok(extractText(tree.toJSON()).includes('Show full channel'))

  // Quoted parent follow-up renders parent author, title, and snippet
  const quoteEl = tree.root.find((n) => n.props.className === 'fhome-feed-quote')
  const quoteText = extractText(quoteEl.children)
  assert.ok(quoteText.includes('Sir Mapuia'))
  assert.ok(quoteText.includes('Computer Knowledge Weightage'))
  assert.ok(quoteText.includes('Expect 20 direct shortcut'))

  // Multi-image carousel starts at 1 / 3 and advances to 2 / 3 on Next slide click
  const counterEl = () => tree.root.find((n) => n.props.className === 'fhome-carousel-counter')
  assert.equal(extractText(counterEl().children), '1 / 3')
  assert.ok(extractText(tree.toJSON()).includes('Slide 1: MS Word shortcuts'))

  const nextSlideBtn = tree.root.find((n) => n.type === 'button' && n.props['aria-label'] === 'Next slide')
  await act(async () => {
    nextSlideBtn.props.onClick()
  })
  assert.equal(extractText(counterEl().children), '2 / 3')
  assert.ok(extractText(tree.toJSON()).includes('Slide 2: MS Excel formulas'))

  // Finna internal CTA link renders with expected href and label
  const ctaLink = tree.root.find((n) => n.type === 'a' && n.props.className?.includes('fhome-feed-cta'))
  assert.equal(ctaLink.props.href, '/library/subjects/computer-science')
  assert.ok(extractText(ctaLink.children).includes('Practise Basic Computer Knowledge'))

  // Comments drawer expands and fetches comments
  const commentsBtn = tree.root.find((n) => n.type === 'button' && n.props.className?.includes('fhome-feed-comments-btn'))
  await act(async () => {
    commentsBtn.props.onClick()
  })
  assert.ok(extractText(tree.toJSON()).includes('Very helpful for UDC prep!'))

  await act(async () => {
    tree.unmount()
  })

  // Exported DeskPostComposerModal supports replyToPost + Learner preview with multi-image, quote, CTA, and draft notice
  let modalTree
  await act(async () => {
    modalTree = create(
      React.createElement(DeskPostComposerModal, {
        initialPost: {
          ...v2Post,
          published: false,
        },
        replyToPost: null,
        onClose: () => {},
        onSaved: () => {},
      }),
    )
  })

  const previewBtn = modalTree.root.find(
    (n) => n.type === 'button' && n.props.className?.includes('fhome-feed-preview-btn'),
  )
  await act(async () => {
    previewBtn.props.onClick()
  })
  const previewText = extractText(modalTree.toJSON())
  assert.ok(previewText.includes('Draft — hidden from learners until published.'))
  assert.ok(previewText.includes('Computer Knowledge Weightage'))
  assert.ok(previewText.includes('1 / 3'))
  assert.ok(previewText.includes('Practise Basic Computer Knowledge'))

  await act(async () => {
    modalTree.unmount()
  })
})
