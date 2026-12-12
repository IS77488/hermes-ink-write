<!-- ink:agents v2 -->
# OH STORY 写作工作区

这个工作目录就是这本书的根目录。在这里工作时的默认约定：

## 技能
- 长篇续写/规划：先 `skill_view` 加载 `ink:story-long-write`，按它的流程做。
- 短篇：`ink:story-short-write`；拆文：`ink:story-long-analyze` / `ink:story-short-analyze`。
- 去 AI 味：`ink:story-deslop`；成稿审查：`ink:story-review`；导入旧稿：`ink:story-import`。
- 短剧/游戏/视频类任务：`ink:short-drama*`、`ink:novel-to-game`、`ink:video-recap`。

## 动笔前必读（顺序即优先级）
1. `追踪/连续性.md` —— 既定事实、未回收伏笔、未失去的持有物、未兑现的承诺。**「⚠ 既定事实」绝对不能违反，也不能省略。**
2. `追踪/前情提要.md` —— 卷摘要 + 最近 3 章摘要 + 上一章结尾原文（接语气用）。
3. `追踪/文风.md` —— 已提取的句式/用词/人物语言，照着写（有就必读）。
4. `追踪/灵感.md` —— 未用的点子，本章能塞就塞。
5. 本章细纲（`大纲/第NNN章细纲.md`）。
6. `追踪/上下文.md` —— 人写的方向性备注（旧文件，仍在用就继续读）。

> 前两份是自动生成的投影，**别手改**；要改就改 `追踪/连续性.json`，或用工具记账。

## 写完一章必须结算（否则下一章会忘）
1. 记账（新增的伏笔/持有物/承诺/既定事实）：
   `ink_workspace action="track" workspace="novel" book="<书名>" chapter=N kind="foreshadow|possession|promise|fact" text="..."`，
   伏笔可加 `plan="第X章回收"`，持有物加 `owner=`/`item=`，承诺加 `maker=`/`to=`。
2. 收尾（本章回收/失去/兑现的条目）：`action="track" ... kind="foreshadow" id="F3" status="resolved"`。
3. 本章摘要（150–250 字，只写发生了什么，不写评价）：
   `ink_workspace action="summary" workspace="novel" book="<书名>" chapter=N title="章标题" text="..."`

## 文件读写
- 结构化读写用 `ink_workspace` 工具（workspace="novel"），不要用通用 shell 命令改稿。
- 参考素材在 `_reference/<书名>/`，用 workspace="reference" 读写。
- 改 `正文/` 里的文件会自动归档旧版到 `正文/.versions/`，不用自己备份。
- 只改用户要求改的部分，不擅自重排目录或改文件名。

## 设定文件约定（约束与描述分离）
- 写 `设定/*.md` 时，把**不能违反的硬规则**单独成行，以 `⚠` 或 `硬约束` 开头。
- 这些行会被抽出来当最高优先级约束；其余描述只是背景，可以压缩。

## 风格
- 简体中文；保持既有文风与人物口吻；不写总结式旁白，不堆形容词。
