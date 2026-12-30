# 单视频工作台与 Codex 回改

用户明确要求完整制作时，按约束自主交付。只有关键信息缺失或不同方向显著影响结果时才提问。用户要求“先讨论”“只看分镜”或“先做一个镜头”时，停在指定阶段。用户只想给已有代码加鼠标时，沿用[动效接入说明](usage.md)，无需创建新工程。

## 生成与交付

在用户项目目录运行以下 PowerShell 示例。将 `$S` 设置为这个 Skill 的实际安装目录。新建命令返回真实工程路径，重名时自动另建目录。指定其他父目录用 `--root`。

```powershell
$cli = Join-Path $S 'scripts/video-review.mjs'
$root = node $cli new '功能演示' --source './video.json'
node $cli check $root
node $cli export $root mp4
node $cli open $root
```

- 先按[分镜格式示例](../workbench/review/runtime/demo.json)准备 UTF-8 的 `video.json`。不传素材来源时创建折光示例。体验三代引擎可选 `node $cli new '周末出走' --studio`，示例会复制内置旁白、音乐和点击音效，支持离线播放。`--studio` 与 `--source` 互斥。交付用户视频时使用单独制作的分镜。
- 提供画幅、帧率、时长、按起始秒数排列的 `scenes`、字幕 `cues`、素材 `assets`。分镜和对象使用稳定且唯一的 ID。标题使用 `type: "title"`，按钮和卡片保留边界与锚点，`required` 列出承诺可编辑的元素 ID。参照示例制作独立指针、名牌、动作和点击，已知点击目标引用对象 ID。无指针的工程可省略 `cursor`。
- 素材放在源 JSON 旁的 `assets/` 或 `audio/` 中，用相对路径引用。支持静态图片、录屏、独立音轨与内置绘制组件。录屏元素指定 `asset`、`start`、`end` 和素材入点 `inPoint`，单位为秒。需要声音时另配 `audio`，可用 `audioClip` 指定裁剪区间和入点，录屏原声不会自动混入。
- 视频遮挡用元素内的像素矩形，如 `"mask":{"x":12,"y":24,"w":200,"h":40}`。固定该视频元素的宽高，对同一素材的重叠时间使用一致的遮挡。交付时只取所用片段，逐帧把遮挡写入像素。独立 HTML 要检查素材可见范围，录屏按帧嵌入。参与转场或绑定拖拽的录屏画面会按需合成，合成帧对应的录屏原始帧会从独立 HTML 中移除。文件可能较大。确认交付内容安全后可改用 MP4。遇到风险提示先核实并处理原素材，不能移除标记绕过检查。
- 检查 `check` 的退出状态、错误和警告。核对关键画面、可编辑对象与绑定，告知用户哪些内容只能标注。失败时先修正，不承诺未验证的交付。CLI 的 `export` 可选 `mp4`、`html`、`json`、`png`、`srt`，始终使用已确认版。分享待审效果请在工作台显式导出预览稿。
- `open` 启动或复用本地服务，可一次传多个工程目录。使用命令返回的各工程专属地址。保留启动服务的进程供用户审阅，不共享本地访问地址或工程内部文件。

## 手势、组合与转场

完整数据见[三代动效样片](../workbench/review/runtime/studio.json)。分镜、元素、组、指针、名牌、动作、点击和字幕使用各自稳定的唯一 ID。时间以秒为单位，画面坐标以工程像素为单位。先在相应分镜安排主要动作和点击，再给转场预留时间。

- **手势**　新版视频建议设置 `cursor.gesture = "auto"` 和 `cursor.express = "natural"`。只有点击、拖拽或转场明确传达意图时才切换手势，途经按钮不触发点击。动作的 `gesture` 覆盖全局。可选 `classic`、`auto`、`arrow`、`point`、`open`、`half`、`fist`、`pinch`、`direct` 和 `pen`。强度可选 `subtle`、`natural`、`lively`。已有工程未设置时沿用原有造型。带新抓点的拖拽默认智能切换。
- **组合**　将 `{"id":"ticket","name":"车票","members":["paper","art","route"]}` 放在当前分镜的 `groups` 里，原对象仍在 `elements`。成员可引用同镜内的组，需两个以上直接成员，每个成员只能有一个父组。保留子层的自身动画、绘制顺序和 ID。组锁会保护其成员和关联拖拽。
- **拖放**　`{"id":"take","type":"drag","at":2.2,"duration":1.2,"target":"ticket","grip":[0.23,0.19],"from":[760,218],"to":[872,280],"effect":"move","physics":"swing"}` 表示从票面左上部抓住整组。抓点相对外接框左上角，两个值均在 0 到 1 之间。除拖入外，实际抓取位置跟随目标的动画和运镜，`to` 指松手时的抓点。拖入的 `from` 在画外。换向点第三项为停留秒数，`duration` 是每一程的时间。多程要累计。
- **效果**　`physics` 可选 `rigid`、`elastic`、`swing`。普通放下、拖入、拖出、甩出、丢弃、吸附依次为 `move`、`enter`、`exit`、`throw`、`discard`、`snap`。甩出可设 `flight` 为 `straight`、`arc` 或 `spin`。吸附或丢弃可用 `landing` 指向同镜可见且独立的落点元素。为落地回弹预留时间，特别是甩出后留约 0.55 秒。当前一次拖动一个对象或一组，组内不计算相互碰撞。
- **转场**　在前一镜写 `"transition":{"type":"slide","direction":"left","duration":0.8,"guide":true}`。类型有 `slide`、`reveal`、`card`、`throw`、`cover` 和 `shared`，方向有 `left`、`right`、`up`、`down`。无鼠标时设 `guide:false`。共享元素需加 `source`、`target`，分别指向两侧可见的元素。前后分镜须相邻，转场各占一半且不侵占点击、拖拽、松手或另一转场。音频、字幕与视频总时长不变。
- **镜头**　分镜的 `camera` 支持 `x`、`y`、`zoom` 和 `keyframes`。例如 `"keyframes":{"zoom":[{"time":1,"value":1},{"time":2.5,"value":1.08}]}`。每个时间点使用全片绝对时间。缩放后平移，想锁住画面中的点时为水平和垂直坐标配套设置关键帧。完成后检查每次点击的第一帧和抓放的前后帧。

## 画布微调与配音

用户可按[工作台操作说明](../README.md#单视频工作台)直接改字、拖轨迹或添加名牌。操作前先看「工程检查」里的运行库能力。只开放鼠标编辑时，其他对象可标注。候选和历史画面只读，返回编辑后再手调。切换版本前先保存草稿。

- **动作与绑定**　普通动作的 `from`、`to` 可引用对象 ID，点击的 `target` 单独指定。调整动作后核对目标的相对锚点及首个反馈帧。手绘或切换预设会替换原路径细节。惯性拖拽请在动作面板改每程时间、换向点与停留，八字盘旋用中心和跨度手柄。
- **字幕与配音**　先设好字幕区间。让用户在「字幕与配音」里试听，核对保留的字幕和新的结束时间，再选「采用新配音和时序」。仅纠正字幕用「只改字幕」。本机声线需要 Windows 对应语音包和 FFmpeg。在线声线另需 Python、`edge-tts` 和网络，生成时会把所选解说词发送给 Edge 在线配音服务。仅在用户允许发送这些内容时使用。
- **保存与导出**　手调自动写入草稿，保存或提交意见时形成正式版。直接导出已确认版不包含草稿和待审候选。导出启动后使用固定版本，后续修改另行导出。独立 HTML 可离线播放，动画脚本、画面像素和音轨可读取。工程 JSON 用于保留分镜数据，迁移整套工程请同时保留目录里的原件、运行库与版本记录。

## 旁白、配乐和音效

让旁白、音乐、点击声使用独立音源，分别试听后核对混音。内置《周末出走》的音乐和点击来自 Sound 生成的原创素材，旁白由 Edge 晓晓合成。自制视频用自己的内容和适合这段分镜的声音。

- 主音轨 `audio` 和点击 `cursor.clicks[].sound` 引用 `assets` 中的音频 ID。独立音量 `audioVolume`、`effectsVolume` 取 0 到 1，默认 1。点击声跟随实际点击帧和可选 `soundOffset`。
- 三代工程支持 `music`。例如给 32 秒视频全程配乐，可设为 `{"asset":"music-id","start":0,"end":32,"inPoint":0,"volume":0.66,"fadeIn":0.03,"fadeOut":1.35,"duck":true}`。起止、素材入点与淡入淡出均使用秒。音乐长度需覆盖选取范围，两端淡化总时长不能超过片段。打开自动避让后，配音与字幕重叠时音乐会降至设定音量的 55%，在停顿处平滑回升。关闭旁白时取消避让。
- 在「字幕与配音」选择本地的单音轨 MP3、WAV、M4A、OGG、AAC 或 FLAC，最大 45 MB。工作台把从开头到片尾所需的部分解码为本地副本。原音乐和历史版本保留，修改可撤销。音乐短于视频时不会自动循环。轨道两端可裁剪，拖中段可移动。
- 面板中的三个音量会参与交付，底部喇叭只控制本次试听。独立播放用 HTML 的「有声播放」。`node $cli export $root wav` 输出仅含混音的 48 kHz 双声道 WAV，和 MP4、HTML 共用相同混音流程。没有音轨时提示缺少声音。
- 开工作台后可在返回地址末尾追加 `?time=2.7&tracks=1`、`?motion=carry-1&tracks=1` 或 `?mix=1&tracks=1`。动作 ID 以实际工程为准。按 M 标注，Ctrl 或 ⌘ 加滚轮围绕指针缩放时间轴，点倍率还原。

## 找到用户提交的意见

用户说“处理一下工作台里的修改意见”时，从当前对话已明确的工程开始。工作台只负责保存请求，用户发起后再处理。若没有路径，运行 `node $cli pending` 在当前项目的 `videos/` 中查找唯一待办，其他父目录可传 `--root`。同名或多批次不能唯一确定时，使用工作台「复制指令」里的路径、工程 ID 与批次，仍有歧义时请用户指定。

```powershell
node $cli pending $root --project $projectId --batch $batch
$claim = node $cli claim $root $id --project $projectId --batch $batch | ConvertFrom-Json
```

`$id` 是本次 `pending` 中选中的意见 ID。开始一条时才执行一次 `claim`。读取返回的原话、本批统一要求 `directive`（如有）、轮次、`anchor`、`requestFile`、`shots` 及 `baseline`。文件路径相对 `$root`。查看原图、带框图与可用的局部截图，结合稳定 ID 和分镜内时间定位。框内对象仅提供上下文。遇到歧义、锁定、缺失对象或无权修改的内容，说明原因，不能猜测执行。

如本条要求重配音，按基线字幕顺序为每条准备一段解说词。三段字幕只重配第一段的 `voice.json` 示例为 `{"voice":"local-zh-CN","rate":"+0%","lines":["第一段","第二段","第三段"],"only":0}`。省略 `only` 会重配全部。执行 `node $cli voice $root './voice.json' --base $claim.base`，核对返回的 `changes` 和试听音频，再将返回的 `video` 用于下文的候选核对。试听会在工程中生成独立音频文件，正式版本保持原状。若某段超出下一段起点或片尾，缩短解说词或提高语速后再试。

## 一条意见只提交一份独立候选

在工程管理目录之外准备本次尝试专用的临时文件。例如，用户只要求将折光示例首镜标题字号改为 110 时，在临时目录按下列步骤处理。每条独立意见都从自己的 `baseline` 开始，不能复制另一条未确认候选继续改。

```powershell
$video = $claim.baseline
$scene = $video.scenes | Where-Object id -eq 'intro'
$heading = $scene.elements | Where-Object id -eq 'headline'
$heading.size = 110
$video | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath './candidate.json' -Encoding utf8
node $cli diff $root $id './candidate.json'
```

本例的实际差异只能有 `/scenes/intro/elements/headline/size`。路径使用稳定 ID，不用数组下标。无 ID 的点集按整个属性声明，例如 `/cursor/motions/glide/via`。自定义组件按整个对象处理。检查差异与用户授权一致后，手动列出所有预期路径。发现无关修改先消除，不能照抄未核实的差异清单。

```powershell
$result = @{
  projectId = $claim.projectId
  batch = $claim.batch
  round = $claim.round
  attempt = $claim.attempt
  summary = '将首镜主标题字号改为 110'
  paths = @('/scenes/intro/elements/headline/size')
  video = $video
}
$result | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath './result.json' -Encoding utf8
node $cli result $root $id './result.json'
```

成功返回 `ready` 仅表示候选已发布。告知用户回到工作台对比与验收，不能替用户自动接受。已确认、退回或等待审核的意见不重复处理。

## 依赖、追加与失败恢复

- **依赖组。** 仅在修改无法独立应用时使用。同批次逐条 `claim`，从共同基线生成一份完整候选。在首条的结果中增加 `group`（所有成员 ID 数组，含首条）和 `attempts`（其余各成员 ID 到有效尝试编号的映射）。汇总整组差异与影响，执行一次 `result`。请用户整组验收或退回。
- **补充意见。** 沿用原 ID，按最新批次与轮次获取新 `claim`。结合 `rounds` 和可用的 `previous` 理解用户看到的效果。对本轮 `baseline` 提交最终希望保留的全部差异，不把上轮候选当成已确认版。
- **失败或中断。** 用含当前 `projectId`、`batch`、`round`、`attempt` 和具体 `error` 的 JSON 执行 `node $cli fail $root $id './failure.json'`。独立意见可继续。重开后核对状态，`processing` 可重复 `claim` 取回同一尝试。确认中断或失败后使用 `claim ... --retry` 获取新编号，旧结果不可复用。
- **保护工程。** 不直接编辑 `project.json`、版本快照、资源、运行库、标注记录和审核状态。不改写已有 ID 或擅自重排对象，不解除锁定。意见与手调冲突时，由用户对照原版、本地和候选后选择保留哪一项。历史恢复会建立新版本。

## 找回素材

从「工程检查」选择素材目录或指定原件，核对后点「恢复匹配原件」。选择的文件合计超过 45 MB 时可复制修复指令交给 Codex。先运行 `node $cli relink $root './备份素材'` 查看结果，核对后再加 `--apply`。仅恢复摘要唯一匹配的缺失原件，遇到多个匹配、同名内容不同或缺少摘要时先核对。

若要使用不同内容，在允许完整编辑的工程里先保存已有草稿，再对缺失项选「另选素材替换」，确认用作草稿。旧版本仍需对应原件。

## 旧工程与升级副本

- **旧版单文件工作台**　内置「创作者档案」布局可通过 `$copy = node $cli migrate './workbench/project.json' '档案副本'` 导入，再执行 `node $cli open $copy`。支持旧工程目录或导出的旧 JSON。浏览器草稿须先从原页面导出，明确要用该草稿时加 `--draft './草稿.json'`，磁盘原件仍归档保留。另用 `--audio './配音.mp3'` 明确选择录音。默认保留原松手效果，`--fix-release` 在副本中修正松手时刻。导入后可播放与标注，继续逐点编辑请用[原工作台](../workbench/index.html)。遇到未知定制或不匹配的场景脚本，保留原工程及运行库。
- **已有单视频工程**　一代可播放、标注和保存先前的标题草稿，二代保留原有编辑能力。手势扩展、组合和转场需要三代完整编辑模式。先保存已有草稿，处理完进行中及待确认的回改，再在「工程检查」点「对比升级效果」，核对后选「确认升级副本」。命令行先用 `node $cli upgrade $root` 预检，加 `--apply` 后在同级新建副本，保留历史、意见和原工程。旧版单视频分镜可在升级副本中微调。导入的「创作者档案」升级仅修正松手效果。
- **更新 Skill**　工具升级、回滚和依赖检查见[发布与维护](review-install.md)。工具更新不会自动改写独立工程。
