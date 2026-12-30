# 工作台验证

| 要确认的行为 | 现有验证依据 |
| --- | --- |
| 正向、倒放和绝对秒数采样一致 | [动作接入测试](../../../tests/workbench-motion.test.mjs) |
| 反向绘制、噪声、折返以及画外起终点 | [手绘测试](../../../tests/workbench-sketch.test.mjs) |
| 实际加点、拖动、撤销、非法输入回退、草稿恢复与下载内容 | [浏览器回归](../../../workbench/verify-route.mjs) |

运行 Node 测试使用 `node --test "tests/*.test.mjs"`。涉及编辑器源码时，先用 `node workbench/build.mjs` 更新单文件页面，再用 `node workbench/verify-route.mjs` 检查真实交互。该回归依赖内置示例的第二段 m1，使用独立浏览器配置。

检查一次路径修改时，同时核对起终点、持续时间、点击时间和途经点的实际坐标。只观察叠加的轨迹线，无法验证成片在对应帧是否命中。
