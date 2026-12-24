// 草稿驻留内存，同时按防抖快照写入 localStorage，降低崩溃或误刷新丢稿风险。


const blankPage = () => ({ path: null, content: '', saved: '', revision: null, stamp: '', readonly: false, conflict: null })
const draftKey = (workspace, path) => workspace + '/' + path
const dirtyPage = page => page.content !== page.saved || Boolean(page.conflict)

function saveDraftSnapshot(draftsMap = manuscriptDrafts) {
  if (typeof localStorage === 'undefined' || !localStorage) return false
  try {
    const entries = {}
    let total = 0
    let count = 0
    for (const [key, value] of draftsMap.entries()) {
      if (!value || !value.path || !dirtyPage(value)) continue
      const content = String(value.content ?? '')
      const saved = String(value.saved ?? '')
      const size = content.length + saved.length
      if (size > MAX_PERSISTED_DRAFT_CHARS || total + size > MAX_PERSISTED_DRAFTS_TOTAL) continue
      total += size
      count++
      entries[key] = {
        path: value.path,
        content,
        saved,
        revision: value.revision ?? null,
        stamp: value.stamp || '',
        readonly: Boolean(value.readonly),
        conflict: value.conflict || null
      }
    }
    if (!count) {
      if (typeof localStorage.removeItem === 'function') localStorage.removeItem(DRAFTS_STORAGE_KEY)
      else localStorage.setItem(DRAFTS_STORAGE_KEY, '')
    } else {
      localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(entries))
    }
    return true
  } catch {
    return false
  }
}

function restoreDraftSnapshot(draftsMap = manuscriptDrafts) {
  if (typeof localStorage === 'undefined' || !localStorage) return 0
  try {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 0
    let restored = 0
    for (const [key, value] of Object.entries(parsed)) {
      if (draftsMap.has(key) || !value || typeof value !== 'object' || typeof value.path !== 'string') continue
      const page = {
        path: value.path,
        content: typeof value.content === 'string' ? value.content : '',
        saved: typeof value.saved === 'string' ? value.saved : '',
        revision: value.revision ?? null,
        stamp: typeof value.stamp === 'string' ? value.stamp : '',
        readonly: Boolean(value.readonly),
        conflict: value.conflict && typeof value.conflict === 'object' ? value.conflict : null
      }
      if (!dirtyPage(page)) continue
      draftsMap.set(key, page)
      restored++
    }
    return restored
  } catch {
    return 0
  }
}

function diskPage(file) {
  const text = file.content || ''
  return { path: file.path, content: text, saved: text, stamp: file.stamp || '',
    revision: file.revision || null, readonly: Boolean(file.readonly), conflict: null }
}

function syncPage(page, file) {
  if (file.unchanged || page.path !== file.path) return page
  const disk = diskPage(file)
  if (!dirtyPage(page) || page.content === disk.content) return disk
  if (page.saved === disk.saved) return { ...disk, content: page.content }
  return { ...page, stamp: disk.stamp, conflict: disk }
}

function missingFile(err) {
  return err?.status === 404 || /文件已移走或删除|文件不存在/.test(errorMessage(err))
}

function missingPage(page) {
  // 只有后端明确报告文件消失才标记。断网时不改变草稿或保存状态。
  if (page.conflict?.missing) return page
  return { ...page, stamp: '', conflict: { missing: true, revision: '' } }
}


function useManuscript(workspace, book, setError, closePanel) {
  const [page, setPage] = useState(blankPage)
  const current = useRef(page)
  const generation = useRef(0)
  const inFlight = useRef(false)
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const savedTimer = useRef(null)
  const persistTimer = useRef(null)
  const restoredDrafts = useRef(false)
  if (!restoredDrafts.current) {
    restoredDrafts.current = true
    if (!manuscriptDrafts.size) restoreDraftSnapshot()
  }
  const publish = useCallback(next => {
    let dirty = false
    if (next.path) {
      const key = draftKey(workspace, next.path)
      if (dirtyPage(next)) {
        manuscriptDrafts.set(key, next)
        dirty = true
      } else {
        manuscriptDrafts.delete(key)
      }
    }
    clearTimeout(persistTimer.current)
    if (dirty) {
      persistTimer.current = setTimeout(() => {
        persistTimer.current = null
        saveDraftSnapshot()
      }, 500)
    } else {
      persistTimer.current = null
      saveDraftSnapshot()
    }
    current.current = next
    setPage(next)
    setJustSaved(false)
  }, [workspace])

  useEffect(() => {
    const warn = event => {
      if (persistTimer.current) {
        clearTimeout(persistTimer.current)
        persistTimer.current = null
        saveDraftSnapshot()
      }
      if (!manuscriptDrafts.size) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      generation.current++
      clearTimeout(savedTimer.current)
      if (persistTimer.current) {
        clearTimeout(persistTimer.current)
        persistTimer.current = null
        saveDraftSnapshot()
      }
    }
  }, [])

  const reset = useCallback(() => {
    if (inFlight.current) return false
    generation.current++
    publish(blankPage())
    closePanel()
    return true
  }, [publish, closePanel])

  const open = useCallback(async path => {
    if (inFlight.current || !path) return
    if (book && !path.startsWith(book + '/')) return
    const id = ++generation.current
    if (current.current.path === path) return
    const key = draftKey(workspace, path)
    try {
      const file = await api(fileURL(workspace, path))
      if (id !== generation.current) return
      const draft = manuscriptDrafts.get(key)
      publish(draft ? syncPage(draft, file) : diskPage(file))
      closePanel()
      setError(null)
      try {
        localStorage.setItem('ink.last.' + workspace + '.' + (book || 'default'), path)
      } catch { /* 不影响打开文件 */ }
    } catch (err) {
      if (id !== generation.current) return
      const draft = manuscriptDrafts.get(key)
      if (draft) {
        publish(missingFile(err) ? missingPage(draft) : draft)
        closePanel()
      }
      setError(draft && missingFile(err) ? null : '打开失败：' + errorMessage(err))
    }
  }, [workspace, book, publish, closePanel])

  const edit = useCallback(content => {
    const before = current.current
    if (before.readonly || !before.path) return
    publish(before.conflict && !before.conflict.missing && content === before.conflict.content
      ? before.conflict : { ...before, content })
  }, [publish])

  const commit = useCallback(async (mode, name) => {
    const before = current.current
    if (!before.path || before.readonly || inFlight.current) return false
    const restore = mode === 'restore'
    const copy = mode === 'copy'
    if (!restore && !dirtyPage(before) && !before.conflict) return false
    if (before.conflict && mode === 'save') return false
    if (restore && (dirtyPage(before) || before.conflict)) {
      setError('请先保存草稿或处理磁盘变更，再恢复历史版本。')
      return false
    }
    if (restore && !window.confirm('恢复这个历史版本？当前正文会先归档。')) return false
    if (mode === 'overwrite' && !window.confirm(before.conflict?.missing
      ? '在原路径重新创建文件？如果同名文件已出现，本次保存会取消。' : '用当前草稿替换磁盘上的最新版本？')) return false
    let path = before.path
    if (copy) {
      const suffix = path.match(/\.[^/.]+$/)?.[0] || ''
      const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 17)
      path = path.split('/')[0] + '/草稿/' + basename(suffix ? path.slice(0, -suffix.length) : path) + '-' + stamp + suffix
    }
    const expected = copy ? '' : (before.conflict || before).revision
    const id = ++generation.current
    inFlight.current = true
    setSaving(true)
    try {
      const result = await api(restore ? '/restore' : '/file', {
        method: restore ? 'POST' : 'PUT',
        body: { ws: workspace, path, ...(restore ? { book, name } : { content: before.content }),
          ...(expected === null ? {} : { expected_revision: expected }) }
      })
      if (id !== generation.current) return false
      if (copy) {
        setError(null)
        return path
      }
      const latest = current.current
      const saved = restore ? result.content : before.content
      if (typeof saved !== 'string') throw new Error('请重启网关以加载新版保存接口。')
      const changedWhileSaving = latest.content !== before.content
      publish({ ...latest, content: changedWhileSaving ? latest.content : saved, saved, conflict: null,
        revision: result.revision || null, stamp: result.stamp || '' })
      setError(null)
      if (!changedWhileSaving) {
        setJustSaved(true)
        clearTimeout(savedTimer.current)
        savedTimer.current = setTimeout(() => setJustSaved(false), 2000)
      }
      return true
    } catch (err) {
      if (id !== generation.current) return false
      const message = errorMessage(err)
      if (!copy) {
        try {
          const disk = await api(fileURL(workspace, before.path))
          if (id !== generation.current) return false
          const next = syncPage(current.current, disk)
          publish(next)
          if (next.conflict) return false
        } catch (readError) {
          if (id !== generation.current) return false
          if (missingFile(readError)) {
            publish(missingPage(current.current))
            return false
          }
        }
      }
      setError('保存失败：' + message)
      return false
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }, [workspace, book, publish, setError])

  const useDisk = useCallback(() => {
    const disk = current.current.conflict
    if (!disk || inFlight.current) return
    if (disk.missing) {
      if (!window.confirm('原文件已移走。确定放弃窗口中保留的内容？')) return
      manuscriptDrafts.delete(draftKey(workspace, current.current.path))
      saveDraftSnapshot()
      reset()
    } else {
      if (!window.confirm('放弃当前草稿，载入磁盘版本？')) return
      publish(disk)
    }
    setError(null)
  }, [publish, setError, reset, workspace])

  useEffect(() => {
    if (!page.path) return
    let alive = true
    let reading = false
    const poll = async () => {
      if (document.hidden || reading || inFlight.current) return
      const snapshot = current.current
      if (snapshot.path !== page.path) return
      const id = generation.current
      reading = true
      try {
        const file = await api(fileURL(workspace, page.path, snapshot.stamp))
        if (!alive || id !== generation.current || file.unchanged || inFlight.current) return
        const latest = current.current
        if (latest.path !== page.path || latest.revision !== snapshot.revision) return
        const next = syncPage(latest, file)
        if (next !== latest) publish(next)
      } catch (err) {
        if (alive && id === generation.current && !inFlight.current && missingFile(err)) {
          const latest = current.current
          if (!latest.readonly && latest.path === page.path && !latest.conflict?.missing) publish(missingPage(latest))
        }
      }
      finally { reading = false }
    }
    const timer = setInterval(poll, 3000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      alive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [workspace, page.path, publish])

  return { page, dirty: dirtyPage(page), edit, open, reset, commit, saving, justSaved, useDisk }
}
