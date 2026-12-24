# TikClip

本地视频片段管理与播放器，支持 Web 端与 Tauri 桌面端双端运行。

## 技术栈

- **前端**：React 19 + TypeScript + Vite 8 + React Router v7 + Zustand v4
- **UI 与样式**：HeroUI v3 (`@heroui/react`) + Tailwind CSS v4 + Iconify (`@iconify-icons/lucide`)
- **3D / 存储 / 国际化**：Three.js (`three`) / Dexie 4 (IndexedDB) / i18next + react-i18next
- **桌面端**：Tauri v2 + Rust（自定义 `stream://` Range 流协议、`notify` 文件监听、`tauri-plugin-updater`）

## 常用命令

- `npm run dev` / `npm run tauri:dev`：启动 Web / 桌面端开发服务
- `npm run build`：执行 `tsc && vite build`（提交或完成改动前用于类型与构建校验）
- `npm run lint` / `npm run format:check`：ESLint / Prettier 检查

## 目录结构

```
src/
├── app/            # 入口与路由 (App.tsx, router.tsx)
├── pages/          # 顶层页面 (ClipsPage, VideosPage, VideoDetailPage, CoverflowPage)
├── components/     # UI 组件 (video/, clip/, coverflow/three/, layout/, settings/, updater/)
├── services/       # 核心服务 (fileSystem/ 双端抽象与递归扫描/指纹追踪/library.json 持久化, thumbnail, progressThumbnailCache, shuffle)
├── stores/         # Zustand 运行态状态 (playerStore, clipsFeedStore, appStore, settingsStore, updaterStore)
├── db/             # Dexie 表结构与 CRUD (videos, clips, settings)
├── hooks/          # 通用与业务 Hooks
├── i18n/           # 国际化配置与语言包 (locales/{zh,en,ja}.json)
├── styles/         # 主题样式变量 (themes.css)
├── types/          # 公共类型定义
└── utils/          # 工具函数（含 icons.ts 图标注册、themes.ts 主题配置）

src-tauri/src/
├── stream.rs       # 自定义 stream:// HTTP Range 视频流协议
└── lib.rs          # Rust 插件/命令注册与目录变动防抖监听
```

## 核心架构约束

1. **双端隔离与文件访问**：所有本地文件读写必须通过 `src/services/fileSystem/` 抽象层，不得在业务层散落平台分支；桌面端专属功能（`TitleBar`、文件监听、应用内更新）需在 Web 端安全降级或隐藏。
2. **目录与持久化契约**：
   - 支持根目录视频平铺、单/多视频子目录及多级嵌套目录混合扫描（`folderName` 为相对根目录的 POSIX 路径，根目录为 `""`）；封面优先匹配同名图片，仅非根目录的单视频独占子目录兜底匹配 `cover.*` 或首图。
   - 全库视频元数据、隐藏标记、片段与轻量文件指纹（头尾 64KB + 文件大小）集中原子持久化于根目录 `.tikclip/library.json`（含 `library.backup.json` 自动轮转备份）；文件重命名或跨目录移动时自动按指纹重绑并无损保留片段。
   - 扫描基于视频/封面的 `mtime` 与 `size` 做增量比对，无实质变更不重写 Dexie；写入 `.tikclip/library.json` 配合写入抑制窗口，避免触发桌面端 `app://fs-changed` 同步回环。
   - 持久化数据归 Dexie，运行态归 Zustand；影响首屏渲染的关键设置（如主题、侧边栏配置、封面比例）需同步双写 `localStorage` 与 Dexie。
3. **媒体流与性能红线**：
   - Web 端按 `videoId` 复用共享 LRU ObjectURL；Tauri 端 `stream://` 保持 `Cache-Control: no-store` 避免 WebView 二次缓存。
   - 片段流非激活预载项及未完成起点 seek 的非零起点片段保持 `preload="metadata"`，避免无效文件头预读。
   - 3D 封面流（`components/coverflow/three/`）采用按需渲染与静止自动休眠（Idle Sleep），禁止引入常驻空转 RAF，并避免列表滚动期间触发非详情态 React 重渲染。
4. **主题与国际化**：
   - 主题配色定义于 `src/utils/themes.ts` 与 `src/styles/themes.css`，通过 HeroUI v3 语义 CSS 变量全局联动（含播放器、3D 场景与原生窗口底色），新增 UI 优先使用语义变量而非硬编码色值。
   - 新增或修改面向用户的文案时，需同步更新 `src/i18n/locales/` 下的 `zh.json`、`en.json`、`ja.json`。

## 编码规范（必须遵守）

1. **禁止使用 Tailwind 的 `font-mono` 类名**。
2. **HeroUI v3 优先默认样式**：使用组件前先核对 HeroUI v3 API，优先用默认样式，确有必要再补充 Tailwind 类。
3. **保持代码精简**：实现功能或重构时同步删除无用代码与死分支。
4. **方法注释规范**：普通方法使用 `//` 单行注释；需要标注参数的方法使用 `/** ... */` 多行注释。
5. **图标注册**：引入新的 Iconify Lucide 图标时，必须在 `src/utils/icons.ts` 中注册。
6. **严格遵守 React 19 Ref 规则**：严禁在组件渲染阶段（Render）读写 `ref.current`（避免 `Cannot access refs during render`）；ref 访问限定在 `useEffect`、`useLayoutEffect` 或事件回调中，回调需读取最新状态时优先使用依赖项或函数式更新，避免无意义的 ref 同步代理。

> **维护原则**：仅在架构、目录结构、跨模块契约或编码规范发生变化时更新本文档，不记录具体功能细节或迭代流水账。
