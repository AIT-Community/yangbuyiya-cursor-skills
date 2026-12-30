<p align="center">
  <img src="assets/logo.png" width="112" height="112" alt="蓝白鼠标指针中的播放键，身后拖着一段青绿色轨迹">
</p>

<h1 align="center">yangbuyiya-cursor-skills</h1>

<p align="center">
  <strong>让 Codex 做视频，你在画面上圈出想改的地方。</strong><br>
  鼠标动效 · 可视化工作台 · 本地审阅 · 离线交付
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#鼠标动效">鼠标动效</a> ·
  <a href="#单视频工作台">工作台</a> ·
  <a href="#安装">安装</a> ·
  <a href="references/workbench-guide.md">指南</a>
</p>

https://github.com/user-attachments/assets/1b8838be-e1fc-4468-b71c-134f027245bd

<p align="center">
  <strong>《纸上飞行·破界》</strong> · 84 秒 · 点击播放器的音量图标，听旁白和配乐<br>
  <a href="https://github.com/yangbuyiya/yangbuyiya-cursor-skills/releases/download/promo-paper-flight/paper-flight-breakout-1080p.mp4">下载 1080p 高清原片（MP4，约 169 MB）</a> · <a href="https://github.com/yangbuyiya/yangbuyiya-cursor-skills/releases/tag/promo-paper-flight">GitHub Releases</a>
</p>

**yangbuyiya-cursor-skills** 是一个用来制作产品演示、操作教程和动画短片的 Codex Skill。给它一段描述，让 Codex 安排分镜、指针动作和声音，再用浏览器打开可编辑的成片。

一个视频对应一个本地工程，多个视频共用同一套工具。想把鼠标挪开一点，直接拖轨迹。想换掉整段演示，框住画面写下要求，等 Codex 改完再左右对比。

## 快速开始

**在 Codex 当中输入下面信息即可快速安装**

```text
帮我下载这个skills
https://github.com/yangbuyiya/yangbuyiya-cursor-skills
```

也可以 [下载 v1.0.0 正式版 ZIP](https://github.com/yangbuyiya/yangbuyiya-cursor-skills/releases/download/v1.0.0/yangbuyiya-cursor-skills-v1.0.0.zip)，按[安装说明](#安装)手动安装。

**已经安装 Skill** 的用户可以直接把这段话发给 Codex。

> 用 $yangbuyiya-cursor-skills 做一段 15 秒的产品演示。鼠标从右侧入场，点一下「新建」，抓住卡片拖到「已完成」，最后拉开下一幕。加上中文旁白和字幕，做好后打开工作台，保留可编辑工程。

**想让 Codex 自己当导演？** 在目标项目里试试这句话。

> 用 $yangbuyiya-cursor-skills 先看这个项目，找出最值得拍的地方。风格、分镜、运镜和声音由你决定，做一支有视觉冲击力和电影质感的宣传片。让我看清产品实际能做什么，完成后给我成片和工作台地址。

[创意导演指南与动效提示词库](references/cinematic-motion/director.md) 提供多种拍法。比如《纸上飞行》把拖拽变成合力拉出纸鹤的表演。换成其他项目，Codex 会从产品自身的动作和结果重新构思。定制三维镜头可以在工作台标注，内部动作由 Codex 回到动画源文件修改。

**想先看效果？** 准备好 Node.js 20 或更高版本和浏览器，在仓库或解压后的发布包根目录执行这两行 PowerShell 命令。前端已构建好。

```powershell
$project = node scripts/video-review.mjs new "周末出走" --studio --root "$HOME/Videos"
node scripts/video-review.mjs open "$project"
```

打开终端输出的本机链接，保持终端运行。按 **空格** 播放完整的 32 秒样片，能听到七句中文旁白、配乐和点击声。工程保存在用户目录的 `Videos` 文件夹里，下次只需把已有工程目录传给 `open`。

| 在样片里试一试 | 操作 |
| --- | --- |
| **2.7 秒** · 拎起车票 | 选中「拎起整张票」，拖弯蓝色轨迹，看看票角怎么跟着手走。 |
| **5 秒** · 换个转场 | 点击前两个分镜之间的箭头，把平移换成拉幕，回放这一段。 |
| **12 秒** · 盖纪念章 | 选中拖拽动作，切换精准、弹性和悬挂，比较松手时的变化。 |

## 鼠标动效

指针会随动作切换手势。靠近车票时张开手，抓住票角时握紧，放下后松开。也可以为某个动作单独指定手势，或切回经典箭头和抓手。

![九种指针造型、从接近到松开的七个动作，以及四套主题配色](assets/cursor-all.png)

| 点击反馈 | 悬挂拖拽 |
| :---: | :---: |
| ![指针按下开关，开关随点击切换](demos/click.gif) | ![抓手拖动文件夹，文件夹随移动摆动](demos/drag.gif) |
| **连续指向** | **跟随名牌** |
| ![指针依次指向不同位置](demos/point.gif) | ![名牌跟随指针移动并保持文字水平](demos/tag.gif) |

已有 Canvas、SVG、React、Remotion 或 Three.js 动画，也可以[单独接入鼠标动效](references/usage.md)。指针绘制在视频里，不会移动系统鼠标。

## 单视频工作台

[![《周末出走》工作台实录。蓝色指针点击领取车票，握住票角拖起整张票，再拉开下一幕。](demos/workbench.gif)](demos/workbench.png)

<p align="center"><sub>内置样片《周末出走》开场实录 · 动图无声 · 点击查看高清截图</sub></p>

### 圈选画面，让 Codex 修改

> 把票面靠左一点，手势别动。

| ① 选中对象或框出区域 | ② 在同一时刻对比两个版本 |
| :---: | :---: |
| [![在车票上框选，写下修改意见并自动附帧](demos/annotate.png)](demos/annotate.png) | [![左右对比原版和候选版，逐条确认改动](demos/compare.png)](demos/compare.png) |

1. 按 **M**，点选对象、框选区域或在时间轴选一段。写下意见，按 **Ctrl + Enter** 保存。工作台会附上时间和截图。
2. 在「修改意见」里勾选本批条目，提交到本地。点击「复制本批指令」，**粘贴到 Codex** 开始处理。
3. 回到工作台逐条对比，可以接受、退回或追加意见。只有你接受的候选改动才会进入正式版。

### 编辑运动轨迹

点画面里的指针，直接拖动蓝线绕开标题，双击加点，或手绘一条新路径。点「＋ 名牌」就能给指针加上名字。绑定按钮后，移动按钮也会带着点击落点走。

| 轨迹与抓点 | 场景转场 |
| :---: | :---: |
| [![调整票角的抓点和指针运动曲线](demos/trajectory.png)](demos/trajectory.png) | [![预览鼠标引导的分镜转场](demos/transition.png)](demos/transition.png) |
| **多轨时间轴** | **旁白与音乐** |
| [![放大时间轴，查看运镜曲线、动作点和音频波形](demos/timeline.png)](demos/timeline.png) | [![独立调节旁白、音乐和点击声，设置淡入淡出](demos/audio.png)](demos/audio.png) |

- **画布与图层**　双击改字，拖动缩放，锁定图层，给元素添加关键帧。组合后可以整组拖动，组内动画照常播放。
- **拖放与转场**　支持移动、拖入、拖出、甩出、丢弃和吸附。分镜之间可选平移、拉幕、卡片、甩出、覆盖或共享元素。
- **时间与声音**　放大时间轴对齐点击、运镜和字幕。旁白、音乐和点击声独立调节，配乐可以在说话时自动降低音量。只改字幕无需重录。

## 保存与交付

手调先进入草稿。点「保存」建立正式版本，恢复历史也会生成新版本。普通导出使用已确认的内容，想给别人看尚未接受的修改时，可单独导出预览稿。

| 想做什么 | 选择 |
| --- | --- |
| 发布视频或发给同事 | **MP4**，包含画面和混音 |
| 无需安装工作台，断网也能看 | **独立 HTML**，打开后点「有声播放」 |
| 单独检查声音、画面或字幕 | **WAV** 混音、**PNG** 当前帧、**SRT** 字幕 |
| 交换数据或继续制作 | **JSON** 用于交换数据。要保留素材、历史和可编辑内容，请备份整个工程目录 |

## 安装

下载 [yangbuyiya-cursor-skills-v1.0.0.zip](https://github.com/yangbuyiya/yangbuyiya-cursor-skills/releases/download/v1.0.0/yangbuyiya-cursor-skills-v1.0.0.zip) 并解压。打开含有 `SKILL.md` 的 `yangbuyiya-cursor-skills` 目录，在该目录的终端运行以下命令。需要 Node.js 20 或更高版本，无需运行 npm。

```sh
node scripts/review-install.mjs install "$HOME/.agents/skills/yangbuyiya-cursor-skills"
node scripts/review-install.mjs doctor "$HOME/.agents/skills/yangbuyiya-cursor-skills"
```

看到 `installed` 和 `workbench` 均为 `true`，即可在 Codex 中使用 `$yangbuyiya-cursor-skills`。已有同名目录时请保留原件。源码打包、测试版并行试用及升级步骤见[安装、升级与回滚](references/review-install.md)。

| 可选功能 | 需要准备 |
| --- | --- |
| 导出 MP4 | Chrome 或 Edge、FFmpeg、FFprobe |
| 导入配乐、导出混音 WAV | FFmpeg、FFprobe |
| 本机配音 | Windows 系统语音包、FFmpeg |
| 在线配音 | Python、`edge-tts`、FFmpeg 和网络。所选台词会发送到 Edge 在线语音服务 |

## 文档

- [工作台操作指南](references/workbench-guide.md) · 快捷键、画布、手势、声音和版本
- [Codex 制作与回改](references/workbench-review.md) · 分镜、意见批次、素材找回和旧工程迁移
- [动效接入示例](references/usage.md) · [运动路径 API](references/paths.md) · [Skill 说明](SKILL.md)

## 致谢

本项目基于 [守拙鼠标动效（Shouzhuo-Cursor-Skill）](https://github.com/Shouzhuo03/Shouzhuo-Cursor-Skill) 进行二次开发。感谢 [守拙Shouzhuo](https://github.com/Shouzhuo03) 开源鼠标动效代码和演示素材，让我们得以沿用原作中自然的微弧移动、点击回弹和惯性拖拽。

在此基础上，yangbuyiya-cursor-skills 加入了手势自动切换、组合拖拽和分镜转场，并提供可直接在画面上标注、交给 Codex 修改和逐条对比结果的视频工作台。

[MIT License](LICENSE) · © 2026 守拙Shouzhuo、yangbuyiya
