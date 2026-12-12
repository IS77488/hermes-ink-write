# 预留技能包（未注册）

这里放的是上游 oh-story-dsh 另外三个工作区的技能包，**当前不会被注册、也不会出现在技能列表里**：
`__init__.py` 的 `_register_skills()` 只遍历 `PACKS`，而 `PACKS` 只有 `oh-story`。

| 目录 | 对应工作区 | 技能数 |
|---|---|---|
| `short-drama/` | 短剧 | 12 |
| `novel-to-game/` | 互动游戏 | 5 |
| `video-recap/` | 视频解说 | 2 |

留着是为了以后接这三个工作区时不用再去找上游。接入时把它们从 `_reserved/` 移到 `skills/<pack>/`，
再按根目录 README 的「预留窗口」一节改四处即可。

来源：zenstory-ai/oh-story-dsh（MIT，`b920a75afe`）。未做任何改动，原样保留。
