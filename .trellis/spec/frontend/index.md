# 工作台前端

新版 `workbench/review/src/` 使用 Vue 3、TypeScript 与 Vite。CanvasView 按工程像素绘制，Konva 单独承载选框。Timeline 发出秒数和区间，App 负责定位、播放、审核及版本切换。先阅读[单视频工作台约定](../backend/video-review.md)。开发时同步构建 dist，验收使用实际服务和临时工程。

新版手调、轨迹、配音、重试和导出一致性见[画布与时间约定](./visual-editing.md)。以下文档记录旧版单文件工作台。它使用原生 DOM 和两层 Canvas，核心编辑对象是动作段。

## 开始前

- [模块入口](./directory-structure.md) 区分模板、编辑器和播放器。
- [面板与画布](./component-guidelines.md) 说明选段、属性和画面之间的关系。
- [输入与播放事件](./hook-guidelines.md) 说明指针捕获、取消和时间推进。
- [工程状态](./state-management.md) 解释草稿、撤销和磁盘文件。
- [坐标与时间约定](./type-safety.md) 区分普通途经点和拖拽换向点。

## 验收

参见[前端验证](./quality-guidelines.md)。同一工程应能编辑、撤销、重开和导出，预览轨迹与播放器采样一致。涉及文件或媒体服务时，另读[本地服务](../backend/index.md)。
