# 文件与持久化

本项目以文件和浏览器存储保存数据，未接入数据库。

| 数据 | 写入方 | 读取时机 |
| --- | --- | --- |
| [project.json](../../../workbench/project.json) | 服务的保存接口 | [build.mjs](../../../workbench/build.mjs) 构建时内联 |
| index.html、runtime.bundle.js | 构建脚本 | 浏览器打开页面、服务创建渲染页时 |
| 浏览器草稿 | 工作台 saveLocal | 启动时如果草稿通过校验，就恢复草稿 |
| exports/narration.mp3 | [generateTts](../../../workbench/server.mjs) | 后续 MP4 渲染默认使用 |
| exports/_render.html 与 MP4 文件 | renderMp4 | 浏览器逐帧渲染与成片下载 |

保存接口只写磁盘文件，刷新页面并不会直接读取该文件。重配音使用固定输出名，同一工作台目录内的多个工程会共用该音频。测试写入、配音或渲染时，使用独立副本可保留用户现有内容。
