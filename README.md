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
    <a href="#功能亮点">功能亮点</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#目录结构说明">目录结构</a> ·
    <a href="#常用快捷键">快捷键</a>
  </p>

  <br />
  <img src="./docs/images/clips-feed.png" alt="TikClip 沉浸式片段流" width="100%" />
</div>

<br />

## 为什么选择 TikClip？

硬盘里存了很多喜欢的影片、纪录片或素材，却总是懒得翻找、拉进度条？

**TikClip** 是一款面向本地视频收藏者的现代化播放器。你可以轻松标记每部视频的精彩片段，以「刷短视频」的方式随机重温高光瞬间；也可以在酷炫的 **3D 封面流** 中翻阅你的私人影碟架，让每一部本地收藏都更有仪式感。

---

## 功能亮点

### 1. 沉浸式随机片段流

- **像刷短视频一样重温本地收藏**：上下切换流畅衔接，单轮洗牌播放不重复，看完一整轮支持一键刷新重看。
- **多维度即时筛选**：按标签、类别、演员组合过滤，想看什么风格随切随看。
- **随机影片模式与双样式倒计时**：不想提前剪片段？在设置中开启「片段随机播放模式」，直接从整个视频库随机抽取影片并空降精彩进度；片段倒计时器支持「胶囊型」与「圆环形」两种磨砂样式自由切换。

---

### 2. 3D 封面流与实体光盘交互

- **经典 Coverflow 焕新回归**：支持「正面」「斜角」「侧面」三种 3D 陈列视角，支持触控板原生跟手滑动与缓慢循环展播，鼠标悬停即静静停驻。
- **开盒取碟的典藏仪式感**：点击封面聚焦详情，更可将 3D 碟盒 180° 翻开——内页自动识别封面主题色并自适应深浅配色，左侧展示典藏简介与「精选片段」目录，**点击片段即可直达片段流定向播放**；右侧呈现拟真 3D 实体光盘，点击即刻开播。
- **自定义封面比例**：支持在设置中自由调节封面高度、宽度与单封面宽度，适配不同封套尺寸并实时联动视频库。

<div align="center">
  <img src="./docs/images/coverflow.jpg" alt="TikClip 3D 封面流陈列视角" width="100%" />
  <br /><br />
  <img src="./docs/images/coverflow-disc.jpg" alt="TikClip 3D 封面展开主题色内页、精选片段与实体光盘" width="100%" />
</div>

---

### 3. 海报墙视频库与 3D 封面翻转卡片

- **清晰优雅的海报视图**：自动识别封面图，支持「完整封套」与「正面单页封面」自由切换并同步应用自定义封面比例，一眼总览全部收藏。
- **3D 封面翻转卡片预览**：点击封面放大按钮居中展开高清大图，**点击卡片即可 3D 翻转至背面**——卡片自动提取封面主题色配色，清晰展示简介、类别、演员、关联链接、时长与片段统计，支持一键开播或编辑详情。
- **丰富的影片信息整理**：支持编辑名称、类别、演员、简介与关联链接，支持关键词搜索、级联筛选与按片段数排序。

<div align="center">
  <img src="./docs/images/videos-library.jpg" alt="TikClip 本地视频库" width="100%" />
  <br /><br />
  <img src="./docs/images/cover-flip-card.jpg" alt="TikClip 视频封面 3D 翻转详情卡片" width="100%" />
</div>

---

### 4. 边看边标记，轻松收藏高光片段

- **高效打点体验**：播放时点击剪刀图标即可展开片段面板，一键同步当前播放时间并打上自定义标签。
- **细腻播放控制**：支持进度条悬停缩略图预览、长按方向键倍速快进、画面适应/填充模式切换（填充模式下可按住 `Ctrl` 拖拽画面位置）以及胶囊/圆环倒计时提示。

<div align="center">
  <img src="./docs/images/video-detail-clips.jpg" alt="TikClip 视频播放与片段打点" width="100%" />
</div>

---

### 5. 多套主题色与个性化定制

- **13 套浅色 / 深色主题色板**：除浅色 / 深色 / 跟随系统外，内置 **6 套浅色主题**（晴蓝、焦糖、青瓷、绯樱、烟紫、素白）与 **7 套深色主题**（星蓝、深海、琥珀、霓虹、墨翠、紫夜、曜黑），浅色与深色独立记忆，并全局联动品牌图标、播放器控件与 3D 封面流场景。
- **自由定制布局与三语界面**：内置简体中文、English、日本語界面，支持拖拽排序与显隐控制侧边栏导航，自由指定启动页。

<div align="center">
  <img src="./docs/images/theme-palettes.jpg" alt="TikClip 多套浅色与深色主题色板设置" width="100%" />
</div>

---

## 更多贴心设计

- **100% 本地与隐私安全**：无需注册登录，不上传任何视频或记录；你的元数据与片段标记会自动保存在视频目录的 `data.json` 中，迁移硬盘也能无损恢复。
- **桌面端 & 浏览器双端可用**：提供轻量原生桌面客户端（macOS / Windows），支持目录变动自动刷新与全局多媒体键控制，macOS 图标原生适配 Liquid Glass 与深色外观；也可直接在 Chrome / Edge 浏览器中打开使用。
- **应用内自动更新（桌面端）**：桌面客户端会自动检测新版本，支持在应用内查看更新日志、后台下载并一键重启完成升级。

---

## 快速开始

### 方式一：下载桌面客户端（推荐）

前往 [GitHub Releases](https://github.com/AlwaysExtraordinary/tik-clip/releases) 下载对应平台的安装包：

- **macOS**：支持 Apple Silicon 与 Intel（Universal 通用安装包）
- **Windows**：提供标准安装程序

安装并打开应用后，选择你的本地视频根目录即可开始浏览与播放。

### 方式二：在浏览器中本地运行

> Web 版基于浏览器本地文件访问能力，请使用 **Google Chrome** 或 **Microsoft Edge** 打开。

```bash
git clone https://github.com/AlwaysExtraordinary/tik-clip.git
cd tik-clip
npm install
npm run dev
```

启动后在浏览器中访问提示的地址，点击「选择文件夹」并授予访问权限即可使用。

---

## 目录结构说明

为准确识别每部视频对应的封面与片段数据，**请将每个视频单独存放在根目录下的独立子文件夹中**：

```text
我的视频库/
├── 极光之夜/
│   ├── movie.mp4          # 视频文件（支持 .mp4 / .webm / .mov / .m4v / .mkv）
│   ├── cover.jpg          # 可选：封面图片（优先识别 cover.*，支持 .jpg / .png / .webp / .avif）
│   └── data.json          # 自动生成：保存影片信息与已标记片段
├── 樱花列车/
│   ├── video.mp4
│   └── cover.png
└── 星际漫游/
    └── film.mov           # 未提供封面时，将自动截取视频画面作为缩略图
```

---

## 常用快捷键

| 按键                   | 功能                                       |
| :--------------------- | :----------------------------------------- |
| `Space`                | 播放 / 暂停                                |
| `↑` / `↓`              | 切换上一个 / 下一个片段                    |
| `←` / `→`              | 后退 / 快进 3 秒（配合 `Shift` 微调 1 秒） |
| 长按 `→`               | 倍速快进，松开恢复原速                     |
| `F`                    | 进入 / 退出全屏                            |
| `M`                    | 静音 / 取消静音                            |
| `Ctrl` + 鼠标拖拽      | 填充模式下自由拖动调整视频画面位置         |
| 物理多媒体键（桌面端） | 全局控制播放/暂停、上/下一条片段           |
