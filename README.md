# Codex Startup Animation for Windows

为 Microsoft Store 版 ChatGPT / Codex 添加红瞳启动动画和应用内循环壁纸。开场默认显示「你好，leon」。动画约 14 秒，可按 Esc 跳过。项目由社区维护，需另行安装官方应用。

## 安装

1. 安装并至少打开一次 Microsoft Store 版 ChatGPT / Codex。
2. 在本仓库点击 **Code → Download ZIP**，解压到准备长期保留的目录。
3. 双击 **install.cmd**。它使用 Windows 自带的 PowerShell 5.1，从仓库里的 C# 源码编译隐藏控制台的启动器，并创建两个桌面快捷方式。普通用户即可安装。
4. 从系统托盘完全退出 ChatGPT / Codex，再点击桌面的 **Codex Animation**。应用已打开时，快捷方式会切回该窗口。启动动画会在冷启动时播放。

| 桌面入口 | 用途 |
| --- | --- |
| **Codex Animation** | 打开官方应用并播放开场 |
| **Codex Image Settings** | 打开图片、问候词、字幕和壁纸强度设置 |

窗口内也可以按 **Ctrl+Alt+B** 打开设置。侧栏底部的「启动动画」开关会记住你的选择，在下次启动时生效。壁纸默认显示强度为 42%，适配应用的深色和浅色主题。

## 素材和自定义

仓库附带红瞳头像、静态背景、动画背景、线稿数据和默认开场视频。图片设置支持 PNG、JPEG、WebP，背景还支持 GIF，单张上限为 80 MB。自定义图片或文字时，开场由应用实时绘制。设置保存在本机。

需要在浏览器里独立查看开场时，可打开 **index.html**。这是带播放控制条的独立预览入口。

## 兼容与移除

项目面向 Windows 10/11。需有官方应用携带的 Node.js，或在 PATH 安装支持原生 WebSocket 的 Node.js。当前版本已在 Windows 11 上测试。官方应用升级后，依赖具体窗口结构的优化会按版本自动回退。

启动器通过 Windows 的 MSIX 接口启动官方应用，再用本机回环连接接入本次启动的进程。日志在 **%LOCALAPPDATA%\CodexStartupWindows\launcher.log**。要停用时，从托盘退出应用，再使用官方快捷方式重新启动。你也可以移除本项目创建的两个桌面快捷方式。移动项目目录后，可重新运行 **install.cmd** 更新快捷方式。

源代码和素材的来源及授权范围见 [来源说明](references.md)。
