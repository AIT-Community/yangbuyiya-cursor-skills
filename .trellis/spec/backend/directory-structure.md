# 服务入口和路由

[server.mjs](../../../workbench/server.mjs) 由 Node 启动。根目录从脚本地址解析，工程与输出文件均相对于 workbench 目录。

| 请求 | 实际行为 |
| --- | --- |
| GET / 或 /index.html | 读取现有单文件页面 |
| GET /api/ping | 返回服务状态和浏览器名称 |
| POST /api/save | 接收整个工程并写入 project.json |
| POST /api/tts | generateTts 接收文本、音色和语速，返回音频路径及字幕 cues |
| POST /api/render | 接收工程或带 cfg 与 audio 的对象，渲染完毕后返回相对路径 |
| GET /exports/文件名 | 在导出目录内查找对应文件，以附件响应 |

[template.html](../../../workbench/template.html) 是当前调用方。导出 JSON、PNG、字幕和 HTML 在浏览器完成。定位渲染问题时先判断请求有没有进入服务。
