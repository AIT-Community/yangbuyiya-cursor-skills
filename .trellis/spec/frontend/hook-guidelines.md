# 输入、预览与取消

[trajectory.js](../../../workbench/trajectory.js) 使用原生 Pointer Events。一次拖动对应一条历史记录。

1. 按下时先暂停播放，识别命中的手柄并记录指针 ID。进入手绘后，按下的含义改为开始笔画。
2. 移动时只生成临时工程并重新采样，或在辅助层绘制笔迹。避免每个移动事件都写入本地草稿。
3. 松开时调用 edit 一次性提交。Esc、pointercancel、丢失指针捕获由 stopEditing 恢复有效数据。短笔画保留原路径。

[template.html](../../../workbench/template.html) 的 tick 负责推进时间，seek 可直接跳帧。previewMotion 从选中动作开头播放，到动作结束、下一段开始和工程结束三者中最早的时刻停止。
