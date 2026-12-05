# Codex Startup Animation for Windows

为 Microsoft Store 版 ChatGPT / Codex 添加红瞳启动动画和应用内循环壁纸。开场默认显示「你好，leon」。动画约 14 秒，可按 Esc 跳过。项目由社区维护，需另行安装官方应用。

## 安装

1. 安装并至少打开一次 Microsoft Store 版 ChatGPT / Codex。
2. 在本仓库点击 **Code → Download ZIP**，解压到准备长期保留的目录。
3. 双击 **install.cmd**。安装器从仓库里的 C# 源码编译启动器，并接入桌面上的 **ChatGPT**。已有官方桌面快捷方式时，安装器会保存原链接并沿用图标。桌面没有该快捷方式时，安装器会创建一个。普通用户即可安装。
4. 从系统托盘完全退出 ChatGPT / Codex，再双击桌面的 **ChatGPT**。启动动画在冷启动时播放。应用已经运行时，双击会切回该窗口。

新版安装后只需使用桌面的 **ChatGPT**。升级时，安装器会清理本项目旧版创建的 **Codex Animation** 和 **Codex Image Settings**。进入应用后按 **Ctrl+Alt+B** 打开图片、文字和壁纸设置。侧栏底部的「启动动画」开关会记住你的选择，在下次启动时生效。壁纸默认显示强度为 42%，适配应用的深色和浅色主题。

## 素材和自定义

仓库附带红瞳头像、静态背景、动画背景、线稿数据和默认开场视频。图片设置支持 PNG、JPEG、WebP，背景还支持 GIF，单张上限为 80 MB。自定义图片或文字时，开场由应用实时绘制。设置保存在本机。

需要在浏览器里独立查看开场时，可打开 **index.html**。这是带播放控制条的独立预览入口。

## 兼容与移除

项目面向 Windows 10/11。需有官方应用携带的 Node.js，或在 PATH 安装支持原生 WebSocket 的 Node.js。当前版本已在 Windows 11 上测试。官方应用升级后，依赖具体窗口结构的优化会按版本自动回退。

动画入口是安装后桌面的 **ChatGPT**。开始菜单和任务栏上的原入口继续按官方方式启动。启动器通过 Windows 的 MSIX 接口打开应用，再用本机回环连接接入本次启动的进程。日志在 **%LOCALAPPDATA%\CodexStartupWindows\launcher.log**。

要停用时，双击 **restore.cmd**，然后从托盘完全退出应用。已有的 **ChatGPT** 桌面快捷方式会从备份恢复。安装器创建的 **ChatGPT** 快捷方式会移除。移动项目目录后，可重新运行 **install.cmd** 更新桌面快捷方式。

源代码和素材的来源及授权范围见 [来源说明](references.md)。
