# 代码复用与分发

[运行库入口](../../../assets/cursor/index.js) 是可复制模块的边界。[复制脚本](../../../scripts/add-cursor.mjs) 只分发 assets/cursor，目标已有不同内容时先报告冲突。运行库不能依赖工作台元素、演示工程或服务端文件。

| 场景 | 已有实现 |
| --- | --- |
| 两点移动、多点定时、姿态 | [cursorMove](../../../assets/cursor/pointer.js) 选择经典、飞行和连续路径算法 |
| 单次抓取、连续换向和回摆 | [dragSwing](../../../assets/cursor/drag-swing.mjs) 同时给出手与物体的姿态 |
| 将笔画变为可编辑数据 | [sketchViaPoints](../../../workbench/sketch.js) 简化笔画，[轨迹编辑器](../../../workbench/trajectory.js) 提交到工程 |
| 绘制创作者档案 | [createScene](../../../workbench/scene.js) 负责卡片、字幕和演示内容 |

检查复用边界时，可看 [cursor.test.mjs](../../../tests/cursor.test.mjs) 的独立复制和保留本地编辑用例。
