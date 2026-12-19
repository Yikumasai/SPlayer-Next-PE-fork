# Linux 歌词字体

在「外观设置 → 字体配置 → 歌词字体」中，播放页和歌词海报默认使用可用的微软雅黑粗体。手动指定的歌词字体和分语言字体优先。清空选择即可恢复默认。桌面歌词和灵动岛沿用各自的字体设置。

常规体文件名为 `msyh.ttf` 或 `msyh.ttc`，粗体为 `msyhbd.ttf` 或 `msyhbd.ttc`。可以只提供粗体。每个字重优先使用包内字体，同一目录优先使用 TTF。

- 使用支持此功能的 AppImage 或其他 Linux 安装包时，将字体放入 `~/.local/share/SPlayer-Next/lyric-fonts/` 后重启播放器。如设置了 `XDG_DATA_HOME`，请改用 `$XDG_DATA_HOME/SPlayer-Next/lyric-fonts/`。无需安装系统字体。
- 本地开发或打包时，将有嵌入授权的字体放入项目的 `resources/lyric-fonts/`。运行 `pnpm build:linux` 会将其打包。开发服务器只读取项目中的字体。

字体文件由 Git 忽略。只有在获得相应授权后才可分发含字体的构建产物。
