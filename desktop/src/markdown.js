return { content: out, count: hits.length }
}

const escapeHtml = text =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function inline(text) {
  // 每个片段只处理一次，代码和链接内部的 * 与 _ 按字面显示。
  const pieces = /`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|~~([^~]+)~~/g
  let out = ''
  let start = 0
  for (const token of text.matchAll(pieces)) {
    out += escapeHtml(text.slice(start, token.index))
    if (token[1]) out += '<code>' + escapeHtml(token[1]) + '</code>'
    else if (token[2]) out += '<a href="' + escapeHtml(token[3]) + '" target="_blank" rel="noreferrer noopener">' + escapeHtml(token[2]) + '</a>'
    else if (token[4]) out += '<strong>' + escapeHtml(token[4]) + '</strong>'
    else if (token[5]) out += '<em>' + escapeHtml(token[5]) + '</em>'
    else out += '<del>' + escapeHtml(token[6]) + '</del>'
    start = token.index + token[0].length
  }
  return out + escapeHtml(text.slice(start))
}

function tableCells(line) {
  return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'))
}

function renderMarkdown(source) {
  const lines = String(source || '').split(/\r?\n/)
  const html = []
  let list = null
  const closeList = () => {
    if (list) {
      html.push(`</${list}>`)
      list = null
    }
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd()
    if (!line) {
      closeList()
      continue
    }
    const fence = /^\s*(```|~~~)/.exec(line)
    if (fence) {
      closeList()
      const start = ++i
      while (i < lines.length && !lines[i].trimStart().startsWith(fence[1])) i++
      html.push('<pre><code>' + escapeHtml(lines.slice(start, i).join('\n')) + '</code></pre>')
      continue
    }
    if (line.includes('|') && lines[i + 1]?.includes('|')) {
      const head = tableCells(line)
      const rule = tableCells(lines[i + 1])
      if (head.length === rule.length && rule.every(cell => /^:?-{3,}:?$/.test(cell))) {
        closeList()
        i++
        html.push('<div class="ink-markdown-table"><table><thead><tr>',
          ...head.map(cell => '<th>' + inline(cell) + '</th>'), '</tr></thead><tbody>')
        while (lines[i + 1]?.includes('|')) {
          const cells = tableCells(lines[++i])
          html.push('<tr>', ...head.map((_, j) => '<td>' + inline(cells[j] || '') + '</td>'), '</tr>')
        }
        html.push('</tbody></table></div>')
        continue
      }
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      closeList()
      const level = heading[1].length
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`)
      continue
    }
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      closeList()
      html.push('<hr>')
      continue
    }
    if (/^\s*>\s?/.test(line)) {
      closeList()
      html.push(`<blockquote>${inline(line.replace(/^\s*>\s?/, ''))}</blockquote>`)
      continue
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (bullet) {
      if (list !== 'ul') {
        closeList()
        html.push('<ul>')
        list = 'ul'
      }
      html.push(`<li>${inline(bullet[1])}</li>`)
      continue
    }
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (ordered) {
      if (list !== 'ol') {
        closeList()
        html.push('<ol>')
        list = 'ol'
      }
      html.push(`<li>${inline(ordered[1])}</li>`)
      continue
    }
    closeList()
    html.push(`<p>${inline(line)}</p>`)
  }
  closeList()
  return html.join('\n')
}
