const ProjectFileNav = memoize(function ProjectFileNav({ groups, workspace, selected, busy, saving, query, onOpen }) {
  if (!groups.length) {
    return jsx('nav', {
      className: 'ink-project-nav',
      'aria-label': '小说项目文件',
      children: jsx('div', { className: 'ink-ref-browse-empty', children: query ? '没有匹配的文件' : busy ? '加载中…' : '暂无文件' })
    })
  }
  return jsx('nav', {
    className: 'ink-project-nav',
    'aria-label': '小说项目文件',
    children: groups.map(([dir, list]) => jsxs('details', {
      className: 'ink-file-group',
      open: true,
      children: [
        jsxs('summary', { children: [dir, jsx('span', { children: list.length })] }),
        list.map(file => jsxs('button', {
          type: 'button',
          disabled: busy || saving,
          'aria-current': file.path === selected ? 'page' : undefined,
          title: file.display,
          onClick: () => onOpen(file.path),
          children: [
            jsx('span', { children: basename(file.display) }),
            manuscriptDrafts.has(draftKey(workspace, file.path))
              ? jsx('i', { className: 'ink-dirty-dot', title: '未保存', 'aria-label': '未保存' }) : null
          ]
        }, file.path))
      ]
    }, dir))
  })
})

const ChatLog = memoize(function ChatLog({ messages, sending, streamText, waited, chatRef }) {
  if (messages.length === 0 && !(sending && streamText) && !sending) {
    return jsx('div', { className: 'ink-chat-hint', children: '问一句：帮我写第 3 章 / 这段去 AI 味 / 列出伏笔' })
  }
  return jsx('div', {
    className: 'ink-chat-log',
    ref: chatRef,
    children: messages
      .map((message, index) => jsx('div', {
        className: 'ink-chat-msg',
        'data-role': message.role,
        children: message.role === 'assistant'
          ? jsx('div', { className: 'ink-chat-md', dangerouslySetInnerHTML: { __html: renderMarkdown(message.text) } })
          : message.text
      }, index))
      .concat(sending && streamText
        ? [jsx('div', {
            className: 'ink-chat-msg',
            'data-role': 'assistant',
            'data-streaming': 'true',
            children: jsx('div', { className: 'ink-chat-md', dangerouslySetInnerHTML: { __html: renderMarkdown(streamText) } })
          }, 'stream')]
        : [])
      .concat(sending
        ? [jsx('div', {
            className: 'ink-chat-msg',
            'data-role': 'system',
            children: '正在处理…（已 ' + waited + ' 秒）'
          }, 'working')]
        : [])
  })
})

const FindReplaceBar = memoize(function FindReplaceBar({
  findQuery, findReplace, matchCount, activeIndex, readonly,
  onQueryChange, onReplaceChange, onPrev, onNext, onReplaceOne, onReplaceAll, onClose
}) {
  return jsxs('div', {
    className: 'ink-findbar',
    role: 'search',
    'aria-label': '查找与替换',
    children: [
      jsx('input', {
        autoFocus: true,
        value: findQuery,
        placeholder: '查找…',
        'aria-label': '查找内容',
        onChange: event => onQueryChange(event.target.value),
        onKeyDown: event => {
          if (event.key === 'Escape') { event.preventDefault(); onClose() }
          else if (event.key === 'Enter' && !event.nativeEvent?.isComposing) {
            event.preventDefault()
            if (event.shiftKey) onPrev()
            else onNext()
          }
        }
      }),
      jsx('span', {
        className: 'ink-findbar-count',
        children: findQuery ? (matchCount ? (activeIndex + 1) + ' / ' + matchCount : '0 / 0') : ''
      }),
      jsx('button', { type: 'button', disabled: !matchCount, title: '上一个（Shift+Enter）', onClick: onPrev, children: '↑' }),
      jsx('button', { type: 'button', disabled: !matchCount, title: '下一个（Enter）', onClick: onNext, children: '↓' }),
      readonly ? null : jsx('input', {
        value: findReplace,
        placeholder: '替换为…',
        'aria-label': '替换为',
        onChange: event => onReplaceChange(event.target.value),
        onKeyDown: event => {
          if (event.key === 'Escape') { event.preventDefault(); onClose() }
          else if (event.key === 'Enter' && !event.nativeEvent?.isComposing) {
            event.preventDefault()
            onReplaceOne()
          }
        }
      }),
      readonly ? null : jsx('button', { type: 'button', disabled: !matchCount, onClick: onReplaceOne, children: '替换' }),
      readonly ? null : jsx('button', { type: 'button', disabled: !matchCount, onClick: onReplaceAll, children: '全部' }),
      jsx('button', { type: 'button', className: 'ink-findbar-close', 'aria-label': '关闭查找', onClick: onClose, children: '×' })
    ]
  })
})

const ReferenceNav = memoize(function ReferenceNav({
  refSource, setRefSource, refBookName, setRefBookName, refBrowse, setRefBrowse,
  openBrowse, refBusy, startAnalysis, reference, refFilter, setRefFilter, refEntry, openReference
}) {
  return jsxs('nav', {
    className: 'ink-ref-nav',
    'aria-label': '参考小说库',
    children: [
      jsxs('div', {
        className: 'ink-ref-form',
        children: [
          jsxs('div', {
            className: 'ink-ref-pick',
            children: [
              jsx('input', {
                value: refSource,
                placeholder: '原文路径',
                onChange: event => setRefSource(event.target.value)
              }),
              jsx('button', {
                type: 'button',
                title: '从磁盘选一个 txt / md',
                onClick: () => void (refBrowse ? setRefBrowse(null) : openBrowse(refSource.trim())),
                children: '选择…'
              })
            ]
          }),
          jsxs('div', {
            className: 'ink-ref-pick',
            children: [
              jsx('input', {
                value: refBookName,
                placeholder: '书名',
                onChange: event => setRefBookName(event.target.value)
              }),
              jsx('button', {
                type: 'button',
                title: '把这个 txt / md 拆成章节摘要、全书概要、角色档案、世界观、金手指五份素材',
                disabled: refBusy,
                onClick: () => void startAnalysis(),
                children: '拆解原文'
              })
            ]
          })
        ]
      }),
      reference?.books?.length ? jsx('input', {
        type: 'search', className: 'ink-file-search', value: refFilter,
        'aria-label': '筛选素材', placeholder: '筛选章号或素材标题',
        onChange: event => setRefFilter(event.target.value)
      }) : null,
      reference
        ? jsx('div', {
            className: 'ink-ref-count',
            children: '全局素材库 · ' + reference.books.length + ' 本书 · '
              + reference.books.reduce((total, item) => total + item.entries.length, 0) + ' 条'
          })
        : null,
      refBusy ? jsx('div', { className: 'ink-warning', children: '读取中…' }) : null,
      reference === null
        ? jsx('div', { className: 'ink-empty', children: jsx('p', { children: '选择原文后点击「拆解原文」，结果会保存在全局素材库。' }) })
        : (reference.books.length === 0
            ? jsx('div', { className: 'ink-empty', children: jsx('p', { children: '还没有拆解结果。' }) })
            : reference.books.map(bookItem => {
                const query = refFilter.trim().toLowerCase()
                const hits = bookItem.entries.filter(entry => !query
                  || entry.title.toLowerCase().includes(query)
                  || (chapterNoOf(entry.title) > 0 && String(chapterNoOf(entry.title)).includes(query)))
                const byKind = new Map()
                for (const entry of hits) {
                  if (!byKind.has(entry.kind)) byKind.set(entry.kind, [])
                  byKind.get(entry.kind).push(entry)
                }
                const order = ['章节摘要', '卷摘要', '全书概要', '角色档案', '世界观', '金手指', '其他']
                const kinds = order.filter(kind => byKind.has(kind))
                  .concat([...byKind.keys()].filter(kind => !order.includes(kind)))
                const entryButton = entry => jsx('button', {
                  type: 'button',
                  'data-selected': refEntry && refEntry.book === bookItem.book && refEntry.path === entry.path ? 'true' : undefined,
                  title: entry.path + ' · ' + entry.chars + ' 字',
                  onClick: () => void openReference(bookItem.book, entry.path),
                  className: 'ink-ref-item',
                  children: entry.title
                }, bookItem.book + ':' + entry.path)
                return jsxs('details', {
                  className: 'ink-file-group',
                  open: true,
                  children: [
                    jsxs('summary', {
                      children: [
                        bookItem.book,
                        jsx('span', {
                          children: query ? hits.length + '/' + bookItem.entries.length : bookItem.entries.length
                        })
                      ]
                    }),
                    kinds.length === 0
                      ? jsx('div', { className: 'ink-ref-browse-empty', children: '没有匹配的素材' })
                      : kinds.map(kind => {
                          const rows = byKind.get(kind)
                          const sections = kind === '章节摘要' ? chunkChapters(rows) : [['', rows]]
                          return jsxs('details', {
                            className: 'ink-file-folder',
                            open: Boolean(query) || kind !== '章节摘要',
                            children: [
                              jsxs('summary', { children: [kind, jsx('span', { children: rows.length })] }),
                              ...sections.map(([label, list], index) => label
                                ? jsxs('details', {
                                    className: 'ink-file-folder',
                                    open: Boolean(query) || index === 0,
                                    style: { marginLeft: '10px' },
                                    children: [
                                      jsxs('summary', { children: [label, jsx('span', { children: list.length })] }),
                                      ...list.map(entryButton)
                                    ]
                                  }, kind + ':' + label)
                                : list.map(entryButton))
                            ]
                          }, kind)
                        })
                  ]
                }, bookItem.book)
              }))
    ]
  })
})

const ToolPanel = memoize(function ToolPanel({
  panel, closePanel, openDiff, restoreVersion, runTool,
  saving, dirty, conflict, readonly, chapter, currentFile, analysisNotice,
  auxProvider, auxModels, auxModelChoices, auxModelName, pickAuxProvider, pickAuditModel,
  activeTools, toolPins, toggleTool,
  ideaDraft, setIdeaDraft, ideaBusy, addIdea, markIdea
}) {
  return jsxs('div', { className: 'ink-ctx', children: [
    jsxs('div', { className: 'ink-ctx-head', children: [
      jsx('strong', { children: PANEL_TITLES[panel.kind] || '面板' }),
      jsx('button', {
        type: 'button',
        className: 'ink-ctx-close',
        onClick: closePanel,
        'aria-label': '关闭面板',
        children: '×'
      })
    ] }),
    panel.loading ? jsx('div', { className: 'ink-ctx-line', role: 'status', children: '正在加载…' }) : null,
    panel.error ? jsx('div', { className: 'ink-ctx-line', children: '失败：' + panel.error }) : null,
    !panel.loading && !panel.error && panel.kind === 'ctx'
      ? jsxs('div', { children: [
          jsxs('div', { className: 'ink-ctx-line', children: [
            jsx('span', { children: '受保护 ' + panel.data.protected_tokens + ' / 合计 ' + panel.data.total_tokens + ' tokens' })
          ] }),
          ...(panel.data.items || []).map(item => jsxs('div', {
            className: 'ink-ctx-line',
            children: [
              jsx('span', { children: item.path }),
              jsx('small', { children: (item.protection === 'protected' ? '🔒 ' : '') + item.tokens + ' tok · ' + item.chars + ' 字' })
            ]
          }, item.path)),
          (panel.data.constraints || []).length
            ? jsxs('div', { className: 'ink-ctx-constraints', children: [
                jsx('strong', { children: '硬约束（不能被压缩）' }),
                ...panel.data.constraints.map((row, index) => jsxs('div', {
                  className: 'ink-ctx-line',
                  children: [jsx('span', { children: row.text }), jsx('small', { children: row.file })]
                }, 'c' + index))
              ] })
            : null
        ] })
      : null,
    !panel.loading && !panel.error && panel.kind === 'hist'
      ? jsxs('div', { children: [
          (panel.data.versions || []).length === 0
            ? jsx('div', { className: 'ink-ctx-line', children: '还没有历史版本（改一次正文就会自动归档）' })
            : null,
          ...(panel.data.versions || []).map(row => jsxs('div', {
            className: 'ink-ctx-line',
            children: [
              jsx('span', { children: new Date(row.ts * 1000).toLocaleString('zh-CN') + ' · ' + row.chars + ' 字' }),
              jsxs('span', { className: 'ink-ctx-actions', children: [
                jsx('button', {
                  type: 'button',
                  disabled: panel.diffLoading === row.name,
                  onClick: () => void openDiff(row.name),
                  children: panel.diffLoading === row.name ? '…' : '差异'
                }),
                jsx('button', {
                  type: 'button',
                  disabled: saving || dirty || Boolean(conflict) || readonly,
                  title: dirty ? '请先保存当前草稿' : '恢复历史版本',
                  onClick: () => void restoreVersion(row.name),
                  children: '恢复'
                })
              ] })
            ]
          }, row.name)),
          panel.diff
            ? jsxs('div', { className: 'ink-diff', children: [
                jsxs('div', { className: 'ink-ctx-line', children: [
                  jsx('span', { children: panel.diff.name }),
                  jsx('small', { children: '+' + panel.diff.added + ' / −' + panel.diff.removed })
                ] }),
                jsx('pre', { children: panel.diff.diff || '（没有差异）' }),
                panel.diff.truncated ? jsx('small', { children: '仅展示前 400 行差异' }) : null
              ] })
            : null
        ] })
      : null,
    !panel.loading && !panel.error && panel.kind === 'review'
      ? (() => {
          const KIND = { continuity: '连续性', outline: '细纲', character: '人物', style: '文风', pacing: '节奏', other: '其他' }
          const SEV = { high: '高', medium: '中', low: '低' }
          const rows = (panel.data.review && panel.data.review.chapters) || []
          const entry = analysisFor(rows, chapter, currentFile)
          if (entry === null) {
            return jsxs('div', { children: [
              jsx('button', {
                type: 'button',
                className: 'ink-ctx-run',
                onClick: () => void runTool('review'),
                children: '审校当前章'
              }),
              jsx('div', { className: 'ink-ctx-line', children: chapter ? '第 ' + chapter + ' 章还没有审校记录' : '还没有审校记录' })
            ] })
          }
          const obs = entry.observations || []
          const counts = { high: 0, medium: 0, low: 0 }
          obs.forEach(row => { counts[row.severity] = (counts[row.severity] || 0) + 1 })
          const groups = Object.keys(KIND)
            .map(key => ({ key, items: obs.filter(row => (Object.hasOwn(KIND, row.kind) ? row.kind : 'other') === key) }))
            .filter(group => group.items.length)
          const dev = entry.deviation || {}
          const miss = dev.missing_beats || []
          const add = dev.added_content || []
          return jsxs('div', { className: 'ink-review', children: [
            analysisNotice(entry),
            jsxs('div', { className: 'ink-review-head', children: [
              jsxs('div', { className: 'ink-review-title', children: [
                jsx('b', { children: '第' + entry.chapter + '章' }),
                jsx('span', { children: entry.title || '' })
              ] }),
              jsx('span', {
                className: 'ink-dev',
                'data-degree': dev.degree || 'none',
                children: '偏离 ' + ({ none: '无', minor: '轻微', major: '明显' }[dev.degree] || '无')
              }),
              jsx('button', {
                type: 'button',
                className: 'ink-ctx-run',
                onClick: () => void runTool('review'),
                children: '重新审校'
              })
            ] }),
            jsxs('div', { className: 'ink-review-counts', children: [
              jsx('span', { children: obs.length + ' 条' }),
              counts.high ? jsx('span', { 'data-sev': 'high', children: '高 ' + counts.high }) : null,
              counts.medium ? jsx('span', { 'data-sev': 'medium', children: '中 ' + counts.medium }) : null,
              counts.low ? jsx('span', { 'data-sev': 'low', children: '低 ' + counts.low }) : null
            ] }),
            ...groups.map(group => jsxs('div', { className: 'ink-review-group', children: [
              jsxs('div', { className: 'ink-review-gname', children: [
                jsx('span', { children: KIND[group.key] || group.key }),
                jsx('small', { children: group.items.length })
              ] }),
              ...group.items.map((row, index) => jsxs('div', {
                className: 'ink-obs',
                'data-sev': row.severity,
                children: [
                  jsx('span', { className: 'ink-obs-sev', children: SEV[row.severity] || row.severity }),
                  jsxs('div', { className: 'ink-obs-body', children: [
                    jsx('p', { children: row.text }),
                    row.evidence ? jsx('blockquote', { children: row.evidence }) : null
                  ] })
                ]
              }, group.key + index))
            ] }, group.key)),
            entry.overall
              ? jsx('div', { className: 'ink-review-overall', children: entry.overall })
              : null,
            (miss.length || add.length)
              ? jsxs('details', { className: 'ink-review-dev', children: [
                  jsx('summary', { children: '细纲偏差：漏写 ' + miss.length + ' · 多写 ' + add.length }),
                  ...miss.map((text, index) => jsx('div', {
                    className: 'ink-dev-item',
                    'data-kind': 'miss',
                    children: text
                  }, 'm' + index)),
                  ...add.map((text, index) => jsx('div', {
                    className: 'ink-dev-item',
                    'data-kind': 'add',
                    children: text
                  }, 'a' + index))
                ] })
              : null
          ] })
        })()
      : null,
    !panel.loading && !panel.error && panel.kind === 'pacing'
      ? (() => {
          const rows = (panel.data.pacing && panel.data.pacing.chapters) || []
          const entry = analysisFor(rows, chapter, currentFile)
          return jsxs('div', { children: [
            jsx('button', {
              type: 'button',
              className: 'ink-ctx-run',
              onClick: () => void runTool('pacing'),
              children: entry ? '重新给当前章打分' : '给当前章打分'
            }),
            analysisNotice(entry),
            entry === null
              ? jsx('div', { className: 'ink-ctx-line', children: chapter ? '第 ' + chapter + ' 章还没有节奏数据' : '还没有节奏数据' })
              : jsxs('div', { children: [
                  jsxs('div', { className: 'ink-ctx-line', children: [
                    jsx('span', { children: '第' + entry.chapter + '章 · ' + entry.pace + ' · ' + (entry.mood || '') }),
                    jsx('small', { children: '张力 ' + entry.tension + ' / 情绪 ' + entry.emotion + ' / 信息 ' + entry.info_density + (entry.cliffhanger ? ' · 有钩子' : ' · 无钩子') })
                  ] }),
                  ...(panel.data.problems || []).map((row, index) => jsxs('div', {
                    className: 'ink-ctx-line ink-obs',
                    'data-sev': row.severity,
                    children: [jsx('span', { children: '[' + row.kind + '] ' + row.text })]
                  }, 'p' + index))
                ] })
          ] })
        })()
      : null,
    ['review', 'pacing', 'style', 'volume'].includes(panel.kind)
      ? jsxs('div', { className: 'ink-aux', children: [
          jsxs('div', { className: 'ink-aux-row', children: [
            jsx('span', { children: '辅助模型' }),
            jsxs('select', {
              value: auxProvider,
              onChange: event => pickAuxProvider(event.target.value),
              children: [
                jsx('option', { value: '', children: '默认（config.yaml）' }),
                ...auxModels.map(item => jsx('option', {
                  value: item.id,
                  children: item.label
                }, item.id))
              ]
            })
          ] }),
          auxProvider && auxModelChoices.length
            ? jsxs('div', { className: 'ink-aux-row', children: [
                jsx('span', { children: '模型' }),
                jsxs('select', {
                  value: auxModelName || auxModelChoices[0],
                  onChange: event => pickAuditModel(auxProvider + '|' + event.target.value),
                  children: auxModelChoices.map(name => jsx('option', {
                    value: name,
                    children: name
                  }, name))
                })
              ] })
            : null
        ] })
      : null,
    panel.kind === 'tools'
      ? jsxs('div', { children: [
          jsxs('div', { className: 'ink-ctx-line', children: [jsx('span', { children: '点亮「主栏」的显示在工具栏，其余收进「更多」' })] }),
          ...activeTools.map(item => {
            const on = toolPins.includes(item.kind)
            return jsxs('div', {
              className: 'ink-ctx-line',
              children: [
                jsx('span', { children: item.label }),
                jsx('button', {
                  type: 'button',
                  className: 'ink-ctx-run',
                  'data-on': on ? 'true' : undefined,
                  onClick: () => toggleTool(item.kind),
                  children: on ? '主栏' : '更多'
                })
              ]
            }, item.kind)
          })
        ] })
      : null,
    !panel.loading && !panel.error && panel.kind === 'usage'
      ? jsxs('div', { children: [
          jsxs('div', { className: 'ink-ctx-line', children: [
            jsx('span', { children: '合计 ' + panel.data.calls + ' 次调用' }),
            jsx('small', { children: '$' + Number(panel.data.cost || 0).toFixed(2) })
          ] }),
          jsxs('div', { className: 'ink-ctx-line', children: [
            jsx('span', { children: '输入 ' + fmtNum(panel.data.input_tokens) + ' / 输出 ' + fmtNum(panel.data.output_tokens) }),
            jsx('small', { children: '缓存读 ' + fmtNum(panel.data.cache_read_tokens) })
          ] }),
          ...(panel.data.models || []).map(row => jsxs('div', {
            className: 'ink-ctx-line',
            children: [
              jsx('span', { children: row.model + ' · ' + row.calls + ' 次' }),
              jsx('small', { children: fmtNum(row.input_tokens) + '→' + fmtNum(row.output_tokens) + ' · $' + Number(row.cost || 0).toFixed(2) })
            ]
          }, row.model + row.provider))
        ] })
      : null,
    !panel.loading && !panel.error && panel.kind === 'volume'
      ? jsxs('div', { children: [
          jsx('button', {
            type: 'button',
            className: 'ink-ctx-run',
            onClick: () => void runTool('volume'),
            children: '把接下来 10 章压成卷摘要'
          }),
          ((panel.data && panel.data.volumes) || []).length === 0
            ? jsx('div', { className: 'ink-ctx-line', children: '还没有卷摘要（章节摘要攒够 10 章再压）' })
            : (panel.data.volumes || []).map(row => jsxs('div', {
                className: 'ink-ctx-line',
                children: [
                  jsx('span', { children: '第' + row.from_chapter + '–' + row.to_chapter + '章' }),
                  jsx('small', { children: (row.summary || '').slice(0, 40) })
                ]
              }, 'v' + row.from_chapter))
        ] })
      : null,
    !panel.loading && !panel.error && panel.kind === 'ideas'
      ? jsxs('div', { children: [
          jsxs('div', { className: 'ink-idea-form', children: [
            jsx('input', {
              value: ideaDraft,
              placeholder: '记一条灵感（场景/反转/对白…）',
              onChange: event => setIdeaDraft(event.target.value),
              onKeyDown: event => { if (event.key === 'Enter' && !event.nativeEvent?.isComposing) void addIdea() }
            }),
            jsx('button', { type: 'button', disabled: ideaBusy || !ideaDraft.trim(), onClick: () => void addIdea(), children: '记一条' })
          ] }),
          ((panel.data && panel.data.ideas) || []).length === 0
            ? jsx('div', { className: 'ink-ctx-line', children: '灵感库还是空的' })
            : (panel.data.ideas || []).map(row => jsxs('div', {
                className: 'ink-ctx-line',
                children: [
                  jsx('span', { children: (row.status === 'used' ? '✔ ' : row.status === 'dropped' ? '× ' : '○ ') + row.text }),
                  jsxs('span', { className: 'ink-ctx-actions', children: [
                    row.status === 'pending'
                      ? jsx('button', { type: 'button', disabled: ideaBusy, onClick: () => void markIdea(row.id, 'use'), children: '已用' })
                      : null,
                    row.status === 'pending'
                      ? jsx('button', { type: 'button', disabled: ideaBusy, onClick: () => void markIdea(row.id, 'drop'), children: '弃' })
                      : null
                  ] })
                ]
              }, row.id))
        ] })
      : null,
    panel.kind === 'boards' && !panel.loading && !panel.error
      ? jsxs('div', { children: [
          jsx('div', { className: 'ink-ctx-line', children: '只读摘要 · 在「白板」页改，写作时按它走' }),
          (panel.data && panel.data.boards && panel.data.boards.length)
            ? jsx('div', { children: ((panel.data && panel.data.boards) || []).map(board =>
                jsxs('div', { className: 'ink-board', children: [
                  jsxs('div', { children: [
                    jsx('strong', { children: board.name }),
                    jsx('span', { children: '　' + (board.sections || 0) + ' 段 · ' + (board.notes || 0) + ' 条' + (board.match ? ' · 本书' : '') })
                  ] }),
                  ...((board.sections_detail || []).slice(0, 4).map(section =>
                    jsx('div', { children: '· ' + section.title + '：' + ((section.notes || []).slice(0, 3).join('；') || '（空）') }, section.title)
                  )),
                  jsx('button', { type: 'button', className: 'ink-ctx-run', onClick: () => host.navigate('/whiteboard'), children: '打开白板' }, 'open')
                ] }, board.id)
              ) })
            : jsx('div', { className: 'ink-ctx-line', children: '还没有白板。让我在建板时把书名写进板名，这里就会自动认出来。' })
        ] })
      : null,
    !panel.loading && !panel.error && panel.kind === 'style'
      ? jsxs('div', { children: [
          jsx('button', {
            type: 'button',
            className: 'ink-ctx-run',
            onClick: () => void runTool('style'),
            children: (panel.data && panel.data.fingerprint && panel.data.fingerprint.length) ? '重新提取文风' : '从已完稿章节提取文风'
          }),
          panel.data && panel.data.summary
            ? jsxs('div', { className: 'ink-ctx-line', children: [jsx('span', { children: panel.data.summary })] })
            : jsx('div', { className: 'ink-ctx-line', children: '还没有文风指纹' }),
          ...((panel.data && panel.data.fingerprint) || []).map((point, index) => jsx('div', {
            className: 'ink-ctx-line',
            children: jsx('span', { children: '· ' + point })
          }, 's' + index)),
          ...Object.entries((panel.data && panel.data.character_voices) || {}).map(([name, voice]) => jsxs('div', {
            className: 'ink-ctx-line',
            children: [jsx('span', { children: name + '：' + voice })]
          }, 'v' + name))
        ] })
      : null
  ] })
})

const BrowseDialog = memoize(function BrowseDialog({ refBrowse, refPick, setRefBrowse, setRefPick, openBrowse, pickRefFile }) {
  return jsx('div', {
    className: 'ink-ref-dialog',
    role: 'presentation',
    tabIndex: -1,
    ref: node => { if (node && node.dataset.ready !== '1') { node.dataset.ready = '1'; node.focus() } },
    onMouseDown: event => { if (event.target === event.currentTarget) setRefBrowse(null) },
    onKeyDown: event => {
      if (event.key === 'Escape') { event.preventDefault(); setRefBrowse(null) }
      if (event.key === 'Enter' && refPick) { event.preventDefault(); pickRefFile(refPick) }
    },
    children: jsxs('div', {
      className: 'ink-ref-window',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': '选择原文文件',
      children: [
        jsxs('div', {
          className: 'ink-ref-title',
          children: [
            jsx('strong', { children: '选择原文文件' }),
            jsx('button', {
              type: 'button',
              className: 'ink-ref-close',
              title: '关闭',
              'aria-label': '关闭',
              onClick: () => setRefBrowse(null),
              children: '×'
            })
          ]
        }),
        jsxs('div', {
          className: 'ink-ref-dir',
          children: [
            jsx('button', {
              type: 'button',
              disabled: !refBrowse.parent || refBrowse.loading,
              onClick: () => void openBrowse(refBrowse.parent || ''),
              children: '↑ 上级'
            }),
            jsx('input', {
              className: 'ink-ref-path',
              key: refBrowse.path || 'path',
              defaultValue: refBrowse.path || '',
              title: '可以直接输入路径（例如 D:\\小说），回车跳转',
              spellCheck: false,
              onKeyDown: event => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                const value = event.target.value.trim()
                if (value) void openBrowse(value)
              }
            }),
            jsx('small', {
              children: (refBrowse.dirs || []).length + ' 个文件夹 · '
                + (refBrowse.files || []).length + ' 个文件'
            })
          ]
        }),
        jsxs('div', {
          className: 'ink-ref-places',
          children: [
            jsx('span', { children: '位置' }),
            jsx('select', {
              value: '',
              title: '跳到常用目录或别的盘',
              onChange: event => {
                const value = event.target.value
                if (value) void openBrowse(value)
              },
              children: [jsx('option', { value: '', children: '选择盘符 / 常用位置' })].concat(
                (refBrowse.places || []).map(place => jsx('option', {
                  value: place.path,
                  children: place.name
                }, place.path))
              )
            })
          ]
        }),
        jsx('div', {
          className: 'ink-ref-list',
          children: refBrowse.error
            ? jsx('div', { className: 'ink-ref-browse-empty', children: refBrowse.error })
            : (((refBrowse.dirs || []).length + (refBrowse.files || []).length) === 0
              ? jsx('div', { className: 'ink-ref-browse-empty', children: '这个目录里没有 txt / md' })
            : (refBrowse.dirs || [])
              .map(item => jsxs('button', {
                type: 'button',
                title: item.path,
                onClick: () => void openBrowse(item.path),
                children: [jsx('span', { children: '📁 ' + item.name })]
              }, item.path))
              .concat((refBrowse.files || []).map(item => jsxs('button', {
                type: 'button',
                title: item.path,
                'data-on': refPick && refPick.path === item.path ? 'true' : undefined,
                onClick: () => setRefPick(item),
                onDoubleClick: () => pickRefFile(item),
                children: [
                  jsx('span', { children: '📄 ' + item.name }),
                  jsx('small', { children: humanSize(item.size) })
                ]
              }, item.path))))
        }),
        jsxs('div', {
          className: 'ink-ref-foot',
          children: [
            jsx('span', {
              children: refPick
                ? '📄 ' + refPick.name
                : '单击文件选中，双击直接打开'
            }),
            jsxs('div', {
              children: [
                jsx('button', { type: 'button', onClick: () => setRefBrowse(null), children: '取消' }),
                jsx('button', {
                  type: 'button',
                  className: 'ink-ref-open',
                  disabled: !refPick,
                  onClick: () => pickRefFile(refPick),
                  children: '打开'
                })
              ]
            })
          ]
        })
      ]
    })
  })
})
