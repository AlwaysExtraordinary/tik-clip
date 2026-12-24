<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./src/assets/svg/brand/tik-clip-white.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./src/assets/svg/brand/tik-clip.svg" />
    <img src="./src/assets/svg/brand/tik-clip.svg" alt="TikClip Logo" width="84" />
  </picture>

  <h1 style="margin-top:0.5rem;">TikClip</h1>

  <p><strong>把本地珍藏视频，刷出沉浸式短视频流与 3D 影碟墙体验</strong></p>

  <p>
    <a href="https://github.com/AlwaysExtraordinary/tik-clip/releases"><img src="https://img.shields.io/github/v/release/AlwaysExtraordinary/tik-clip?style=flat-square&color=18181b&label=Release" alt="Latest Release" /></a>
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Web-2563eb?style=flat-square" alt="Platform" />
    <img src="https://img.shields.io/badge/Language-%E4%B8%AD%E6%96%87%20%7C%20EN%20%7C%20%E6%97%A5%E6%9C%AC%E8%AA%9E-059669?style=flat-square" alt="Languages" />
    <img src="https://img.shields.io/badge/Privacy-100%25%20Local-7c3aed?style=flat-square" alt="100% Local" />
  </p>

  <p>
    <a href="#核心功能">核心功能</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#目录结构与数据管理">目录结构</a> ·
    <a href="#常用快捷键">快捷键</a>
  </p>

  <br />
  <img src="./docs/images/clips-feed.png" alt="TikClip 沉浸式片段流" width="100%" />
</div>

<br />

**TikClip** 是一款 100% 本地运行的视频片段管理与沉浸式播放器。支持像刷短视频一样随机重温标记好的高光片段，也能在 3D 封面流与海报墙中典藏翻阅本地影片，提供 macOS / Windows 桌面客户端与 Web 浏览器双端体验。

---

## 核心功能

### 1. 沉浸式随机片段流

- **单轮洗牌播放**：上下丝滑切换不重复，看完一轮一键刷新重洗。
- **多维即时筛选**：按标签、类别、演员组合过滤，精准重温想看的风格。
- **随机进度模式 & 双样式计时器**：无需提前打点也能从全库随机空降播放，倒计时支持「胶囊型 / 圆环形」磨砂样式切换。

---

### 2. 3D 封面流与实体光盘交互

- **三视角陈列与氛围背景**：支持「正面 / 斜角 / 侧面」三种 3D 视角与缓慢循环展播，内置「默认 / 流动极光 / 封面流光 / 点阵」四种背景风格，并支持顶部可搜索的演员筛选器。
- **180° 封面展开与实体光盘**：聚焦封面后可翻开 3D 碟盒，内页自动提取封面主题色并展示简介、可直达播放的「精选片段」目录以及拟真 3D 实体光盘。
- **高度可定制**：支持自定义封面比例并实时联动视频库，提供一键「模糊封面」保护隐私浏览。

<div align="center">
  <img src="./docs/images/coverflow.jpg" alt="TikClip 3D 封面流陈列视角" width="100%" />
  <br /><br />
  <img src="./docs/images/coverflow-disc.jpg" alt="TikClip 3D 封面展开主题色内页、精选片段与实体光盘" width="100%" />
</div>

---

### 3. 沉浸播放与高效片段编辑

- **沉浸观影细节**：支持「自动填充视频边缘」实时取色柔化画面黑边、丝滑的视频打开过渡动画、进度条悬停缩略图预览、长按快进与画面适应/填充拖拽。
- **顺手的打点体验**：点击剪刀图标展开可拖拽调宽的右侧片段面板（双击恢复默认），一键同步当前播放时间、编辑起止点并添加自定义标签。

<div align="center">
  <img src="./docs/images/clips-edit.png" alt="TikClip 沉浸式视频播放与片段编辑面板" width="100%" />
</div>

---

### 4. 视频库管理与个性化定制

- **海报墙与 3D 翻转详情卡**：支持「完整封套 / 正面单页」切换、模糊封面、关键词搜索、级联筛选与片段数排序；放大封面后点击即可 3D 翻转查看主题色背面元数据。
- **主题与布局定制**：内置 13 套浅色 / 深色主题色板、品牌 Logo 跟随主题色开关、可拖拽排序与显隐的侧边栏，以及简体中文 / English / 日本語三语界面。
- **桌面端增强**：支持本地目录变动自动增量同步、全局多媒体键控制、应用内自动检查更新，以及 macOS Liquid Glass 原生图标适配。

---

## 快速开始

### 方式一：下载桌面客户端（推荐）

前往 [GitHub Releases](https://github.com/AlwaysExtraordinary/tik-clip/releases) 下载安装包（支持 **macOS Universal** 与 **Windows**），打开后选择本地视频根目录即可使用。

### 方式二：浏览器本地运行

> 请使用支持本地文件访问 API 的 **Google Chrome** 或 **Microsoft Edge**。

```bash
git clone https://github.com/AlwaysExtraordinary/tik-clip.git
cd tik-clip
npm install
npm run dev
```

---

## 目录结构与数据管理

TikClip 支持 **根目录平铺、单/多视频子目录与多级嵌套目录混合扫描**，无需强制整理文件夹结构：

```text
我的视频库/
├── .tikclip/
│   ├── library.json           # 自动生成：集中保存全库影片信息、隐藏标记与片段数据
│   └── library.backup.json    # 自动轮转备份，防止意外损坏
├── 极光之夜.mp4                # 根目录平铺视频（支持 .mp4 / .webm / .mov / .m4v / .mkv）
├── 极光之夜.jpg                # 同名封面（支持 .jpg / .jpeg / .png / .webp / .avif）
├── 日系电影/                   # 多级嵌套目录或多视频子目录
│   ├── 江之电夏末.mp4
│   └── 江之电夏末-poster.png
└── 先斗町暮色/                 # 单视频独占子目录
    ├── movie.mp4
    └── cover.jpg              # 优先匹配同名图，单视频目录兜底识别 cover.* 或首图
```

- **100% 本地与无损迁移**：所有视频均在本地直读，不上传任何数据；通过轻量文件指纹追踪，视频重命名或跨目录移动后自动重绑，已标记的片段与元数据无损保留。

---

## 常用快捷键

| 按键                   | 功能                                       |
| :--------------------- | :----------------------------------------- |
| `Space`                | 播放 / 暂停                                |
| `↑` / `↓`              | 切换上一个 / 下一个片段                    |
| `←` / `→`              | 后退 / 快进 3 秒（配合 `Shift` 微调 1 秒） |
| 长按 `→`               | 倍速快进，松开恢复原速                     |
| `F` / `M`              | 切换全屏 / 静音                            |
| `Ctrl` + 鼠标拖拽      | 填充模式下自由拖动调整视频画面位置         |
| 物理多媒体键（桌面端） | 全局控制播放/暂停、上/下一条片段           |
