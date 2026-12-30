# 工程坐标和时间

[checkProject](../../../workbench/template.html) 检查工程是否有动作和布局、宽高是否为正整数、时长和帧率是否为正有限数，然后尝试构建动作。动作内部约束由 [motion.js](../../../workbench/motion.js) 和运行库共同校验。

| 对象 | 时间约定 | 例子 |
| --- | --- | --- |
| 移动 move | start 为全片秒数，via 的 at 是相对本段的到达秒数 | 起始 2 秒，途经时间 0.31 秒，则全片 2.31 秒命中 |
| 拖拽 drag | at 是全片抓取时间，duration 是每一程时长，via 的 hold 是到点停留秒数 | 默认示例 23.6 秒开始，两程各 1.7 秒，停留 0.15 秒，27.15 秒松手 |
| 八字 figureEight | start 和 duration 控制完整盘旋 | origin 同时决定起点和回归点 |

布局名、坐标对和坐标对象由 resolvePoint 解析。普通移动的定时点必须在段内严格递增，留空时由路径算法分配。不要把拖拽数组第三项当作普通移动的到达时间。

[工作台轨迹测试](../../../tests/workbench-motion.test.mjs) 覆盖无效锚点、重复点、模式冲突和旧工程兼容。
