# 本地工作台发布与维护

发布包是一份可以完整复制的目录。安装和编辑需要 Node.js 20 或以上版本，使用内置的本地服务和已经构建好的页面。接收独立 HTML 的人只需浏览器。

## 下载正式版

[下载 v1.0.0 预构建包](https://github.com/yangbuyiya/yangbuyiya-cursor-skills/releases/download/v1.0.0/yangbuyiya-cursor-skills-v1.0.0.zip)，解压后进入包含 `SKILL.md` 的目录，直接按下方[检查与安装](#检查与安装)操作。安装到 Codex 个人技能目录时，将示例目标换成 `"$HOME/.agents/skills/yangbuyiya-cursor-skills"`。

v1.0.0 是 Skill 的首个公开正式版，使用第三代动画引擎和第一版工程格式。如果本机已有版本号为 2.x 或 3.x 的内部测试包，安装器会拒绝降级。保留原安装，可以直接从解压目录运行样片，或另选一个新目录安装。原视频工程不需要转换。

## 从源码打包

从可信的仓库版本准备干净副本。开发者在 Skill 根目录执行以下命令。日常用户可直接使用预构建发布目录。

```sh
npm --prefix workbench/review ci
npm --prefix workbench/review run build
node scripts/review-install.mjs pack ../cursor-release --version 1.0.0
```

命令只打包清单内的 Skill、说明、运行库、工作台脚本、示例和前端产物。旧版可写的 `project.json` 和内嵌它的 `index.html` 必须与原始示例一致。检测到用户改稿会停止打包。开发依赖、工作区、旧导出和独立工程不会随包发布。发布目录必须是新路径。

`review-release.json` 包含工具版本、工程和引擎版本、依赖说明、文件列表及逐文件 SHA-256。文件摘要用于发现意外变动。获取发布包时仍需确认来源可信，安装检查会运行包中的程序。

正式版随包提供第三代播放器、手势库、一代和二代兼容播放器、`--studio` 样片、中文合成旁白、原创配乐和点击音效。想在安装后验证时，运行 `node scripts/video-review.mjs new "体验动效" --studio --root "<临时目录>"`，再对返回的目录执行 `check` 和 `open`。样片可直接播放，无需在线配音。新建时会复制所需的三份声音素材。本机配乐导入和混音 WAV 导出需要 FFmpeg 与 FFprobe。旧服务仍在运行时，省略端口会在 4732 到 4742 中寻找兼容服务或空闲端口。显式指定的端口冲突会返回错误。

## 检查与安装

如果已经安装过改名前的版本，请使用新的 `yangbuyiya-cursor-skills` 目录并行安装，确认工程可以打开后再决定是否卸载旧版。请勿直接重命名受管理的安装目录，安装器会按目录名查找版本记录。已保存的视频工程仍可用原路径打开。

在发布目录中运行。路径包含空格时加引号。以下相对路径可在 PowerShell 和常见 Unix Shell 使用。

```sh
node scripts/review-install.mjs doctor
node scripts/review-install.mjs install ../skills/yangbuyiya-cursor-skills
node scripts/review-install.mjs doctor ../skills/yangbuyiya-cursor-skills
```

安装位置必须是全新的专用目录。已有仓库副本或自定义 Skill 请保留原件，另选安装目录。工程、配音和导出应放在用户项目的 `videos/` 等独立位置。跨项目复用工具时，按[工作台说明](workbench-review.md)在相应的项目目录中调用安装后的 `scripts/video-review.mjs`。

| 检查结果 | 可用范围 |
| --- | --- |
| `workbench` | 本机服务和预构建页面齐全，可在浏览器打开工作台 |
| `mp4` | 找到 Chrome 或 Edge、FFmpeg 和 FFprobe。可用 `CHROME_PATH`、`FFMPEG_PATH`、`FFPROBE_PATH` 配置路径 |
| `onlineSpeech` | 找到 FFmpeg、Python 和 edge-tts。可用 `PYTHON_PATH` 指定解释器。实际在线合成另需网络和服务可达 |

缺少可选程序时仍可安装和编辑。Windows 本机配音另需可用的系统语音包。检查不会安装程序、联网或发送工程内容。

## 升级、回滚与卸载

先保存手调，等待渲染和配音结束，再退出本地服务。使用新版发布包在安装目录外执行操作。

```sh
node scripts/review-install.mjs upgrade ../skills/yangbuyiya-cursor-skills
node scripts/review-install.mjs rollback ../skills/yangbuyiya-cursor-skills
node scripts/review-install.mjs uninstall ../skills/yangbuyiya-cursor-skills
```

在开发目录调用安装或升级命令时，加 `--from ../cursor-release` 指定预构建包。升级需要更高的三段数字版本号。工具会检查旧版清单和文件，遇到运行中的新版服务、本地定制或额外文件会保留原件并提示处理。只有本工具管理的安装可原位切换。遇到用户改稿，应先另存并核实内容，或并行安装到新目录。

切换前会在同一文件系统的暂存目录创建示例工程、检查运行库、启动临时回环服务并请求页面、状态和脚本。失败时保留原安装。旧版本存放在安装位置旁的 `.<安装目录名>.review-control/`，`rollback` 可切回紧邻的前一个版本。工具更新不会升级任何独立工程的运行库。卸载仅移除清单核验通过的当前安装，保留独立工程及已归档的工具备份。
