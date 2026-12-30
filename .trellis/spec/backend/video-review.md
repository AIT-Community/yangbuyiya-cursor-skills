# 单视频工作台 · 工程格式 1 与运行库 1、2、3

## 1. 适用范围

更改 `scripts/video-review.mjs`、`workbench/review/`、分镜、标注、素材或版本结构时先核对此约定。旧版 4731 和单文件页面有独立的工程格式。使用同一份鼠标运行库，保留两个入口及各自的数据。

## 2. 调用入口

- 在用户项目目录执行 `node <Skill>/scripts/video-review.mjs new <视频名> [--source <video.json> | --studio] [--root <父目录>]`，接收实际工程路径。默认目录是 `videos/`，重名时另建。省略源文件创建折光演示，`--studio` 单独选择《周末出走》及独立音轨。
- `check <工程>` 输出 `{projectId,version,ok,errors,warnings}`。检查失败返回非零。`open <工程> [更多工程...] [--port 4732]` 输出每个工程独立的回环地址。复用服务前比对 `GET /review-build`，仅由本地 CLI 注册目录。省略端口时从 4732 到 4742 寻找兼容服务或空位，显式端口冲突报错。
- `pending [工程] [--root <父目录>] [--project <ID>] [--batch <ID>]` 查待办。`claim <工程> <意见ID> [--retry]` 取得尝试及基线。`diff <工程> <意见ID> <候选.json>` 仅列实际路径。`result|fail <工程> <意见ID> <结果.json>` 发布一次尝试。使用示例见[回改指南](../../../references/workbench-review.md)。
- `export <工程> mp4|html|png|srt|json|wav` 只取已确认版，PNG 取首帧。UI 的 PNG 使用播放头，预览稿须显式选择。
- 浏览器以返回的工程地址为基准，GET `state`、`events`、`runtime`、`engine/<文件名>`、`version?n=`、`preview?id=&round=`、`shot?id=&round=&kind=`、`media?id=`、`job?id=`。POST `action`、`export`、`voice`、`music`、`upgrade`、`relink` 和 `replace` 必须同源并使用 JSON。状态更新事件只提示重新取数。
- `migrate` 在新目录导入受支持的旧场景和显式提供的草稿。`upgrade`、`relink` 先检查，再显式传 `--apply`。升级只生成副本。修复按摘要匹配，替换不同内容须另行确认、生成新素材并进草稿。`voice` 传完整台词和可选行索引，返回试听方案。安装与预构建命令见[安装说明](../../../references/review-install.md)。

## 3. 数据与提交约定

- `project.json` 是唯一发布入口。检查 `format=cursor-review`、`schemaVersion=1`、`engineVersion` 和工程 `id`。已确认内容在 `versions/v<版本>-<UUID>/video.json`。核对快照摘要，先持久化下级文件，最后原子替换索引。跨进程写入经 `store-io.mjs` 的 `transaction` 串行化。
- 新工程使用引擎 3，工程内的 `runtime/manifest.json` 声明 api 1 及 full、cursor 或 draw。运行时还须比对脚本。旧引擎 1 保留播放、标注及已有标题草稿的保存能力。升级后按所选版本解析运行库，历史恢复先检查对应脚本。仅 full 能替换素材、生成配音。CLI 的历史基线也要校验。引擎 2 原脚本为 `player-v2.js`，按版本摘要匹配。`fallback` 解析未显式声明运行库的历史，`previousPlayers` 保护多代副本。普通三代工程先载入 `hands.js` 后载入 `player.js`，旧画面保留旧路由。通过 `runtimeInfo(root, video)` 确认版本、编辑范围和 `studio`，不可根据当前主程序版本直接开放功能。
- `revision` 排序所有变化，`version` 只标识正式内容，`draftRevision` 保护并发草稿。前端 action 发送 `{type,projectId,version,draftRevision,...}`。开放 edit、draft、save、submit、accept、reject、restore。edit 按当前草稿检查手调差异，draft 兼容未锁定标题改字。提交意见前保存草稿并在一次事务内固定基线。
- 未提交意见的 IndexedDB 键由完整目录与工程 ID 组成。`submit` 可选 `directive`（字符串，最长 4000，去除首尾空白，按本批写入，不能覆盖逐条原话）。提交 `requests[]` 需有 `prompt`、`anchor` 和 `shots`。时间按帧采样，包含 `sceneId,frame,time,localTime`。可叠加 `elementId,actionId,rect,range`，坐标为原画幅像素，区间为秒。保存干净原帧、示意图和可选局部 PNG。历史证据在 `annotations/<批次>/<意见>/round-<轮次>/`，追加时传原 id 与 round。
- 处理结果包含 `projectId,batch,round,attempt`，成功增加 `summary,paths,video`，失败传 `error`。关联组另传 `group` 和其他成员的 `attempts`。每份候选从本轮 baseline 独立生成。按 ID 求实际差异，自定义组件及无 ID 数组按整体处理。审核发送 `id,round,attempt`，有依赖的发送全组。冲突采用 `resolve=local|candidate`。
- 导出传 `{projectId,version,format,time}`，仅显式预览增加 `id,round,attempt`。返回附件并在工程 exports 保留副本。取所选快照，按白名单生成播放器数据。只使用项目中与随包版本逐字节相同的脚本。媒体程序可用 `CHROME_PATH`、`FFMPEG_PATH`、`FFPROBE_PATH` 指定。

### 三代动效与声音

- `cursor.gesture`、`motions[].gesture` 支持 auto、classic、arrow、point、open、half、fist、pinch、direct、pen。单段优先。既有箭头与抓手走原主题。手势采用绝对秒数，跳转不得积累姿态。普通工程不主动改变原有点击或轨迹。
- `scene.groups[]` 只有 id、name、members 和可选 locked。同一分镜内每组至少两个不同成员。成员只能有一个直接父组，不能成环。锁定父组或成员会保护层级、绑定与子项，解锁需独立手势。
- `drag.target` 可引用组或单元素。`grip` 为归一化的两个坐标。移动、拖入、拖出、甩出、丢弃、吸附分别为 move、enter、exit、throw、discard、snap。精准、弹性、悬挂分别为 rigid、elastic、swing。吸附或丢弃目标 `landing` 必须在同镜可见且不是自身成员。普通移动省略 effect 时仍有 0.25 秒释放保护。
- `scene.transition` 写在前镜，类型 slide、reveal、card、throw、cover、shared。相邻分镜围绕同一边界平分 duration，至少两帧。拒绝交叠、越界、覆盖点击或拖拽及松手尾段。界面还为按压反馈预留时间。共享转场的 source 和 target 通过 `sharedElements` 核对实际可见叶子，包含组合离场与透明度关键帧。字幕、指针与名牌最后只绘一次。录屏按使用区间采样，遮挡在合成前应用。独立 HTML 仅对涉及的录屏帧固化转场合成，独立源帧槽置空，不能拆出被盖住的原始像素。
- 三代独立音轨保留 `audio`、`audioClip`、`click.sound`。配音和点击音量 `audioVolume`、`effectsVolume` 默认 1。音乐 `music={asset,start,end,inPoint?,volume?,fadeIn?,fadeOut?,duck?}` 引用独立音频素材。增益取 0 到 1，音乐默认 0.6。入点缺省为 0。局部重配时也要先将 `audioClip.inPoint` 的缺省值补为 0 再计算样本区间，防止复制到空缓冲后只剩重配的那一句。淡化不可重叠。启用 duck 且旁白未静音时，`runtime/mix.mjs` 对字幕与配音交集做平滑 55% 避让，预览、WAV、MP4、HTML 采用同一时间函数。
- `POST music` 传 `{projectId,version,draftRevision,file:{name,data}}`，data 是裸 base64。仅支持当前完整三代工程。校验前置版本和单条音轨，转成至多片长的本地 PCM 副本，以摘要命名。返回 `{video}`，再经普通 edit 写草稿。不得将来源文件名拼到落盘路径。移除、撤销不删除已有版本的声音文件。

## 4. 错误与保护

| 条件 | 行为 |
| --- | --- |
| 目录已换成另一工程、来源不匹配、未知格式 | 拒绝原链接读写。检查根路径、文件类型及注册 ID。禁用旧链接读取图片和结果 |
| 名称或批次不唯一、收到迟到尝试、差异不符 | 不发布。核对身份、轮次、尝试和授权范围，必要时重新领取 |
| 项目锁占用、手动更新、候选不完整 | 重试或刷新。保留原内容，不能跳过冲突或把不完整结果显示为可接受 |
| 稳定对象缺失、重复、同 ID 变型、绑定不可达 | 阻断不可靠的写入，保留原始截图。禁止按相同显示名称猜测 |
| 素材丢失、摘要变化、画面需裁切或遮挡 | 提示恢复或预处理。HTML 不能证明图片完整可见时拒绝打包。失败不发布半成品 |
| 音乐源过短、导入失败、混音导出无声音来源 | 明确报错，保留现有片段与文件。WAV 只导出所选版本混音，静音轨不能漏音。 |
| 工程请求出错 | 地址或来源不允许时返回 404，业务错误返回 400 和 `{error}`，写入占用、存储故障或版本变化附 `preserveEdit: true`。前端按原版本保留手调。CLI 非零退出 |

## 5. 示例

- 常规场景用 `node scripts/video-review.mjs check <工程>` 验证工程。使用 `open` 返回的专属地址，不能靠目录名区分同名工程。
- 可合并的修改包括用户改标题文字、候选改字号。接受字号后保留本地文字。正式内容已等于候选时只记录审核。
- 同字段发生冲突时展示基线、本地、候选三个值，用户决定。候选与历史画面均只读。
- 导出传 `background:true` 时独立任务冻结输入，按返回的任务 ID 查询和下载。录屏只采样所用画面，在打包前固化遮挡，音轨单独指定。拒绝无法确认可见范围的原图。独立 HTML 中的脚本及交付像素可读取。

## 6. 必测项

- 根目录执行 `node --test "tests/*.test.mjs"`。覆盖版本、并发、同名隔离、重试、绑定、完整性、媒体和旧版回归。
- `workbench/review/` 下执行 `npm ci`、`npm run build`、`npm run verify`。分发包含 dist。验证真实浏览器四类标注、提交、CLI 回改、逐条确认、冲突、历史、正式与预览导出、插入片头后定位和局部循环。可选 `REVIEW_SCREENSHOTS` 指向已有的截图目录。
- 三代增加 `tests/review-studio*.test.mjs` 与 `verify-studio*.mjs`。需覆盖手势热点与抓放、场景衔接、分组锁、时间轴、音轨与重新配音、旧版副本、批次勾选和撤销。包内 `--studio` 创建示例后 `check` 应无错误或警告。
- 底层运行库改动还要运行 `node workbench/verify-route.mjs`。固定的旧工程需保留匹配版本，不能静默替换脚本。
- 开发验证使用支持直接导入 TS 的 Node 版本。本机 Windows 中文声线可设置 `REVIEW_LOCAL_VOICE=1` 复验试听。见[画布与时间约定](../frontend/visual-editing.md)。

## 7. 易错写法

按数组下标生成 `/scenes/0/elements/0/size` 会在插入片头后指向其他元素。应在核对用户意图后声明稳定路径，并由服务独立复算。例如首镜主标题仅改字号时使用

```js
const paths = ['/scenes/intro/elements/headline/size']
```

不能从当前播放状态推断过去帧的物件位置。逐次播放、直接跳到中间帧、往回拖进度应得到相同的几何状态。不能把 diff 输出原样当作授权。最终是否符合原话还需要查看原截图和实际画面。
