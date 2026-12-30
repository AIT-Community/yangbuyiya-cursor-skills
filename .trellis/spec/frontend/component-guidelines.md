# 面板和双层画布

[工作台模板](../../../workbench/template.html) 中，renderSegList 和 renderTimeline 用动作 ID 关联同一段，selectMotion 更新选中状态和播放位置。单独拖动播放头调用 seek，当前时刻正在播放的动作可能与右侧选中的动作不同。编辑对象以 selected 为准。

- renderInspector 按动作类型生成属性。普通移动由 [renderTrajectory](../../../workbench/trajectory.js) 绘制路径预设和途经点表。拖拽设置摆动、倾角及抓取偏移，八字动作设置中心和跨度。
- stage 由 [createScene](../../../workbench/scene.js) 绘制成片。overlay 放控制点、轨迹、对比线和手绘笔迹。导出当前帧 PNG 只取 stage。
- 浏览器中画框可缩放。toLogical 通过 overlay 的实际显示范围换算为工程坐标。直接保存屏幕坐标会使同一路径在不同窗口宽度下错位。
