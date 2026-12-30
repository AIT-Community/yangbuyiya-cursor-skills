# 本地工作台服务

单视频工作台默认从本机 4732 端口开始查找兼容服务，按工程注册独立地址。先阅读[工程、回改与导出约定](./video-review.md)。旧版单文件工作台仍可离线打开，旧版服务默认监听本机 4731 端口，承担原工程写入、在线重配音和 MP4 渲染。两者使用独立的工程格式。

## 开始前

- [入口和路由](./directory-structure.md) 确认调用方、请求和返回内容。
- [文件与持久化](./database-guidelines.md) 识别工程、构建产物和导出资源。
- [错误处理](./error-handling.md) 了解失败反馈和清理。
- [诊断信号](./logging-guidelines.md) 区分连接、生成、下载和播放。

## 验收

按[服务与媒体验证](./quality-guidelines.md)核对输出。前端编辑和服务端渲染的共同约定见[跨层检查](../guides/cross-layer-thinking-guide.md)。
