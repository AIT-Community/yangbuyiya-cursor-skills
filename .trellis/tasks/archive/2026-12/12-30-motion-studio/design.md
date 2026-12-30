# 设计与修改边界

开发前，工作台仅有箭头和抓手，单对象 drag、分镜硬切，没有组合。时间轴未显示真实运镜及音频样本，批注需经过单独界面。行为归属如下。

- 新引擎位于 workbench/review/runtime/player.js 和单独的 hands.js。保留上版 player-v2.js 与 v1 原件。hands 在新播放器之前加载，并通过 globalThis.ReviewHands.sample(video,t,pose) 返回形态参数、.draw(ctx,pose,theme) 绘制（传入的 pose 已合并形态和 scale）。原 drawCursor 处理未扩展造型。运行库按绝对秒数采样，不改 assets/cursor/ 共享旧库。新手势自动触发仅在显式设置 cursor.gesture 或 m.gesture 或新式 grip 或 guide 时启用，旧动作像素不变。
- cursor.gesture 和 cursor.motions[i].gesture 取 auto、classic、arrow、point、open、half、fist、pinch、direct、pen。动作优先，classic 保留原样。cursor.express 取 subtle、natural、lively。自动参考 clicks 与拖拽时间，命中事件不变。转场引导的 pose.guideGrip 为 0–1 数字时用相应握紧度，0 表示张手。绘制不变更 pose。
- scene.groups 是可选 Array<{id,name,members:string[],locked?:boolean}>，同一场景内成员唯一，可递归，叶子仍在 scene.elements，保持原顺序和局部动画。对象到组映射由编辑器处理。ReviewPlayer.objects() 仍返回叶节点，新增 ReviewPlayer.groupBox(video,groupId,t) 返回屏幕包围框 {x,y,w,h}。未组合的旧对象行为不变。
- type=drag 延用原 start,duration,via，每程时长与 hold 不变。target 指叶或组 ID，新增 grip:[u,v] 范围 0~1；存在 grip 时以起始帧实际目标的矩形内相对抓点覆盖 from 作为起点。effect 取 move、enter、exit、throw、discard、snap，physics 取 rigid、elastic、swing，landing 取目标元素 ID（snap/discard 可选），flight 取 straight、arc、spin。enter 从 from 屏幕坐标拖到 to，exit 从 grip 拖到画外 to，其余按 grip 起拖到释放点 to，释放后可继续运动。不改动旧式 pin。拖动目标和手使用同一轨迹，保留子元素关键帧，删除效果不物理删除数据。未指名的效果使用 move、swing、spin。动作、点击可有 name。
- 分镜转场放在前一镜头的 scene.transition={type:'slide'|'reveal'|'card'|'throw'|'cover'|'shared', direction:'left'|'right'|'up'|'down', duration:number, guide:boolean, source?:string, target?:string}，跨前镜 end +- duration/2，必须首尾相邻。shared 指两侧叶元素 ID；转场两侧内容按有效帧夹取，处理视频及镜头，保护素材遮挡。字幕、点击、名牌和鼠标最上层单次绘制。仅 guide=true 时鼠标配合移动，过渡首尾接回原轨道。增加可选 ReviewPlayer.transitionAt(video,t) 返回当前有效转场或 undefined。手调在转场中不把变形后的坐标写回普通元素。急促动作缩短过渡，保护固定事件。
- App.vue 统一视图切换、草稿与预览、选择集、就地评论及批次。CanvasView/Inspector/elementEditing/pathEditing 负责命中与拖拽编辑。选择组用组 ID，子元素仍用叶 ID。App 传入 studio 布尔属性，表示当前引擎支持新编辑；播放器与旧服务能力不符时按版本降级。模型类型由集成方统一维护。Tracks/Timeline 及独立组件实现运镜、时间轴、事件和转场。保持已有测试交互入口可用。
- project/service/store/upgrade 管理运行库指纹、存档与历史路由。runtime/check、store-diff 约束分组、时间、锁定、目标和字段白名单。export 与分发清单同步，原工程和已交付文件不覆盖。批注保留现有本地 Codex 协作，无内置云服务。
- 旁白 video.audio 和点击 click.sound 保留，分别使用 audioVolume、effectsVolume（缺省 1）。可选 video.music = {asset:string,start:number,end:number,inPoint?:number,volume?:number,fadeIn?:number,fadeOut?:number,duck?:boolean}。音量均为 0~1，背景音默认 0.6，淡入淡出单位秒、默认 0，duck 默认 false，开启时按有声字幕与配音区间计算增益。提前 0.16 秒压低到 55%，0.42 秒回升，相邻短句合并处理。声音包络单一实现供预览和导出复用。music 与 audioClip 独立。前端仅在有音乐时新增一行，不改变旧工程的轨道数量。采用漂移修正，点击播放时从当前时间开始播。

## 交付与兼容

- 时间轴默认整片，TimeWindow 管理 2、4、8 倍放大。快捷键 M 启动批注，可在已放大的轨道上选区间。临时本机参考视频静音播放，退出时释放对象 URL。未提交意见和勾选状态保留在本机，不发送聊天消息。
- 背景音乐导入后使用独立的音频副本，按摘要保存，新增、撤销和替换均可回退。旧配音片段未设置入点时等同于从 0 秒开始。工作台提供混音 WAV，在导出的 HTML 和 MP4 中使用同一混音。浏览器媒体播放状态不能证明物理输出设备正在发声。
- 对录屏中落入转场或可能被遮挡的帧，仅嵌入处理后的合成结果。其他可安全交付的帧保留逐帧播放器。鼠标和字幕保留单次绘制，防止把审核内容或被覆盖的原件放进 HTML。
- 引擎 1、2 依照快照运行，用户明确升级时写入副本并保留历史。新运行库先按内容校验。服务复用前核对端口上的构建签名，已运行的其他版本继续服务原链接。
- 这次不引入账号、素材中心、自动接受、内置聊天机器人或多物体碰撞求解器。保留经典单文件和每个视频各自的工程。
