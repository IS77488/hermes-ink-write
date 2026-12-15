<!-- ink:agents v2 -->
# Ink 写作工作区

这个工作目录就是这本书的根目录。在这里工作时的默认约定：

## 技能
- 长篇续写/规划：先 `skill_view` 加载 `ink:story-long-write`，按它的流程做。
- 短篇：`ink:story-short-write`；拆文：`ink:story-long-analyze` / `ink:story-short-analyze`。
- 去 AI 味：`ink:story-deslop`；成稿审查：`ink:story-review`；导入旧稿：`ink:story-import`。
- 只在用户需要时加载相关技能。短剧、游戏、视频解说仍在预留区，当前工作台只支持小说。

## 动笔前必读（顺序即优先级）
1. `追踪/连续性.md` —— 既定事实、未回收伏笔、未失去的持有物、未兑现的承诺。**「⚠ 既定事实」绝对不能违反，也不能省略。**
2. `追踪/前情提要.md` —— 卷摘要 + 最近 3 章摘要 + 上一章结尾原文（接语气用）。
3. `追踪/文风.md` —— 已提取的句式/用词/人物语言，照着写（有就必读）。
4. `追踪/灵感.md` —— 可选的未用点子，服从本章细纲与用户要求。
5. 本章细纲（`大纲/第NNN章细纲.md`）。
6. `追踪/上下文.md` —— 人写的方向性备注（旧文件，仍在用就继续读）。

> 新书缺少上述文件时按现有材料开始。`追踪/连续性.md`、`前情提要.md`、`文风.md`、`灵感.md`、`审校.md`、`节奏.md` 自动生成。用工具或对应面板更新，不直接改这些文件或追踪 JSON。`追踪/上下文.md` 保留给作者填写。

## 写完一章必须结算（否则下一章会忘）
1. 记账（新增的伏笔/持有物/承诺/既定事实）：
   `ink_workspace action="track" workspace="novel" book="<书名>" chapter=N kind="foreshadow|possession|promise|fact" text="..."`，
   伏笔可加 `plan="第X章回收"`，持有物加 `owner=`/`item=`，承诺加 `maker=`/`to=`。
2. 收尾（本章回收/失去/兑现的条目）：`action="track" ... kind="foreshadow" id="F3" status="resolved"`。
3. 本章摘要（150–250 字，只写发生了什么，不写评价）：
   `ink_workspace action="summary" workspace="novel" book="<书名>" chapter=N title="章标题" text="..."`

## 文件读写
- 用 `ink_workspace`，传 `workspace="novel"`、当前目录名作为 `book`，`path` 示例如 `书名/正文/第001章.md`。全书使用连续章号。
- 新文件用 `action="write"` 和 `expected_revision=""`。修改前先 `read`，用返回的 `revision` 作为 `expected_revision`，`content` 传完整文本。遇到版本冲突先读最新稿、核对差异，不要去掉版本号强写。
- 全书改名先 `search`，再 `replace` 并指定 `book`、`glob="正文/*.md"` 和 `dry_run=true`。确认预览范围符合用户要求后才可执行实际替换。
- 参考素材在 `_reference/<书名>/`，用 workspace="reference" 读写。
- 正文发生变动时，非空旧稿归档到同目录的 `.versions/`，每篇保留最近 30 份。历史版本不能代替独立备份。
- 只改用户要求改的部分，不擅自重排目录或改文件名。

## 设定文件约定（约束与描述分离）
- 写 `设定/*.md` 时，把**不能违反的硬规则**单独成行，以 `⚠` 或 `硬约束` 开头。
- 这些行会被抽出来当最高优先级约束；其余描述只是背景，可以压缩。

## 风格
- 简体中文；保持既有文风与人物口吻；不写总结式旁白，不堆形容词。
