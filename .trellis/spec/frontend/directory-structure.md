# 编辑器、运行库与生成文件

| 修改内容 | 从哪里看 |
| --- | --- |
| 工具栏、属性栏、时间轴、历史记录 | [template.html](../../../workbench/template.html) 的 renderInspector、renderTimeline 和 edit |
| 手柄、预设、途经点、手绘 | [trajectory.js](../../../workbench/trajectory.js) 和 [sketch.js](../../../workbench/sketch.js) |
| 解析工程、光标采样和质检 | [motion.js](../../../workbench/motion.js) 的 buildMotion 和 validateMotion |
| 画面、字幕、名牌和光标合成 | [scene.js](../../../workbench/scene.js) 的 createScene |
| 可复制到外部动画工程的动效 | [运行库入口](../../../assets/cursor/index.js) |

[build.mjs](../../../workbench/build.mjs) 把脚本及默认工程内联到 index.html，并从运行库生成 runtime.bundle.js。应修改上表对应的源文件，直接修改构建产物会在下次构建时丢失。

手绘识别属于编辑器。导出播放器只需要识别后的途经点和采样逻辑。
