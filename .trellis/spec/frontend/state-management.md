# 草稿、历史和工程来源

[template.html](../../../workbench/template.html) 将工程数据放在 CFG。buildMotion 派生采样器，validateMotion 派生质检结果。播放时刻、选中段、临时笔迹和对比基线不属于工程 JSON。

- edit 先保存快照。commit 重建轨迹、质检并刷新画面。无效的到达时间会恢复之前的工程。撤销栈最多保留 60 次修改。
- BASELINE 用于轨迹对比。点击「存为原始轨迹」只更新内存里的对比基线，不能代替工程文件备份。
- 启动时先取构建时内嵌的默认工程，loadLocal 再尝试恢复当前浏览器的有效草稿。旧版单文件工作台统一写入 `yangbuyiya-cursor-skills-workbench`。新键不存在时读取改名前的草稿并保留原件。
- 导入 JSON 会替换当前工程并更新对比基线。导出 JSON 会下载当前配置。调用服务保存又是另一条路径，详见[文件与持久化](../backend/database-guidelines.md)。

排查“修改没有出现”时，先区分当前浏览器草稿、磁盘工程和页面内嵌版本。现有页面没有外部版本监听或合并。
