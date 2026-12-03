# 项目介绍

**TikClip** 是一个现代化的本地视频片段管理与播放器，提供类似 TikTok / 抖音的沉浸式短视频流播放体验，支持视频片段（Clip）打点标记、标签管理与随机无限流播放。支持 Web 端与 Tauri 桌面端双端运行。

## 技术栈

- **前端核心**：React 19 + TypeScript + Vite 8
- **3D 引擎**：Three.js (`three`)
- **UI 体系**：HeroUI v3 (`@heroui/react`) + Tailwind CSS v4 + Iconify 图标
- **路由与状态**：React Router v7 + Zustand v4
- **本地存储**：Dexie 4 (IndexedDB 本地持久化)
- **桌面端 (Tauri)**：Tauri v2 + Rust 后端（自定义 `stream://` 协议流式播放、目录变动监听 notify + 防抖通知）
- **国际化**：i18next + react-i18next

## 核心架构与模块划分

```
src/
├── app/                  # 应用入口与路由配置 (App.tsx, router.tsx)
├── pages/                # 核心页面 (ClipsPage 沉浸式流, VideosPage 视频库, VideoDetailPage 播放与切片, CoverflowPage 3D封面流)
├── components/           # UI 组件
│   ├── video/            # 视频播放器 (VideoPlayer)、控制器、进度条、悬停缩略图预览与 3D 卡片翻转封面/影片信息预览 (CoverFlipPreview, CoverFlipCardBack)
│   ├── clip/             # 片段 Feed 流容器 (ClipFeedContainer)、表单、列表与标签面板
│   ├── coverflow/        # 3D 封面流组件 (CoverflowCanvas, CoverflowNavbar, MovieInfoPanel, ControlButtons)
│   │   └── three/        # 3D 引擎内核 (coverflowScene 调度器, cardManager 卡片池, bookTransitionManager 动画过渡, bookCanvasGenerators 贴图生成, coverThemePalette 封面主题色提取与深浅适配)
│   ├── layout/           # 布局框架 (MainLayout, Sidebar, TitleBar)
│   ├── settings/         # 设置弹窗与分类模块 (SettingsModal, GeneralSettings, ThemePaletteSetting, SidebarTabsSetting, ClipsSettings, PlaybackSettings, CoverflowSettings, AboutSettings)
│   └── updater/          # 应用内更新弹窗 (UpdateModal)
├── services/             # 核心服务层
│   ├── fileSystem/       # 跨端文件系统适配器 (Web API / Tauri Plugin 双端抽象、scanUtils 增量比对与自身写入抑制)
│   ├── videoScanner.ts   # 本地视频/缩略图扫描
│   ├── thumbnail.ts      # 视频抽帧与缩略图生成/缓存
│   ├── progressThumbnailCache.ts # 进度条悬停预览离屏解码器跨周期保活与基于 videoId 的帧 LRU 缓存
│   └── shuffle.ts        # 智能随机流算法
├── stores/               # Zustand 状态 (playerStore, clipsFeedStore, appStore, settingsStore, updaterStore)
├── db/                   # Dexie 数据库定义与 CRUD (videos, clips, settings)
├── hooks/                # 业务 Hooks (useDirectory, useDirectoryWatcher, useGlobalShortcuts, useAutoUpdateCheck, useVerticalDragSort 等)
└── utils/                # 通用工具函数

src-tauri/                # Tauri 桌面端后端 (Rust)
├── src/stream.rs         # 自定义 stream:// HTTP Range 视频流处理协议
└── src/lib.rs            # 本地文件系统变动监听 (notify) 与 Tauri 插件/命令注册
```

## 关键业务机制与约定

1. **视频目录规范**：每个视频需存放在独立的子文件夹中，同目录下可选图片文件作为视频封面。
2. **跨端文件与流播放**：
   - Web 端通过 File System Access API 惰性获取 `File` 句柄引用，并在片段流容器层按 `videoId` 维护共享 LRU 媒体源缓存（复用单一 ObjectURL），避免重复查句柄与重复创建 Blob URL。
   - Tauri 端通过 Rust 自定义 `stream://` 协议支持 HTTP Range 分片读取，响应头携带 `Cache-Control: no-store` 禁止 WebView 将本地视频二次落盘至系统盘 HTTP 缓存，并直接复用 `File::open` 句柄查询元数据以减少重复系统调用。
   - 片段播放与预加载采用分级 `preload` 策略：非激活预载项及尚未完成起点 seek 的非零起点片段仅使用 `preload="metadata"`，避免从文件头浪费预读；相邻项采用短暂延迟预载；进度条悬停缩略图的离屏解码器支持跨控制栏显隐周期保活复用并以稳定 `videoId` 作为帧缓存键。
3. **数据流与协同**：
   - Dexie (IndexedDB) 负责视频元数据、片段数据和配置的持久化存储。扫描采用基于 `data.json`/封面/视频 `mtime` 与 `size` 的增量比对与差异化落库机制，未发生实质变更的视频与片段不重写数据库，消除 IndexedDB 写入放大。
   - Zustand 负责运行时的播放状态、当前播放流、设置与界面交互状态。
   - 桌面端通过 Rust 单线程尾防抖监听聚合受影响的一级子目录并派发 `app://fs-changed`，前端过滤应用自身写入回环后按变动子目录串行增量同步。
4. **视频元数据与持久化**：
   - 视频支持名称、类别（category）、演员（actor）、描述（description）与相关链接（links）的编辑。
   - 元数据同步持久化至视频对应子文件夹下的 `data.json` 并保存在 Dexie 中，目录重新扫描时能自动读取并恢复。
5. **多维度级联筛选与回退**：
   - 视频列表页（VideosPage）与片段流页（ClipsPage）各自独立维护筛选状态，互不干扰。
   - 支持多分类与多演员自适应切分：类别（category）与演员（actor）均支持常见分隔符（逗号、斜杠、顿号、分号与空格）切分与多重包含匹配。
   - 支持动态级联筛选：更改某一筛选条件后，页面内其他筛选器的下拉候选列表自适应同步缩小更新。
   - 支持无匹配自动回退：当筛选条件变动导致其他筛选器已选值在新候选集中不存在时，自动重置回退至默认项（全部）。
6. **3D 封面流（Coverflow）交互体系**：
   - 提供「正面」（0°）、「斜角」（56°）与「侧面」（90°）三重视图模式平滑切换；处于选中封面状态下切换视图模式时，自动平滑返回影片列表并呈现对应视图。
   - 列表滚动与交互采用鼠标滚轮与触控板横向双通道分流：鼠标滚轮保留原有惯性滑行体验，触控板横向滑动走按当前视图间距换算的直接位移驱动（复用系统原生惯性、自由停靠且与刷新率无关），统一 Pointer Events 并拦截列表拖拽松手误触。
   - 详情聚焦模式下具备屏幕可用空间自适应居中与体量补偿算法，窗口缩放时封面始终精准对齐右侧可用区域正中且保持比例饱满；左右切卡时退场封面（含地面倒影与连按切卡历史退场卡）随滑出距离平滑渐隐、入场封面柔和渐显。
   - 详情聚焦（Detail）模式下支持实体厚度封面翻开展开停留与 3D 实体光盘拟真交互：宽屏展开时双页平滑自适应居中防裁切，伴随自然物理缓动、书身 3D 迎合微姿、内页开合环境光遮蔽、光盘激光扫光与地面倒影平滑淡出/淡入；内页基于封面主题色自适应派生深浅配色板；窄屏展开时采用零初速柔和过冲曲线伴随手指抽出微自旋与脱边微浮，且支持任意时刻无跳变反向收合与悬停态无缝起飞播放。
   - 支持「循环滚动封面」开关偏好：开启后列表模式以统一视觉速度缓慢无缝循环滚动（封面数量较少时自动扩展视口外回绕周期，避免画面内闪现），鼠标悬浮在封面上时平滑暂停，移开后恢复滚动。
   - 支持「自定义封面比例」设置（高度、宽度、单封面宽度，默认 `537` / `800` / `379.5`，同步持久化至 `localStorage` 与 Dexie）：修改后实时驱动 3D 封面流的卡片几何尺寸、展开图切片与书本展开装配体比例，并同步生效于视频页封面列表（含单页封面模式）与封面 3D 翻转预览。
   - 渲染与动画管线性能优化：采用按需调度与静止自动休眠（Idle Sleep）替代全天候空转循环、列表/展开态视锥外卡片裁剪、静态书本几何体与程序化光盘贴图持久复用（配合 `initTexture` 预上传）、详情聚焦动画静止休眠后的分步空闲预热（优先预上传相邻卡片 GPU 纹理再单步预热展开贴图并缓存复用，交互唤醒即刻中止）、封面展开图直切与高度上限控制，以及列表滚动期间跳过非详情态 React 重渲染与详情弹窗按需挂载。
7. **片段流洗牌、随机影片模式与刷新重看机制**：
   - 采用单一批次确定性洗牌算法，当前轮次中已看过的片段/影片不重复出现，全部播放完后显示「已看完当前片段列表」提示卡片并支持一键刷新重看。
   - 设置弹窗「片段」标签页（`ClipsSettings`）提供「开启片段随机播放模式」开关（开启后片段流不再读取已编辑片段，而是直接从已有影片中随机挑选并从随机进度开始播放）与「计时器样式」。
   - 切换或修改筛选条件（类别、演员、标签）时，自动以新筛选集重新构建队列并重置已观看状态。
8. **设置弹窗响应式布局与侧边栏导航管理**：
   - 设置弹窗（`SettingsModal`）在宽屏（`>= sm`）下采用固定最大高度（`min(580px, 100%)`）的左右分栏布局，各设置页高度统一，窗口变矮时自适应缩小并在紧贴弹窗右边缘的滚动容器内滑动；在窄屏（`< sm`）下全屏展示并按一级分类菜单与二级详情页分层级导航（Tauri 桌面端自动避让顶部 `TitleBar`）。
   - 通用设置面板（`SidebarTabsSetting`）支持通过独立拖拽调整侧边栏导航顺序，并通过 HeroUI `Switch` 控制各标签页显示/隐藏（至少保留 1 个可见项，支持一键恢复默认）。
   - 标签顺序与隐藏列表分别同步持久化至 `localStorage` 与 Dexie (`settings` 表 `sidebarTabOrder`、`hiddenSidebarTabs` 键)。
   - 通用设置中的启动页选项仅展示当前可见的标签页并随排序同步更新；隐藏当前启动页或当前所在顶层页面时，自动回退/跳转至首个可见标签页。
9. **设置「关于」与应用内自动更新**：
   - 设置弹窗关于标签页（`AboutSettings`），展示应用 Logo、名称、当前版本号与 GitHub 仓库入口；桌面端额外提供手动检查更新入口与 Release 兜底跳转（Web 端隐藏检查更新选项）。
   - 桌面端基于 `tauri-plugin-updater` + `tauri-plugin-process` 接入 GitHub Releases `latest.json`（由 `.github/workflows/release.yml` 与 `tauri.conf.json` 的 `createUpdaterArtifacts` 自动构建签名并发布）。
   - 应用启动后通过 `useAutoUpdateCheck` 延迟 3 秒静默检查更新（之后每 4 小时定期复查）；检测到新版本时在桌面端 `TitleBar` 右上角显示更新按钮，点击打开 `UpdateModal` 查看更新说明并在应用内完成下载、安装与重启。
10. **多套浅色/深色主题色与全局联动**：

- 主题配色定义于 `src/utils/themes.ts` 与 `src/styles/themes.css`，分别持久化至 `localStorage` 与 Dexie（`lightTheme`、`darkTheme` 键），支持在「浅色 / 深色 / 跟随系统」外观模式下自动应用各自对应的主题色板。
- 主题切换通过 `useTheme` / `useResolvedTheme` 同步更新根节点语义属性（`data-light-theme`、`data-dark-theme`、`color-scheme`）与全套 HeroUI v3 语义变量（含 `--accent`、`--accent-soft`、`--surface-secondary`、`--overlay`、`--field-background`、`--segment` 等），并联动品牌图标（`BrandLogo` 内联 SVG）、桌面端原生窗口底色、3D Coverflow 场景背景色与盒体塑料边色，以及视频播放器主按钮、进度条、音量滑块、倒计时与倍速徽章等交互控件颜色。

# 注意事项

1. 禁止使用tailwind css的font-mono类名
2. 使用HeroUI构建页面前，仔细阅读相关组件的api，优先使用组件默认样式完成，功能需要时再添加tailwind类。
3. 实现功能或优化过程中，删除无用代码，保持代码精简。
4. 为方法添加注释，普通方法使用//单行注释，需要标注参数的方法则使用/** **/多行注释。
5. 引入新的iconfy lucide icon时，在.src/utils/icons.ts中注册图标。
6. 遵循 React 规范，严禁在组件渲染阶段（Render 阶段）直接读写 ref.current（避免出现 `Cannot access refs during render` 报错）。对 ref 的更新或访问应严格限定在 useEffect、useLayoutEffect 或事件处理函数（Event Handlers）中进行；若需在回调中获取最新状态，应优先将对应 state 作为依赖项引入或使用函数式更新，避免在顶层作用域进行无意义的 ref 状态同步代理。

> **注意**：修改核心功能、架构或新增重要功能后，请同步维护更新此文档。
