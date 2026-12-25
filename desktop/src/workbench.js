function Workbench() {
  const workbench = 'story'
  const [files, setFiles] = useState([])
  const [editorMode, setEditorMode] = useState('source')
  const [filesOpen, setFilesOpen] = useState(true)
  const [chatOpen, setChatOpen] = useState(true)
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const [compact, setCompact] = useState(false)
  const [drawer, setDrawer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [leftView, setLeftView] = useState('project')
  const [reference, setReference] = useState(null)
  const [refEntry, setRefEntry] = useState(null)
  const [refBusy, setRefBusy] = useState(false)
  const [refFilter, setRefFilter] = useState('')
  const [refSource, setRefSource] = useState('')
  const [refBookName, setRefBookName] = useState('')
  const [refBrowse, setRefBrowse] = useState(null)
  const [refPick, setRefPick] = useState(null)
  const [panel, setPanel] = useState(null)
  const [toolsOpen, setToolsOpen] = useState(false)
  const panelRequest = useRef(0)
  const closePanel = useCallback(() => {
    panelRequest.current++
    setPanel(null)
    setToolsOpen(false)
  }, [])
  const [toolPins, setToolPins] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('ink.tools.pinned') || 'null')
      if (Array.isArray(raw)) return raw.filter(kind => TOOL_ITEMS.some(item => item.kind === kind))
    } catch (err) { /* ignore */ }
    return DEFAULT_TOOL_PINS
  })

  const toggleTool = useCallback(kind => {
    setToolPins(current => {
      const next = current.includes(kind) ? current.filter(item => item !== kind) : [...current, kind]
      try { localStorage.setItem('ink.tools.pinned', JSON.stringify(next)) } catch (err) { /* ignore */ }
      return next
    })
  }, [])
  const [ideaDraft, setIdeaDraft] = useState('')
  const [ideaBusy, setIdeaBusy] = useState(false)
  const [auditModel, setAuditModel] = useState(() => {
    try { return localStorage.getItem('ink.audit.model') || '' } catch (err) { return '' }
  })
  const [auxModels, setAuxModels] = useState([])
  // 「白板」是可选的扩展：只有装了 Whiteboard 插件、且板子数据可见时才出现这个按钮。
  const [boardsReady, setBoardsReady] = useState(false)
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const data = await api('/boards')
        if (alive) setBoardsReady(Boolean(data && data.available))
      } catch (err) { /* 没装白板：当作没有这个扩展 */ }
    })()
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const data = await api('/aux-models')
        if (alive) setAuxModels((data && data.providers) || [])
      } catch (err) { /* 拉不到就只显示「默认」 */ }
    })()
    return () => { alive = false }
  }, [])

  const pickAuditModel = useCallback(value => {
    setAuditModel(value)
    try { localStorage.setItem('ink.audit.model', value) } catch (err) { /* ignore */ }
  }, [])
  // 辅助模型分两级：provider + 具体模型。存的仍是 `provider|model`，后端一字不改。
  const [auxProvider, auxModelName] = useMemo(() => splitAux(auditModel), [auditModel])
  const auxModelChoices = useMemo(() => modelsFor(auxModels, auxProvider), [auxModels, auxProvider])
  const pickAuxProvider = useCallback(id => {
    pickAuditModel(nextAux(auxModels, { auxProvider, auxModelName }, id))
  }, [auxModels, auxProvider, auxModelName, pickAuditModel])
  const [books, setBooks] = useState([])
  const [book, setBook] = useState('')
  const [sessionId, setSessionId] = useState('')
  const [storedSession, setStoredSession] = useState('')
  const sessionEpoch = useRef(0)
  const chatDrafts = useRef(new Map())
  const chatTicker = useRef(null)
  const streamActivityRef = useRef({ lastDeltaAt: 0, done: false })
  const defaultRouteRef = useRef(null)
  const scrollPositionsRef = useRef(new Map())
  const editorRef = useRef(null)
  const [autoSave, setAutoSave] = useState(() => {
    try { return localStorage.getItem('ink.autosave') === '1' } catch { return false }
  })
  const toggleAutoSave = useCallback(() => {
    setAutoSave(current => {
      const next = !current
      try { localStorage.setItem('ink.autosave', next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }, [])
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findReplace, setFindReplace] = useState('')
  const [findIndex, setFindIndex] = useState(0)
  const [sessionProfile, setSessionProfile] = useState(() => {
    try { return localStorage.getItem(SESSION_PROFILE_KEY) || DEFAULT_SESSION_PROFILE } catch (err) { return DEFAULT_SESSION_PROFILE }
  })
  const [profiles, setProfiles] = useState([])
  const [streamText, setStreamText] = useState('')
  const [modelRoute, setModelRoute] = useState(null)
  const [modelChoices, setModelChoices] = useState([])
  const [modelBusy, setModelBusy] = useState(false)
  const [modelOpen, setModelOpen] = useState(false)
  const [modelQuery, setModelQuery] = useState('')
  const [modelPins, setModelPins] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('ink.model.pins') || '[]')
      return Array.isArray(raw) ? raw : []
    } catch (err) { return [] }
  })
  const [modelScope, setModelScope] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('ink.model.pins') || '[]')
      return Array.isArray(raw) && raw.length ? 'pinned' : 'all'
    } catch (err) { return 'all' }
  })

  const togglePin = useCallback((provider, model) => {
    const key = provider + '|' + model
    setModelPins(current => {
      const next = current.includes(key) ? current.filter(item => item !== key) : [...current, key]
      try { localStorage.setItem('ink.model.pins', JSON.stringify(next)) } catch (err) { /* ignore */ }
      return next
    })
  }, [])
  const [skillOpen, setSkillOpen] = useState(false)
  const [skillQuery, setSkillQuery] = useState('')
  const [newChapterOpen, setNewChapterOpen] = useState(false)
  const [chapterTitle, setChapterTitle] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [newBookOpen, setNewBookOpen] = useState(false)
  const [newBookName, setNewBookName] = useState('')
  const [sessionError, setSessionError] = useState(null)
  const [sessionRetryTick, setSessionRetryTick] = useState(0)
  const [waited, setWaited] = useState(0)
  const chatRef = useRef(null)
  const rootRef2 = useRef('')
  const [treeW, setTreeW] = useState(() => {
    try { return Number(localStorage.getItem('ink.tree-w')) || 210 } catch (err) { return 210 }
  })
  const [chatW, setChatW] = useState(() => {
    try { return Number(localStorage.getItem('ink.chat-w')) || 380 } catch (err) { return 380 }
  })
  const hostRef = useRef(null)
  const dragRef = useRef(null)
  const treeRequest = useRef(0)
  const workspace = WORKSPACE_FOR[workbench]
  const { page, dirty, open, reset, edit, commit, saving, justSaved, useDisk } =
    useManuscript(workspace, book, setError, closePanel)
  const { path: selected, content, readonly, conflict } = page
  const project = leftView === 'project'
  const activeTools = useMemo(() => TOOL_ITEMS.filter(item => item.kind !== 'boards' || boardsReady), [boardsReady])
  const changeBook = useCallback(next => {
    if (next === book || !reset()) return
    restoredRef.current = ''
    setNewChapterOpen(false)
    setChapterTitle('')
    setIdeaDraft('')
    setQuery('')
    setError(null)
    setNotice('')
    setBook(next)
  }, [book, reset])

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      setCompact(entry.contentRect.width < 900)
    })
    observer.observe(hostRef.current)
    return () => observer.disconnect()
  }, [])

  // The upstream stylesheet is injected once; the pane then renders exactly the
  // markup it styles.
  useEffect(() => {
    const existing = document.getElementById(STYLE_ID)
    if (existing) {
      if (existing.textContent !== CSS) existing.textContent = CSS
      return
    }
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.appendChild(style)
  }, [])

  const reload = useCallback(async () => {
    if (!PORTED.has(workbench)) return
    const id = ++treeRequest.current
    setBusy(true)
    try {
      const tree = await api('/tree?ws=' + workspace)
      if (id !== treeRequest.current) return
      const entries = tree.entries || []
      rootRef2.current = tree.root || ''
      const found = entries.filter(entry => entry.dir).map(entry => entry.name)
      // 外部移走整本书后，仍可从未保存列表切回该书并另存草稿。
      for (const key of manuscriptDrafts.keys()) {
        if (!key.startsWith(workspace + '/')) continue
        const owner = key.split('/')[1]
        if (!found.includes(owner)) found.push(owner)
      }
      setFiles(flatten(entries))
      setBooks(found)
      setBook(current => current || found[0] || '')
      setError(null)
    } catch (err) {
      if (id === treeRequest.current) setError(errorMessage(err))
    } finally {
      if (id === treeRequest.current) setBusy(false)
    }
  }, [workbench, workspace])

  useEffect(() => { void reload() }, [reload])
  useEffect(() => {
    if (book && !books.includes(book) && !busy && !saving) changeBook(books[0] || '')
  }, [book, books, busy, saving, changeBook])

  const deleteBook = useCallback(async () => {
    if (!book || busy || saving) return
    const prefix = draftKey(workspace, book + '/')
    if ([...manuscriptDrafts.keys()].some(key => key.startsWith(prefix))) {
      setError('这本书还有未保存的草稿。请先处理标有圆点的文件，再删除书目。')
      return
    }
    if (!window.confirm('删除整本书「' + book + '」？\n所有文件和历史版本都会删除，无法撤销。')) return
    setBusy(true)
    setDeleting(true)
    try {
      await api('/delete', { method: 'POST', body: { ws: workspace, book } })
      const map = loadBookSessions()
      for (const key of Object.keys(map)) {
        if (key === book || key.endsWith('|' + book)) delete map[key]
      }
      saveBookSessions(map)
      changeBook('')
      await reload()
    } catch (err) {
      setError('删除失败：' + errorMessage(err))
    } finally {
      setDeleting(false)
      setBusy(false)
    }
  }, [book, workspace, reload, busy, saving, changeBook])

  const deleteFile = useCallback(async path => {
    if (!path || busy || saving || readonly || dirty) return
    if (!window.confirm('删除「' + basename(path) + '」及其所有历史版本？此操作无法撤销。')) return
    setBusy(true)
    setDeleting(true)
    try {
      await api('/delete', { method: 'POST', body: { ws: workspace, path, expected_revision: page.revision } })
      reset()
      await reload()
    } catch (err) {
      setError('删除失败：' + errorMessage(err))
    } finally {
      setDeleting(false)
      setBusy(false)
    }
  }, [workspace, page.revision, busy, saving, readonly, dirty, reload, reset])

  const createBook = useCallback(async () => {
    const name = newBookName.trim()
    if (!name || busy || saving) return
    setBusy(true)
    try {
      const created = await api('/book', { method: 'POST', body: { ws: workspace, book: name } })
      setNewBookOpen(false)
      setNewBookName('')
      setLeftView('project')
      setDrawer('')
      try { localStorage.setItem('ink.last.' + workspace + '.' + name, created.path) } catch { /* optional */ }
      await reload()
      setBooks(current => (current.includes(name) ? current : [...current, name]))
      changeBook(name)
    } catch (err) {
      setError('新建书失败：' + errorMessage(err))
    } finally {
      setBusy(false)
    }
  }, [newBookName, workspace, reload, changeBook, busy, saving])

  const createChapter = useCallback(async () => {
    if (!book || busy || saving) return
    setBusy(true)
    try {
      const result = await api('/chapter', { method: 'POST', body: { ws: workspace, book, title: chapterTitle.trim() } })
      setChapterTitle('')
      setNewChapterOpen(false)
      setQuery('')
      setDrawer('')
      setEditorMode('source')
      await open(result.path)
      await reload()
    } catch (err) {
      setError('新建章节失败：' + errorMessage(err))
    } finally {
      setBusy(false)
    }
  }, [workspace, book, chapterTitle, busy, saving, open, reload])

  const restoredRef = useRef('')
  useEffect(() => {
    if (selected !== null || !book || busy || !books.includes(book)) return
    const key = 'ink.last.' + workspace + '.' + book
    if (restoredRef.current === key) return
    restoredRef.current = key
    let last = ''
    try { last = localStorage.getItem(key) || '' } catch { /* optional */ }
    if (last && (files.some(file => file.path === last) || manuscriptDrafts.has(draftKey(workspace, last)))) void open(last)
  }, [files, selected, workspace, book, books, open, busy])

  const saveCopy = useCallback(async () => {
    const path = await commit('copy')
    if (path) {
      setNotice('草稿副本已保存到 ' + path)
      void reload()
    }
  }, [commit, reload])

  const onKeyDown = useCallback(event => {
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (mod && key === 's') {
      event.preventDefault()
      if (!busy && !saving && dirty && !conflict) void commit('save')
    } else if (mod && (key === 'f' || key === 'h')) {
      if (project && selected !== null) {
        event.preventDefault()
        setEditorMode('source')
        setFindOpen(true)
      }
    } else if (event.key === 'Escape' && findOpen) {
      setFindOpen(false)
    }
  }, [commit, busy, saving, dirty, conflict, project, selected, findOpen])

  const startDrag = useCallback(which => event => {
    event.preventDefault()
    const host = hostRef.current
    if (!host) return
    const rect = host.getBoundingClientRect()
    dragRef.current = { which, x: event.clientX, treeW, chatW, left: rect.left, right: rect.right }
    const move = moveEvent => {
      const drag = dragRef.current
      if (!drag) return
      if (drag.which === 'tree') {
        const next = Math.round(Math.max(150, Math.min(420, drag.treeW + (moveEvent.clientX - drag.x))))
        setTreeW(next)
        try { localStorage.setItem('ink.tree-w', String(next)) } catch (err) { /* ignore */ }
      } else {
        const next = Math.round(Math.max(280, Math.min(620, drag.chatW - (moveEvent.clientX - drag.x))))
        setChatW(next)
        try { localStorage.setItem('ink.chat-w', String(next)) } catch (err) { /* ignore */ }
      }
    }
    const up = () => {
      dragRef.current = null
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }, [treeW, chatW])

  const loadReference = useCallback(async () => {
    setRefBusy(true)
    try {
      const data = await api('/reference/list')
      // AGENTS.md 是插件写给 agent 的说明书，素材库里不该露出来
      if (data && Array.isArray(data.books)) {
        data.books = data.books.map(book => ({ ...book, entries: (book.entries || []).filter(entry => entry.title !== 'AGENTS') }))
      }
      setReference(data)
    } catch (err) {
      setError('参考库读取失败：' + errorMessage(err))
    } finally {
      setRefBusy(false)
    }
  }, [])

  useEffect(() => {
    if (leftView === 'reference') void loadReference()
  }, [leftView, loadReference])

  const refRequest = useRef(0)
  const openReference = useCallback(async (bookName, path) => {
    const id = ++refRequest.current
    try {
      const entry = await api('/reference/file?book=' + encodeURIComponent(bookName) + '&path=' + encodeURIComponent(path))
      if (id !== refRequest.current) return
      setRefEntry({ book: bookName, path, content: entry.content || '' })
      if (compact) setDrawer('')
    } catch (err) {
      if (id === refRequest.current) setError('参考条目读取失败：' + errorMessage(err))
    }
  }, [compact])

  const attachReference = useCallback(() => {
    if (!refEntry) return
    // 只插一条引用，不把全文灌进输入框；需要原文时让 agent 自己去素材库取。
    const ref = refEntry.book + '/' + refEntry.path
    const block = '\n\n【参考素材】' + ref +
      '\n（要原文时用 ink_workspace 工具 read，workspace="reference"，path="' + ref + '"，不要凭空引用）\n'
    if (book) {
      const key = sessionProfile + '|' + book
      chatDrafts.current.set(key, (chatDrafts.current.get(key) || '') + block)
      setLeftView('project')
    } else {
      setDraft(current => current + block)
    }
    setChatOpen(true)
    setDrawer(compact ? 'chat' : '')
    setRefEntry(null)
  }, [refEntry, sessionProfile, book, compact])

  const importReference = useCallback(async () => {
    if (!refEntry || !book) return
    const targetBook = book
    setRefBusy(true)
    setNotice('')
    try {
      const imported = await api('/reference/import', {
        method: 'POST',
        body: { book: refEntry.book, path: refEntry.path, workspace, target_book: targetBook }
      })
      setNotice((imported.changed ? '已导入 ' : '项目中已有相同素材 ') + imported.path)
      setError(null)
      void reload()
    } catch (err) {
      const feedback = importFeedback(err)
      setNotice(feedback.notice)
      setError(feedback.error)
    } finally {
      setRefBusy(false)
    }
  }, [refEntry, book, workspace, reload])

  // Each book owns one Hermes session: resume it, then show its history.
  // 素材库是全局的，用自己那条会话（标题「写作台·素材库」），不依附任何一本书。
  const sessionOwner = leftView === 'reference' ? REFERENCE_SESSION_KEY : book
  const sessionKey = sessionProfile + '|' + sessionOwner
  const modelKey = 'ink.model.' + (sessionProfile ? sessionProfile + '|' : '') + sessionOwner
  useEffect(() => {
    setDraft(chatDrafts.current.get(sessionKey) || '')
  }, [sessionKey])
  const editChat = useCallback(text => {
    chatDrafts.current.set(sessionKey, text)
    setDraft(text)
  }, [sessionKey])

  useEffect(() => {
    const id = ++sessionEpoch.current
    const RETRY_DELAYS = [2000, 3000, 5000, 8000, 10000, 12000]
    let retryTimer = null
    let retryAttempt = 0
    setSessionError(null)
    setSessionId('')
    setStoredSession('')
    setMessages([])
    setSending(false)
    setWaited(0)
    setStreamText('')
    setModelBusy(false)
    if (!sessionOwner) return
    const connectSession = async () => {
      try {
        const root = rootRef2.current
        const isReference = sessionOwner === REFERENCE_SESSION_KEY
        const cwd = root && !isReference ? root + '/' + sessionOwner : (root || undefined)
        const record = await ensureBookSession(sessionOwner, cwd, sessionProfile)
        if (id !== sessionEpoch.current) return
        setSessionError(null)
        try {
          const history = await readBookHistory(record.runtime)
          if (id !== sessionEpoch.current) return
          setMessages(history)
        } catch (err) {
          if (id !== sessionEpoch.current) return
          setSessionError('历史记录暂不可用：' + errorMessage(err))
        }
        setSessionId(record.runtime)
        setStoredSession(record.stored || record.runtime)
        if (!record.fresh && record.resumedRoute?.model) {
          if (id === sessionEpoch.current) setModelRoute(record.resumedRoute)
          try { localStorage.setItem(modelKey, JSON.stringify(record.resumedRoute)) } catch { /* optional */ }
        } else {
          let saved = null
          try { saved = JSON.parse(localStorage.getItem(modelKey) || 'null') } catch { /* optional */ }
          const fallback = defaultRouteRef.current
          if (saved?.model && (!fallback || saved.model !== fallback.model || (saved.provider || '') !== (fallback.provider || ''))) {
            try {
              const command = '/model ' + saved.model + (saved.provider ? ' --provider ' + saved.provider : '')
              await host.request('slash.exec', { session_id: record.runtime, command })
              if (id === sessionEpoch.current) setModelRoute({ provider: saved.provider || '', model: saved.model })
            } catch {
              if (id === sessionEpoch.current) setModelRoute(fallback)
            }
          }
        }
      } catch (err) {
        if (id !== sessionEpoch.current) return
        const msg = errorMessage(err)
        if (/gateway is not connected|not connected|timed out connecting|econnrefused|gateway starting/i.test(msg) && retryAttempt < RETRY_DELAYS.length) {
          const delay = RETRY_DELAYS[retryAttempt++]
          setSessionError('网关重连中，稍后自动重试…（' + msg + '）')
          retryTimer = setTimeout(() => {
            if (id === sessionEpoch.current) void connectSession()
          }, delay)
          return
        }
        setSessionError('会话建立失败：' + msg)
      }
    }
    void connectSession()
    return () => {
      sessionEpoch.current++
      if (retryTimer) clearTimeout(retryTimer)
      clearInterval(chatTicker.current)
    }
  }, [sessionOwner, sessionProfile, modelKey, sessionRetryTick])

  // 智能体（profile）列表：写作台会话建在谁名下，由右栏「智能体」下拉决定。
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const data = await hostApi('/api/profiles')
        if (alive) setProfiles((data && data.profiles) || [])
      } catch (err) { /* 拉不到就只用默认那个 */ }
    })()
    return () => { alive = false }
  }, [])

  const pickSessionProfile = useCallback(name => {
    const next = (name || '').trim()
    setSessionProfile(next)
    try { localStorage.setItem(SESSION_PROFILE_KEY, next) } catch (err) { /* ignore */ }
  }, [])

  const profileOptions = useMemo(() => {
    const rows = [{ name: '', label: '跟随当前智能体' }].concat((profiles || []).map(item => {
      const meta = (item.ui_meta && item.ui_meta['hermes-bots']) || {}
      return { name: item.name, label: item.display_name || meta.title || item.name }
    }))
    if (sessionProfile && !rows.some(row => row.name === sessionProfile)) {
      rows.push({ name: sessionProfile, label: sessionProfile })
    }
    return rows
  }, [profiles, sessionProfile])

  // 每个会话有自己的模型选择，模型列表只加载一次。
  const [defaultRoute, setDefaultRoute] = useState(null)
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const options = await hostApi('/api/model/options?explicit_only=1')
        if (!alive) return
        const flat = []
        for (const provider of options.providers || []) {
          for (const entry of provider.models || []) {
            const model = typeof entry === 'string' ? entry : entry?.id || entry?.name
            if (typeof model !== 'string' || !model) continue
            flat.push({ provider: provider.slug || '', providerName: provider.name || provider.slug || '', model })
          }
        }
        setModelChoices(flat)
      } catch (err) { /* 模型列表拿不到就不显示下拉 */ }
      try {
        const info = await hostApi('/api/model/info')
        if (!alive) return
        const route = info && (info.route || info.model || {})
        const provider = info.provider || (route && route.provider) || ''
        const model = typeof route === 'string' ? route : (route.model || info.model_name || '')
        if (model) {
          const next = { provider, model }
          defaultRouteRef.current = next
          setDefaultRoute(next)
        }
      } catch { /* 模型不可用时仍可写作 */ }
    })()
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let saved
    try { saved = JSON.parse(localStorage.getItem(modelKey) || 'null') } catch { /* optional */ }
    setModelRoute(saved?.model ? saved : defaultRoute)
  }, [modelKey, defaultRoute])

  const switchModel = useCallback(async (provider, model) => {
    if (!model || !sessionId) return
    const id = sessionEpoch.current
    setModelBusy(true)
    try {
      const command = '/model ' + model + (provider ? ' --provider ' + provider : '')
      await host.request('slash.exec', { session_id: sessionId, command })
      try { localStorage.setItem(modelKey, JSON.stringify({ provider, model })) } catch { /* optional */ }
      if (id !== sessionEpoch.current) return
      setModelRoute({ provider, model })
      setError(null)
    } catch (err) {
      if (id === sessionEpoch.current) setError('切换模型失败：' + errorMessage(err))
    } finally {
      if (id === sessionEpoch.current) setModelBusy(false)
    }
  }, [sessionId, modelKey])

  useEffect(() => {
    if (!modelOpen) return
    const onDown = event => {
      const combo = document.querySelector('.ink-model-combo')
      if (combo && !combo.contains(event.target)) setModelOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [modelOpen])

  useEffect(() => {
    if (!skillOpen) return
    const onDown = event => {
      const combo = document.querySelector('.ink-skill-combo')
      if (combo && !combo.contains(event.target)) setSkillOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [skillOpen])

  const pickSkill = useCallback(name => {
    if (!name) return
    editChat('请先使用 skill_view 加载 ink:' + name + '，再按技能流程处理以下需求。\n' + draft)
  }, [draft, editChat])

  // Live text: the gateway streams deltas for this session; show them while the
  // durable history catches up (the poll below still lands the final answer).
  useEffect(() => {
    if (!sessionId) return
    if (typeof host.onEvent !== 'function') return
    const doneEvents = new Set([
      'turn.end', 'turn.complete', 'session.idle', 'prompt.complete', 'message.end', 'message.complete'
    ])
    const dispose = host.onEvent('*', event => {
      if (!event || typeof event !== 'object') return
      const sid = event.session_id || event.sessionId || (event.payload && event.payload.session_id)
      if (sid !== sessionId && sid !== storedSession) return
      if (event.type === 'message.start') {
        streamActivityRef.current.lastDeltaAt = Date.now()
        setStreamText('')
      } else if (event.type === 'message.delta') {
        streamActivityRef.current.lastDeltaAt = Date.now()
        const text = (event.payload && event.payload.text) || ''
        if (text) setStreamText(current => current + text)
      } else if (doneEvents.has(event.type)) {
        streamActivityRef.current.done = true
      }
    })
    return () => { try { dispose() } catch (err) { /* already gone */ } }
  }, [sessionId, storedSession])

  // 右侧对话直接使用宿主会话。切书后丢弃旧会话迟到的回复和计时事件。
  const send = useCallback(async override => {
    const prompt = (typeof override === 'string' ? override : draft).trim()
    if (!prompt || sending) return
    if (!sessionId) {
      // 静默丢弃过一次：素材库里点「拆解原文」看起来毫无反应，其实是这里没会话。
      setMessages(current => [...current, {
        role: 'system',
        text: '这条没有发出去：会话还没建立好。看右栏上方有没有红色提示，稍等一下再发一次。'
      }])
      return
    }
    const epoch = sessionEpoch.current
    const active = () => epoch === sessionEpoch.current
    const typed = typeof override !== 'string'
    if (typed) editChat('')
    setStreamText('')
    setMessages(current => [...current, { role: 'user', text: prompt }])
    setSending(true)
    setWaited(0)
    const startedAt = Date.now()
    streamActivityRef.current = { lastDeltaAt: startedAt, done: false }
    const ticker = setInterval(() => { if (active()) setWaited(Math.round((Date.now() - startedAt) / 1000)) }, 1000)
    chatTicker.current = ticker
    let submitted = false
    try {
      let before = messages.filter(row => row.role === 'assistant').length
      let prevHistoryLen = messages.length
      try {
        const baseline = await readBookHistory(sessionId)
        if (!active()) return
        before = baseline.filter(row => row.role === 'assistant').length
        prevHistoryLen = baseline.length
      } catch { /* fallback to in-memory count */ }
      await host.request('prompt.submit', {
        session_id: sessionId,
        submission_id: 'ink-' + Date.now(),
        text: prompt
      })
      submitted = true
      let lastActivity = Date.now()
      let seenDeltaAt = streamActivityRef.current.lastDeltaAt
      while (active() && Date.now() - lastActivity < 180000) {
        for (let step = 0; step < 8 && active() && !streamActivityRef.current.done; step++) {
          await new Promise(resolve => setTimeout(resolve, 250))
        }
        if (!active()) return
        if (streamActivityRef.current.lastDeltaAt > seenDeltaAt) {
          seenDeltaAt = streamActivityRef.current.lastDeltaAt
          lastActivity = Math.max(lastActivity, seenDeltaAt)
        }
        const history = await readBookHistory(sessionId)
        if (!active()) return
        if (history.length > prevHistoryLen) {
          prevHistoryLen = history.length
          lastActivity = Date.now()
        }
        const answers = history.filter(row => row.role === 'assistant')
        const idleAfterDelta = Date.now() - streamActivityRef.current.lastDeltaAt >= 3000
        if (answers.length > before && history.at(-1)?.role === 'assistant'
          && (streamActivityRef.current.done || idleAfterDelta)) {
          setMessages(history)
          if (sessionOwner === REFERENCE_SESSION_KEY) void loadReference()
          else void reload()
          return
        }
      }
      if (active()) setMessages(current => [...current, {
        role: 'system', text: '3 分钟内没有收到新进展。任务可能仍在执行，请稍后切回本书查看历史。'
      }])
    } catch (err) {
      if (!active()) return
      if (!submitted && typed && !chatDrafts.current.get(sessionKey)) editChat(prompt)
      const prefix = submitted ? '已提交，读取回复失败：' : '发送失败：'
      setMessages(current => [...current, { role: 'system', text: prefix + errorMessage(err) }])
    } finally {
      clearInterval(ticker)
      if (active()) {
        setSending(false)
        setWaited(0)
        setStreamText('')
      }
    }
  }, [draft, sending, sessionId, messages, sessionOwner, sessionKey, editChat, reload, loadReference])

  const openBrowse = useCallback(async target => {
    setRefPick(null)
    setRefBrowse(current => ({ ...(current || {}), loading: true, error: null }))
    try {
      const data = await api('/browse?path=' + encodeURIComponent(target || ''))
      setRefBrowse({ ...data, loading: false, error: null })
    } catch (err) {
      setRefBrowse(current => ({ ...(current || {}), loading: false, error: errorMessage(err) }))
    }
  }, [])

  const pickRefFile = useCallback(file => {
    if (!file) return
    setRefSource(file.path)
    setRefBookName(current => (current.trim() ? current : file.name.replace(/\.[^.]+$/, '')))
    setRefPick(null)
    setRefBrowse(null)
  }, [])

  const chapter = selected?.startsWith(book + '/正文/') ? chapterNoOf(basename(selected)) : 0
  const currentFile = selected?.slice(book.length + 1)
  const analysisNotice = entry => {
    if (!entry || !chapter) return null
    const stale = dirty || (entry.revision && page.revision && entry.revision !== page.revision)
    const parts = []
    if (stale) parts.push('正文已修改，以下为旧稿的分析。保存后可重新分析。')
    else if (!entry.revision) parts.push('这是旧版记录，无法核对正文版本。')
    if (entry.chunks > 1) parts.push('已分 ' + entry.chunks + ' 段完成全章分析。')
    if (entry.truncated) parts.push('正文超过 100,000 字，仅分析了前 100,000 字。')
    if (!parts.length) return null
    return jsx('div', { role: 'status', className: 'ink-analysis-notice', children: parts.join(' ') })
  }
  const bookQuery = '?ws=' + workspace + '&book=' + encodeURIComponent(book)
  const fileQuery = bookQuery + '&path=' + encodeURIComponent(selected || '')

  const openPanel = useCallback(async kind => {
    if (panel?.kind === kind) { closePanel(); return }
    const request = ++panelRequest.current
    if (kind === 'tools') { setPanel({ kind }); return }
    if (!book) { setError('请先选择一本书。'); return }
    if (kind === 'usage' && !storedSession) {
      setPanel({ kind, error: '这本书还没有会话，先发一句话再来看用量' })
      return
    }
    const urls = {
      hist: '/versions' + fileQuery,
      review: '/review' + bookQuery,
      pacing: '/review' + bookQuery,
      usage: '/usage?session=' + encodeURIComponent(storedSession),
      volume: '/volume' + bookQuery,
      ideas: '/ideas' + bookQuery + '&chapter=' + chapter,
      style: '/style' + bookQuery,
      boards: '/boards' + bookQuery,
      ctx: '/context' + fileQuery
    }
    setPanel({ kind, loading: true })
    try {
      const data = await api(urls[kind])
      if (request === panelRequest.current) setPanel({ kind, data })
    } catch (err) {
      if (request === panelRequest.current) setPanel({ kind, error: errorMessage(err) })
    }
  }, [panel, book, bookQuery, fileQuery, chapter, storedSession, closePanel])

  const runTool = useCallback(async kind => {
    const audit = kind === 'review' || kind === 'pacing'
    if (audit && (!chapter || !selected?.startsWith(book + '/正文/') || /\.草稿-\d+\.md$/.test(selected))) {
      setError('先打开一章正文，例如「正文/第001章.md」。')
      return
    }
    if (audit && (dirty || saving || conflict)) {
      setError('请先保存本章并处理磁盘变更，再分析正文。')
      return
    }
    const request = ++panelRequest.current
    setPanel({ kind, loading: true })
    try {
      const body = { ws: workspace, book, model: auditModel,
        ...(audit ? { chapter, path: selected, expected_revision: page.revision } : {}) }
      const result = await api('/' + kind, { method: 'POST', body })
      if (request !== panelRequest.current) return
      // POST /review 返回单条，POST /pacing 返回 entry；面板统一使用 GET 的嵌套结构。
      const data = kind === 'volume' ? await api('/volume' + bookQuery)
        : kind === 'review' ? { review: { chapters: [result] } }
        : kind === 'pacing' ? { pacing: { chapters: [result.entry] }, problems: result.problems }
        : result
      if (request !== panelRequest.current) return
      setPanel({ kind, data })
      void reload()
    } catch (err) {
      if (request === panelRequest.current) setPanel({ kind, error: errorMessage(err) })
    }
  }, [chapter, selected, workspace, book, bookQuery, auditModel, page.revision, dirty, saving, conflict, reload])

  const updateIdea = useCallback(async (action, id) => {
    const text = ideaDraft.trim()
    if (ideaBusy || (action === 'add' && !text)) return
    setIdeaBusy(true)
    const request = ++panelRequest.current
    try {
      const fields = action === 'add' ? { text, placed_chapter: chapter } : { id, chapter }
      await api('/idea', { method: 'POST', body: { ws: workspace, book, action, ...fields } })
      if (request !== panelRequest.current) return
      if (action === 'add') setIdeaDraft(current => current.trim() === text ? '' : current)
      const data = await api('/ideas' + bookQuery + '&chapter=' + chapter)
      if (request === panelRequest.current) setPanel({ kind: 'ideas', data })
      void reload()
    } catch (err) {
      if (request === panelRequest.current) setPanel({ kind: 'ideas', error: errorMessage(err) })
    } finally {
      setIdeaBusy(false)
    }
  }, [ideaDraft, ideaBusy, workspace, book, bookQuery, chapter, reload])
  const addIdea = () => updateIdea('add')
  const markIdea = (id, action) => updateIdea(action, id)

  const openDiff = useCallback(async name => {
    const request = ++panelRequest.current
    setPanel(current => ({ ...current, diffLoading: name }))
    try {
      const data = await api('/version-diff' + fileQuery + '&name=' + encodeURIComponent(name))
      if (request !== panelRequest.current) return
      setPanel(current => ({ ...current, diffLoading: null, diff: { name, ...data } }))
    } catch (err) {
      if (request === panelRequest.current) setPanel({ kind: 'hist', error: errorMessage(err) })
    }
  }, [fileQuery])

  const restoreVersion = useCallback(async name => {
    const request = ++panelRequest.current
    if (!await commit('restore', name) || request !== panelRequest.current) return
    try {
      const data = await api('/versions' + fileQuery)
      if (request === panelRequest.current) setPanel({ kind: 'hist', data })
    } catch (err) {
      if (request === panelRequest.current) setPanel({ kind: 'hist', error: errorMessage(err) })
    }
  }, [fileQuery, commit])

  const startAnalysis = useCallback(() => {
    setChatOpen(true)
    setDrawer(compact ? 'chat' : '')
    const source = refSource.trim()
    if (!source) {
      setMessages(current => [...current, {
        role: 'system',
        text: '先给一个原文：点「选择…」挑一个 txt / md，或者把路径直接填进「原文路径」。'
      }])
      return
    }
    const fallback = source.split(/[\\/]/).pop().replace(/\.[^.]+$/, '')
    const target = refBookName.trim() || fallback || '未命名素材'
    const prompt = [
      '[拆解参考小说]',
      '原文路径：' + source,
      '目标：把这本书拆成五份素材，全部写到 workspace="reference" 下，目录名用「' + target + '」：',
      '1. 章节摘要/第NNN章.md —— 每章 200-300 字剧情摘要 + 出场角色 + 新出现的设定 + 本章伏笔',
      '2. 全书概要.md —— 一句话主线 + 整体剧情 + 主要矛盾与节奏 + 结局状态',
      '3. 角色档案.md —— 每个角色：姓名/身份/性格/目标/关系/关键事件',
      '4. 世界观.md —— 时代背景/地理/势力/规则体系/专有名词',
      '5. 金手指.md —— 主角的核心优势/来源/限制/成长路径/代价（没有就写明没有）',
      '要求：只做客观拆解，不编造；每完成一份就用 ink_workspace 写盘，写完告诉我完成了哪些文件。'
    ].join('\n')
    void send(prompt)
  }, [refSource, refBookName, send, compact])


  useEffect(() => {
    if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight
  }, [messages, streamText])

  const scoped = useMemo(() => {
    const prefix = book ? book + '/' : ''
    return files.filter(file => file.path.startsWith(prefix) && basename(file.path) !== 'AGENTS.md')
      .map(file => ({ ...file, display: file.path.slice(prefix.length) }))
  }, [files, book])
  const groups = useMemo(() => {
    const term = query.trim().toLowerCase()
    return groupFiles(term ? scoped.filter(file => file.display.toLowerCase().includes(term)) : scoped)
  }, [scoped, query])
  const nav = useMemo(() => chapterNav(scoped, selected), [scoped, selected])
  const wordCount = useMemo(() => countHan(content), [content])
  const markdown = selected ? /\.(md|markdown)$/i.test(selected) : false
  const editorMatches = useMemo(() => (findOpen && project && selected !== null ? findMatches(content, findQuery) : []), [findOpen, project, selected, content, findQuery])
  const activeMatchIndex = editorMatches.length ? Math.min(findIndex, editorMatches.length - 1) : 0

  const selectMatch = useCallback((index, list = editorMatches) => {
    if (!list.length) return
    const target = ((index % list.length) + list.length) % list.length
    setFindIndex(target)
    const el = editorRef.current
    if (el && typeof el.setSelectionRange === 'function') {
      const hit = list[target]
      el.focus()
      el.setSelectionRange(hit.start, hit.end)
    }
  }, [editorMatches])

  const handleFindQueryChange = useCallback(value => {
    setFindQuery(value)
    setFindIndex(0)
  }, [])
  const handleFindPrev = useCallback(() => selectMatch(activeMatchIndex - 1), [selectMatch, activeMatchIndex])
  const handleFindNext = useCallback(() => selectMatch(activeMatchIndex + 1), [selectMatch, activeMatchIndex])
  const handleReplaceOne = useCallback(() => {
    if (readonly || !editorMatches.length) return
    const hit = editorMatches[activeMatchIndex]
    const next = replaceMatch(content, hit, findReplace)
    edit(next.content)
  }, [readonly, editorMatches, activeMatchIndex, content, findReplace, edit])
  const handleReplaceAll = useCallback(() => {
    if (readonly || !findQuery) return
    const next = replaceAllMatches(content, findQuery, findReplace)
    if (next.count > 0) {
      edit(next.content)
      setNotice('已替换 ' + next.count + ' 处')
    }
  }, [readonly, findQuery, content, findReplace, edit])
  const closeFindBar = useCallback(() => setFindOpen(false), [])

  useEffect(() => {
    if (!autoSave || !dirty || conflict || saving || readonly || !selected) return
    clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = setTimeout(() => {
      void commit('save')
    }, 2500)
    return () => clearTimeout(autoSaveTimer.current)
  }, [autoSave, dirty, conflict, saving, readonly, selected, content, commit])

  const showFiles = compact ? drawer === 'files' : filesOpen
  const showChat = compact ? drawer === 'chat' : chatOpen
  const showPreview = editorMode === 'preview' && markdown
  useEffect(() => {
    if (!showPreview && editorRef.current && selected) {
      const savedTop = scrollPositionsRef.current.get(selected)
      if (typeof savedTop === 'number') editorRef.current.scrollTop = savedTop
    }
  }, [showPreview, selected])
  const preview = useMemo(() => {
    if (!project) return refEntry ? renderMarkdown(refEntry.content) : ''
    return showPreview ? renderMarkdown(content) : ''
  }, [project, refEntry, showPreview, content])
  const drafts = [...manuscriptDrafts.keys()].filter(key => key.startsWith(draftKey(workspace, '')))
  const openProjectFile = useCallback(path => {
    setDrawer('')
    void open(path)
  }, [open])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4500)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!toolsOpen && !drawer) return
    const dismiss = event => {
      if (event.key === 'Escape') {
        if (toolsOpen) setToolsOpen(false)
        else setDrawer('')
      }
    }
    const outside = event => { if (!event.target.closest?.('.ink-more')) setToolsOpen(false) }
    document.addEventListener('keydown', dismiss)
    document.addEventListener('mousedown', outside)
    return () => {
      document.removeEventListener('keydown', dismiss)
      document.removeEventListener('mousedown', outside)
    }
  }, [toolsOpen, drawer])

  const body = (() => {
    if (leftView === 'reference' && refEntry) {
      return jsxs('div', {
        className: 'ink-ref-view',
        children: [
          jsxs('header', {
            className: 'ink-ref-bar',
            children: [
              jsx('strong', { children: refEntry.book }),
              jsx('span', { children: refEntry.path }),
              jsx('div', { style: { flex: 1 } }),
              jsx('button', { type: 'button', onClick: attachReference, children: '附加到对话' }),
              jsx('button', { type: 'button', disabled: refBusy || !book, title: book ? '导入《' + book + '》' : '请先选择一本书', onClick: () => void importReference(), children: '导入项目' }),
              jsx('button', { type: 'button', onClick: () => setRefEntry(null), children: '关闭' })
            ]
          }),
          jsx('div', {
            className: 'ink-markdown',
            dangerouslySetInnerHTML: { __html: preview }
          })
        ]
      })
    }
    if (leftView === 'reference') {
      return jsx('div', {
        className: 'ink-empty',
        children: jsx('p', { children: '左边选一条拆解素材查看；可以直接附加到对话，或导入项目变成可检索文件。' })
      })
    }
    if (!PORTED.has(workbench)) {
      const label = WORKBENCHES.find(item => item.id === workbench)?.label || workbench
      return jsxs('div', {
        className: 'ink-empty',
        children: [
          jsx('p', { children: `${label}工作台还没移植。` }),
          jsx('p', { children: '小说工作台已可用；短剧（无限画布/制作详情）、互动游戏、视频解说按原项目逐个补。' })
        ]
      })
    }
    if (selected === null) {
      return jsxs('div', {
        className: 'ink-empty ink-welcome',
        children: [
          inkIcon('book', 30),
          jsx('h2', { children: book ? '《' + book + '》' : '开始一本新书' }),
          jsx('p', { children: book ? '打开目录选择文件或新建章节，也可以让 Hermes 起草下一章。' : '输入书名后，Ink 会为你建好目录和一份总纲。' }),
          jsx('button', {
            type: 'button',
            onClick: () => {
              setFilesOpen(true)
              if (compact) setDrawer('files')
              if (!book) setNewBookOpen(true)
            },
            children: book ? '打开目录' : '新建书目'
          })
        ]
      })
    }
    if (showPreview) {
      return jsx('div', {
        className: 'ink-markdown',
        dangerouslySetInnerHTML: { __html: preview }
      }, selected)
    }
    return jsx('textarea', {
      ref: editorRef,
      value: content,
      'aria-label': '编辑 ' + basename(selected),
      readOnly: readonly || deleting,
      'data-format': 'prose',
      onScroll: event => {
        if (selected) scrollPositionsRef.current.set(selected, event.target.scrollTop)
      },
      onChange: event => edit(event.target.value),
      spellCheck: false
    }, selected)
  })()

  const errorBox = error ? jsxs('div', {
    className: 'ink-error', role: 'alert',
    children: [
      jsx('span', { children: error }),
      project && dirty && !conflict ? jsx('button', { type: 'button', disabled: saving, onClick: () => void saveCopy(), children: '另存草稿' }) : null,
      jsx('button', { type: 'button', onClick: () => setError(null), children: '关闭' })
    ]
  }) : null

  return jsxs('div', {
    className: 'ink-host',
    ref: hostRef,
    style: { '--os-tree-w': treeW + 'px', '--os-chat-w': chatW + 'px' },
    'data-compact': compact ? 'true' : undefined,
    'data-files': showFiles ? 'open' : 'closed',
    'data-chat': showChat ? 'open' : 'closed',
    'data-workbench': workbench,
    children: [
      jsxs('div', {
        className: 'ink-brandbar',
        children: [
          jsx('span', { className: 'ink-logo', children: inkIcon('pen', 16) }),
          jsxs('span', { className: 'ink-brandname', children: [
            jsx('b', { children: 'Ink' }),
            jsx('i', { children: '长篇小说工作台' })
          ] }),
          jsx('span', {
            className: 'ink-brandstatus',
            children: !project ? '素材库' : book
              ? book + (selected ? ' · ' + selected.split('/').pop().replace(/\.md$/, '') : '')
                + ' · ' + wordCount.toLocaleString('zh-Hans-CN') + ' 字'
              : '未选择书目'
          }),
          jsx('span', { className: 'ink-brandspacer' }),
          drafts.length ? jsxs('button', {
            type: 'button', className: 'ink-drafts',
            title: '当前窗口内暂存。关闭窗口前请保存所有草稿。点击定位未保存的文件。',
            disabled: saving || busy,
            onClick: () => {
              const paths = drafts.map(key => key.slice(workspace.length + 1))
              const path = paths.find(item => item !== selected) || paths[0]
              const targetBook = path.split('/')[0]
              setLeftView('project')
              setDrawer('')
              if (targetBook !== book) {
                try { localStorage.setItem('ink.last.' + workspace + '.' + targetBook, path) } catch { /* optional */ }
                changeBook(targetBook)
              } else void open(path)
            },
            children: [jsx('i', { className: 'ink-dirty-dot' }), drafts.length + ' 未保存']
          }) : null,
          jsxs('button', {
            type: 'button', className: 'ink-pane-toggle', 'aria-pressed': showFiles,
            onClick: () => compact ? setDrawer(showFiles ? '' : 'files') : setFilesOpen(value => !value),
            children: [inkIcon('files'), '目录']
          }),
          jsxs('button', {
            type: 'button', className: 'ink-pane-toggle', 'aria-pressed': showChat,
            onClick: () => compact ? setDrawer(showChat ? '' : 'chat') : setChatOpen(value => !value),
            children: [inkIcon('chat'), '对话']
          })
        ]
      }),
      jsxs('div', {
      className: 'ink-split-surface',
      'data-open': 'true',
      'data-workbench': workbench,
        children: [
        jsxs('aside', {
          className: 'ink-tree',
          hidden: !showFiles,
          style: { gridColumn: 1, gridRow: 2 },
          children: [
            jsxs('div', {
              className: 'ink-brand',
              children: [
                jsxs('span', {
                  className: 'ink-brand-cluster',
                  children: [
                    inkIcon('book', 16),
                    books.length > 0
                      ? jsx('select', {
                          className: 'ink-book-picker',
                          value: book,
                          title: '切换书目（每本书一个 Hermes 会话，切书就切会话）',
                          disabled: busy || saving,
                          'aria-label': '切换书目',
                          onChange: event => changeBook(event.target.value),
                          children: books.map(name => jsx('option', { value: name, children: name }, name))
                        })
                      : jsx('span', { className: 'ink-kind', children: '还没有书' })
                  ]
                }),
                jsxs('span', {
                  className: 'ink-brand-actions',
                  children: [
                    jsx('button', {
                      type: 'button',
                      title: '新建一本书',
                      'aria-label': '新建一本书',
                      onClick: () => { setNewChapterOpen(false); setNewBookName(''); setNewBookOpen(open => !open) },
                      children: inkIcon('add')
                    }),
                    jsx('button', {
                      type: 'button',
                      onClick: () => { void reload(); if (leftView === 'reference') void loadReference() },
                      title: '刷新',
                      'aria-label': '刷新',
                      disabled: busy || saving,
                      children: inkIcon('refresh')
                    }),
                    book
                      ? jsx('button', {
                          type: 'button',
                          className: 'ink-danger',
                          disabled: busy || saving,
                          title: '删除这本书（连同目录下所有文件）',
                          'aria-label': '删除这本书',
                          onClick: () => void deleteBook(),
                          children: inkIcon('trash')
                        })
                      : null
                  ]
                })
              ]
            }),
            newBookOpen
              ? jsxs('div', {
                  className: 'ink-newbook',
                  children: [
                    jsx('input', {
                      autoFocus: true,
                      value: newBookName,
                      placeholder: '新书名字，回车创建',
                      onChange: event => setNewBookName(event.target.value),
                      onKeyDown: event => {
                        if (event.key === 'Enter' && !event.nativeEvent?.isComposing) void createBook()
                        if (event.key === 'Escape') setNewBookOpen(false)
                      }
                    }),
                    jsx('button', {
                      type: 'button',
                      disabled: busy || saving || !newBookName.trim(),
                      onClick: () => void createBook(),
                      children: '创建'
                    })
                  ]
                })
              : null,
            jsx('div', {
              className: 'ink-subtabs',
              role: 'tablist',
              'aria-label': '小说分区',
              children: [
                ['project', '项目'],
                ['reference', '素材库']
              ].map(([id, label]) => jsx('button', {
                type: 'button',
                role: 'tab',
                'aria-selected': leftView === id,
                onClick: () => { closePanel(); setLeftView(id) },
                children: label
              }, id))
            }),
            compact && showFiles ? errorBox : null,
            project && book ? jsxs('div', {
              className: 'ink-new-chapter',
              children: [
                jsxs('button', {
                  type: 'button', disabled: busy || saving, 'aria-expanded': newChapterOpen,
                  onClick: () => { setNewBookOpen(false); setNewChapterOpen(value => !value) },
                  children: [inkIcon('add', 14), newChapterOpen ? '收起' : '新建章节']
                }),
                newChapterOpen ? jsxs('div', {
                  className: 'ink-newbook',
                  children: [
                    jsx('input', {
                      autoFocus: true, maxLength: 120, 'aria-label': '章节标题',
                      value: chapterTitle, placeholder: '标题可选，自动续号',
                      onChange: event => setChapterTitle(event.target.value),
                      onKeyDown: event => {
                        if (event.nativeEvent?.isComposing) return
                        if (event.key === 'Enter') void createChapter()
                        if (event.key === 'Escape') setNewChapterOpen(false)
                      }
                    }),
                    jsx('button', { type: 'button', disabled: busy || saving, onClick: () => void createChapter(), children: '创建' })
                  ]
                }) : null
              ]
            }) : null,
            project && files.length ? jsx('input', {
              type: 'search', className: 'ink-file-search', value: query,
              'aria-label': '筛选本书文件',
              placeholder: '筛选章号、标题或目录',
              onChange: event => setQuery(event.target.value),
              onKeyDown: event => { if (event.key === 'Escape') setQuery('') }
            }) : null,
            leftView === 'reference'
              ? jsx(ReferenceNav, {
                  refSource, setRefSource, refBookName, setRefBookName, refBrowse, setRefBrowse,
                  openBrowse, refBusy, startAnalysis, reference, refFilter, setRefFilter, refEntry, openReference
                })
              : jsx(ProjectFileNav, {
                  groups, workspace, selected, busy, saving, query, onOpen: openProjectFile
                })
          ]
        }),
        jsx('div', {
          className: 'ink-resizer',
          hidden: compact || !showFiles,
          style: { gridColumn: 2, gridRow: 2 },
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': '拖动调整文件树宽度',
          onMouseDown: startDrag('tree')
        }),
        jsxs('main', {
          className: 'ink-editor',
          hidden: compact && Boolean(drawer),
          onKeyDown,
          style: { gridColumn: 3, gridRow: 2 },
          children: [
            project ? jsxs('header', {
              children: [
                    selected !== null ? jsx('span', {
                      className: 'ink-word-count',
                      'aria-label': `正文 ${wordCount} 字`,
                      children: `${wordCount.toLocaleString('zh-Hans-CN')} 字`
                    }) : null,
                    justSaved ? jsx('span', { className: 'ink-saved-pill', role: 'status', children: '✓ 已保存' }) : null,
                    selected !== null && markdown ? jsx('div', {
                      className: 'ink-editor-tabs',
                      role: 'tablist',
                      'aria-label': 'Markdown 查看方式',
                      children: [['preview', '预览'], ['source', '源码']].map(([mode, label]) => jsx('button', {
                        type: 'button',
                        role: 'tab',
                        'aria-selected': editorMode === mode,
                        tabIndex: 0,
                        onClick: () => setEditorMode(mode),
                        children: label
                      }, mode))
                    }) : null,
                    book ? jsxs('div', {
                      className: 'ink-tools',
                      children: [
                        ...activeTools.filter(item => toolPins.includes(item.kind)).map(item => jsx('button', {
                          type: 'button',
                          className: 'ink-ctx-toggle',
                          'data-on': panel && panel.kind === item.kind ? 'true' : undefined,
                          title: item.title,
                          disabled: item.needsFile ? selected === null : false,
                          onClick: () => void openPanel(item.kind),
                          children: item.label
                        }, item.kind)),
                        jsxs('div', {
                          className: 'ink-more',
                          children: [
                            jsx('button', {
                              type: 'button',
                              className: 'ink-ctx-toggle',
                              'aria-expanded': toolsOpen,
                              onClick: () => setToolsOpen(open => !open),
                              children: '更多 ▾'
                            }),
                            toolsOpen
                              ? jsxs('div', {
                                  className: 'ink-more-menu',
                                  children: [
                                    ...activeTools.filter(item => !toolPins.includes(item.kind)).map(item => jsx('button', {
                                      type: 'button',
                                      'data-on': panel && panel.kind === item.kind ? 'true' : undefined,
                                      disabled: item.needsFile ? selected === null : false,
                                      onClick: () => { setToolsOpen(false); void openPanel(item.kind) },
                                      children: item.label
                                    }, item.kind)),
                                    jsx('button', {
                                      type: 'button',
                                      className: 'ink-more-custom',
                                      onClick: () => { setToolsOpen(false); void openPanel('tools') },
                                      children: '自定义…'
                                    }),
                                    selected && !readonly ? jsx('button', {
                                      type: 'button',
                                      className: 'ink-danger',
                                      disabled: busy || saving || dirty,
                                      title: dirty ? '请先保存当前草稿' : '删除当前文件及其所有历史版本',
                                      onClick: () => { setToolsOpen(false); void deleteFile(selected) },
                                      children: '删除当前文件'
                                    }) : null
                                  ]
                                })
                              : null
                          ]
                        })
                      ]
                    }) : null,
                    readonly ? jsx('span', { className: 'ink-word-count', title: '由追踪数据自动生成，请通过对应工具更新', children: '只读' }) : null,
                    selected && !readonly ? jsx('button', {
                      type: 'button',
                      className: 'ink-autosave-toggle',
                      'data-on': autoSave ? 'true' : undefined,
                      'aria-pressed': autoSave,
                      title: autoSave ? '自动保存已开启（停止输入 2.5 秒后保存）' : '点击开启自动保存',
                      onClick: toggleAutoSave,
                      children: autoSave ? '自动保存' : '手动保存'
                    }) : null,
                    dirty && !conflict ? jsx('button', {
                      type: 'button',
                      className: 'ink-save',
                      'data-dirty': 'true',
                      title: '保存（Ctrl+S）',
                      disabled: busy || saving,
                      onClick: () => void commit('save'),
                      children: saving ? '保存中…' : '保存'
                    }) : null
                  ]
                }) : null,
                !compact || !drawer ? errorBox : null,
                notice ? jsx('div', { className: 'ink-notice', role: 'status', children: notice }) : null,
                project && conflict ? jsxs('div', {
                  className: 'ink-conflict', role: 'alert',
                  children: [
                    jsx('strong', { children: conflict.missing
                      ? '原文件已移走或删除，窗口中仍有副本。' : '磁盘版本已更改。你的草稿仍保留在编辑器里。' }),
                    conflict.missing ? null : jsxs('details', { children: [
                      jsx('summary', { children: '查看磁盘版本' }),
                      jsx('pre', { children: conflict.content || '（空文件）' })
                    ] }),
                    jsxs('div', { children: [
                      jsx('button', { type: 'button', disabled: saving, onClick: () => void saveCopy(), children: '另存草稿' }),
                      jsx('button', { type: 'button', disabled: saving, onClick: useDisk, children: conflict.missing ? '放弃副本' : '载入磁盘版' }),
                      jsx('button', { type: 'button', disabled: saving, onClick: () => void commit('overwrite'), children: conflict.missing ? '重新创建' : '用草稿覆盖' })
                    ] })
                  ]
                }) : null,
                panel ? jsx(ToolPanel, {
                  panel, closePanel, openDiff, restoreVersion, runTool,
                  saving, dirty, conflict, readonly, chapter, currentFile, analysisNotice,
                  auxProvider, auxModels, auxModelChoices, auxModelName, pickAuxProvider, pickAuditModel,
                  activeTools, toolPins, toggleTool,
                  ideaDraft, setIdeaDraft, ideaBusy, addIdea, markIdea
                }) : null,
                project && findOpen && selected !== null && !showPreview ? jsx(FindReplaceBar, {
                  findQuery,
                  findReplace,
                  matchCount: editorMatches.length,
                  activeIndex: activeMatchIndex,
                  readonly: readonly || deleting,
                  onQueryChange: handleFindQueryChange,
                  onReplaceChange: setFindReplace,
                  onPrev: handleFindPrev,
                  onNext: handleFindNext,
                  onReplaceOne: handleReplaceOne,
                  onReplaceAll: handleReplaceAll,
                  onClose: closeFindBar
                }) : null,
                body,
                project && nav.index !== undefined ? jsxs('nav', {
                  className: 'ink-chapter-nav', 'aria-label': '章节切换',
                  children: [
                    jsx('button', { type: 'button', disabled: saving || busy || !nav.prev, onClick: () => void open(nav.prev), children: '← 上一章' }),
                    jsx('span', { children: (nav.index + 1) + ' / ' + nav.total }),
                    jsx('button', { type: 'button', disabled: saving || busy || !nav.next, onClick: () => void open(nav.next), children: '下一章 →' })
                  ]
                }) : null
              ]
            }),
          ]
        }),
        jsx('div', {
          className: 'ink-resizer',
          hidden: compact || !showChat,
          style: { gridColumn: 4, gridRow: 2 },
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': '拖动调整对话栏宽度',
          onMouseDown: startDrag('chat')
        }),
        jsxs('section', {
          className: 'ink-chat',
          hidden: !showChat,
          style: { gridColumn: 5, gridRow: 2 },
          'aria-label': '对话',
          children: [
            compact && showChat ? errorBox : null,
            jsxs('header', {
              className: 'ink-chat-head',
              children: [
                jsx('strong', { children: '对话' }),
                jsx('span', { children: project ? (book || '未选择书目') : '素材库' }),
                jsx('div', { style: { flex: 1 } }),
                jsx('select', {
                  className: 'ink-model-picker',
                  style: { maxWidth: '104px' },
                  title: '写作台会话建在哪个智能体名下（换一个就换一条会话）',
                  value: sessionProfile,
                  onChange: event => pickSessionProfile(event.target.value),
                  children: profileOptions.map(row => jsx('option', {
                    value: row.name,
                    children: row.label
                  }, row.name))
                }),
                jsxs('div', {
                  className: 'ink-model-combo',
                  children: [
                    jsx('button', {
                      type: 'button',
                      className: 'ink-model-picker',
                      title: '切换这本书会话用的模型（/model，会话级）',
                      disabled: !sessionId || modelBusy || modelChoices.length === 0,
                      'aria-expanded': modelOpen,
                      onClick: () => { setModelQuery(''); setModelOpen(open => !open) },
                      children: (modelRoute ? modelRoute.model : '模型…') + (modelOpen ? ' ▴' : ' ▾')
                    }),
                    modelOpen
                      ? jsxs('div', {
                          className: 'ink-model-pop',
                          children: [
                            jsx('input', {
                              className: 'ink-model-search',
                              autoFocus: true,
                              value: modelQuery,
                              placeholder: '搜索模型 / 供应商…',
                              onChange: event => setModelQuery(event.target.value),
                              onKeyDown: event => { if (event.key === 'Escape') setModelOpen(false) }
                            }),
                            jsxs('div', {
                              className: 'ink-model-scope',
                              children: [
                                jsx('button', { type: 'button', 'data-on': modelScope === 'pinned' ? 'true' : undefined,
                                  onClick: () => setModelScope('pinned'), children: '★ 收藏 ' + modelPins.length }),
                                jsx('button', { type: 'button', 'data-on': modelScope === 'all' ? 'true' : undefined,
                                  onClick: () => setModelScope('all'), children: '全部 ' + modelChoices.length }),
                                jsx('span', { children: '点 ☆ 收藏' })
                              ]
                            }),
                            jsx('div', {
                              className: 'ink-model-list',
                              children: (() => {
                                const q = modelQuery.trim().toLowerCase()
                                const hits = modelChoices.filter(choice => {
                                  const key = choice.provider + '|' + choice.model
                                  if (modelScope === 'pinned' && !modelPins.includes(key)) return false
                                  return !q
                                    || choice.model.toLowerCase().includes(q)
                                    || choice.provider.toLowerCase().includes(q)
                                    || choice.providerName.toLowerCase().includes(q)
                                })
                                if (hits.length === 0) {
                                  return jsx('div', {
                                    className: 'ink-model-empty',
                                    children: modelScope === 'pinned'
                                      ? '还没有收藏的模型 —— 切到「全部」，点模型右边的 ☆'
                                      : '没有匹配的模型'
                                  })
                                }
                                return hits.slice(0, 400).map(choice => {
                                  const key = choice.provider + '|' + choice.model
                                  const pinned = modelPins.includes(key)
                                  return jsxs('div', {
                                    className: 'ink-model-row',
                                    'data-on': modelRoute && modelRoute.provider === choice.provider && modelRoute.model === choice.model ? 'true' : undefined,
                                    children: [
                                      jsxs('button', {
                                        type: 'button',
                                        className: 'ink-model-pick',
                                        title: choice.providerName + ' / ' + choice.model,
                                        onClick: () => { setModelOpen(false); void switchModel(choice.provider, choice.model) },
                                        children: [
                                          jsx('span', { children: choice.model }),
                                          jsx('small', { children: choice.providerName })
                                        ]
                                      }),
                                      jsx('button', {
                                        type: 'button',
                                        className: 'ink-model-star',
                                        'data-on': pinned ? 'true' : undefined,
                                        title: pinned ? '取消收藏' : '收藏（只在「收藏」里显示）',
                                        onClick: () => togglePin(choice.provider, choice.model),
                                        children: pinned ? '★' : '☆'
                                      })
                                    ]
                                  }, key)
                                })
                              })()
                            }),
                            jsx('div', {
                              className: 'ink-model-count',
                              children: modelScope === 'pinned'
                                ? `收藏 ${modelPins.length} 个 · 全部 ${modelChoices.length} 个`
                                : (modelQuery.trim()
                                  ? `匹配 ${modelChoices.filter(choice => (choice.model + ' ' + choice.provider + ' ' + choice.providerName).toLowerCase().includes(modelQuery.trim().toLowerCase())).length} 个`
                                  : `共 ${modelChoices.length} 个模型 · 已收藏 ${modelPins.length}`)
                            })
                          ]
                        })
                      : null
                  ]
                }),
                jsxs('div', {
                  className: 'ink-skill-combo',
                  children: [
                    jsx('button', {
                      type: 'button',
                      className: 'ink-skill-picker',
                      title: '让 Hermes 加载所选的 ink 写作技能',
                      'aria-expanded': skillOpen,
                      onClick: () => { setSkillQuery(''); setSkillOpen(open => !open) },
                      children: (skillOpen ? '技能 ▴' : '技能 ▾')
                    }),
                    skillOpen
                      ? jsxs('div', {
                          className: 'ink-model-pop ink-skill-pop',
                          children: [
                            jsx('input', {
                              className: 'ink-model-search',
                              autoFocus: true,
                              value: skillQuery,
                              placeholder: '搜索技能…',
                              onChange: event => setSkillQuery(event.target.value),
                              onKeyDown: event => { if (event.key === 'Escape') setSkillOpen(false) }
                            }),
                            jsx('div', {
                              className: 'ink-model-list',
                              children: (() => {
                                const q = skillQuery.trim().toLowerCase()
                                const hits = INK_SKILLS.filter(skill => !q
                                  || skill.name.toLowerCase().includes(q)
                                  || skill.label.toLowerCase().includes(q))
                                if (hits.length === 0) {
                                  return jsx('div', { className: 'ink-model-empty', children: '没有匹配的技能' })
                                }
                                return hits.map(skill => jsxs('button', {
                                  type: 'button',
                                  title: 'ink:' + skill.name,
                                  onClick: () => { setSkillOpen(false); pickSkill(skill.name) },
                                  children: [
                                    jsx('span', { children: skill.label }),
                                    jsx('small', { children: 'ink:' + skill.name })
                                  ]
                                }, skill.name))
                              })()
                            })
                          ]
                        })
                      : null
                  ]
                }),
                sessionError !== null
                  ? jsxs('span', {
                      className: 'ink-chat-warn',
                      children: [
                        sessionError,
                        ' ',
                        jsx('button', {
                          type: 'button',
                          className: 'ink-btn ink-btn-ghost',
                          style: { padding: '0 6px', fontSize: '12px', marginLeft: '4px' },
                          onClick: () => setSessionRetryTick(n => n + 1),
                          children: '重试'
                        })
                      ]
                    })
                  : null
              ]
            }),
            jsx(ChatLog, { messages, sending, streamText, waited, chatRef }),
            jsxs('div', {
              className: 'ink-chat-form',
              children: [
                jsx('textarea', {
                  value: draft,
                  placeholder: '向 Hermes 提问（Ctrl+Enter 发送）',
                  onChange: event => editChat(event.target.value),
                  onKeyDown: event => {
                    if (event.key === 'Enter' && !event.nativeEvent?.isComposing && (event.ctrlKey || event.metaKey)) {
                      event.preventDefault()
                      void send()
                    }
                  }
                }),
                jsx('button', {
                  type: 'button',
                  disabled: sending || !draft.trim() || !sessionId,
                  onClick: () => void send(),
                  children: sending ? '…' : '发送'
                })
              ]
            })
          ]
        }),
      refBrowse ? jsx(BrowseDialog, {
        refBrowse, refPick, setRefBrowse, setRefPick, openBrowse, pickRefFile
      }) : null
      ]
    })
}

export default {
  id: PANE_ID,
  name: 'Ink',
  register(ctx) {
    ctx.registerMany([
      // One surface: the page the sidebar row opens. Its grid is the upstream
      // three columns — file tree | editor | conversation — so the workbench
      // keeps the original layout instead of being split across a pane and a
      // page (which rendered two copies).
      { area: ROUTES_AREA, id: 'page', data: { path: ROUTE }, title: '写作台', render: () => jsx(Workbench, {}) },
      { area: SIDEBAR_NAV_AREA, id: 'nav', data: { codicon: 'book', label: '写作台', path: ROUTE } },
      {
        area: PALETTE_AREA,
        id: 'open',
        data: {
          id: 'ink.open',
          keywords: ['oh story', '写作', '小说', 'workbench', 'novel'],
          label: '打开写作台',
          run: () => host.navigate(ROUTE)
        }
      }
    ])
  }
}
