// 宿主只允许三个模块。测试在 Node 内给这些导入提供替身，直接运行交付的插件函数。
import { readFileSync } from 'node:fs'

const code = readFileSync(new URL('../desktop/plugin.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace('export default {', 'const plugin = {')

export function loadDesktop(bindings = {}) {
  const names = Object.keys(bindings)
  const run = new Function(...names, code + '\nreturn { plugin, Workbench, INK_SKILLS, splitAux, modelsFor, nextAux, ' +
    'chapterNoOf, analysisFor, chunkChapters, groupFiles, chapterNav, renderMarkdown, diskPage, syncPage, ' +
    'useManuscript, manuscriptDrafts, extractSessionRoute, ensureBookSession, fileURL, messageText, readBookHistory, ' +
    'api, errorMessage, importFeedback, countHan, findMatches, replaceMatch, replaceAllMatches, ' +
    'saveDraftSnapshot, restoreDraftSnapshot, inkIcon, ProjectFileNav, ReferenceNav, ToolPanel, ChatLog, ' +
    'FindReplaceBar, BrowseDialog }')
  return run(...Object.values(bindings))
}
