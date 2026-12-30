# 代码复用与分发

[运行库入口](../../../assets/cursor/index.js) 是可复制模块的边界。[复制脚本](../../../scripts/add-cursor.mjs) 只分发 assets/cursor，目标已有不同内容时先报告冲突。运行库不能依赖工作台元素、演示工程或服务端文件。

| 场景 | 已有实现 |
| --- | --- |
| 两点移动、多点定时、姿态 | [cursorMove](../../../assets/cursor/pointer.js) 选择经典、飞行和连续路径算法 |
| 单次抓取、连续换向和回摆 | [dragSwing](../../../assets/cursor/drag-swing.mjs) 同时给出手与物体的姿态 |
| 将笔画变为可编辑数据 | [sketchViaPoints](../../../workbench/sketch.js) 简化笔画，[轨迹编辑器](../../../workbench/trajectory.js) 提交到工程 |
| 绘制创作者档案 | [createScene](../../../workbench/scene.js) 负责卡片、字幕和演示内容 |

检查复用边界时，可看 [cursor.test.mjs](../../../tests/cursor.test.mjs) 的独立复制和保留本地编辑用例。

## 创意指导与安装包

将可自由改写的镜头构思放到[创意导演指南](../../../references/cinematic-motion/director.md)下，按拍摄意图链接。明确区分工作台能直接编辑的动作与宿主自绘的镜头。验证时用题材不同的项目分别试读，并确认日常鼠标微调仍保留原时间和落点。

安装包使用[显式文件清单](../../../scripts/review-install.mjs)。新增参考文档时同步检查清单、相对链接和 `.gitattributes` 的换行规则。用 [review-install.test.mjs](../../../tests/review-install.test.mjs) 从离线发布目录核对入口和链接。
