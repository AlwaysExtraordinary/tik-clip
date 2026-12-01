/**
 * @file config.ts
 * @description 3D Coverflow 视觉表现、物理阻尼、三维布局与动画配置中心
 * 集中统一管理倒影不透明度、边界弹簧弹性系数、惯性阻尼、相机视口、卡片体量尺寸及光盘展开飞行动画参数。
 */

/** 倒影与地面反光调节参数 */
export const REFLECTION_CONFIG = {
  opacityDark: 0.22, // 暗色主题下倒影不透明度 (0.15 ~ 0.28)
  opacityLight: 0.15, // 亮色主题下倒影不透明度 (0.10 ~ 0.20)
  blurRadius: 2, // 倒影磨砂模糊半径 (单位 px，0 为完全镜面)
  gap: 0.015, // 封面底边与倒影之间的微小空隙 (避免贴合重叠与 Z-fighting)
} as const;

/** 详情模式边界弹性回弹参数 (物理弹簧阻尼模型) */
export const BOUNCE_CONFIG = {
  stiffness: 0.05, // 弹簧劲度系数 (数值越大拉回越快)
  damping: 0.85, // 阻尼衰减系数 (0.75 ~ 0.88)
  impulse: 0.13, // 单次触碰边界施加的物理冲量大小
  maxVelocity: 0.22, // 冲量最大速度上限 (防多次快速点击突兀)
  maxOffset: 0.4, // 封面最大回弹位移限制幅度 (世界坐标)
  tiltRatio: 0.2, // 回弹时 Y 轴侧向微倾联动比例 (增强 3D 物理质感)
} as const;

/** 动画过渡与平滑插值速度 (Lerp Speed) */
export const LERP_CONFIG = {
  cardSpeed: 0.12, // 卡片位置、旋转与缩放插值速度 (0.08 ~ 0.18)
  cameraSpeed: 0.1, // 相机推拉镜头平滑插值速度 (0.06 ~ 0.15)
} as const;

/** 列表模式滚动与惯性物理参数 */
export const SCROLL_CONFIG = {
  sensitivity: 0.0012, // 滚轮连续滚动灵敏度
  dragFactor: 350, // 鼠标/触摸拖拽滚动阻尼系数 (数值越大拖拽位移越平缓)
  friction: 0.88, // 列表惯性滚动摩擦阻力 (数值越接近 1 滑行越远)
  followSpeed: 0.1, // 列表目标滚动位置的平滑追随速度
  trackpadWorldGain: 1.2, // 触控板横向直驱视觉位移增益 (1.0 为与原生横向滚动 1:1 像素对齐)
  trackpadCardSpeed: 0.55, // 触控板横向滑动期间卡片 X 轴高响应跟手系数 (60fps 基准)
  trackpadDirectWindowMs: 180, // 触控板直驱高响应保持窗口 (毫秒)
  trackpadAutoScrollCooldownMs: 220, // 触控板滑动结束后恢复循环自动滚动的冷却时间 (毫秒)
  autoScrollWorldSpeed: 0.75, // 循环滚动自动推进速度 (世界坐标单位/秒，各视图模式下视觉速度一致)
  autoScrollEaseOutRate: 5.0, // 鼠标悬停时自动滚动的缓出减速阻尼率 (值越小滑行停靠越柔和)
  autoScrollEaseInRate: 5.0, // 鼠标移开后自动滚动的缓入加速阻尼率
} as const;

/** 聚焦与详情模式滚轮切卡阈值 */
export const WHEEL_CONFIG = {
  stepThreshold: 50, // 滚轮累积滑动触发单张切卡的阻尼阈值
  stepCooldown: 180, // 滚轮切卡最小冷却时间 (毫秒，过滤惯性连跳)
  accumulatorResetTime: 300, // 滚轮静止重置累加器时间 (毫秒)
  gestureAxisResetTime: 120, // 触控板手势轴向锁重置静默时长 (毫秒)
  trackpadStepThreshold: 40, // 触控板横向单次切卡累加像素阈值
  trackpadGestureEndMs: 120, // 触控板惯性尾流结束判定静默时长 (毫秒)
  trackpadReTriggerCooldown: 140, // 触控板同向连续快扫二次触发最小冷却 (毫秒)
  trackpadReTriggerSpikeDelta: 12, // 触控板同向二次发力相对尾流最小速度增量 (px)
  trackpadReTriggerSpikeRatio: 2.2, // 触控板同向二次发力相对尾流谷值的放大倍率
  lineDeltaPixels: 33, // DOM_DELTA_LINE 单行换算像素基准
  pageDeltaPixels: 300, // DOM_DELTA_PAGE 单页换算像素基准
} as const;

/** 卡片模型基础尺寸与间距 */
export const CARD_CONFIG = {
  height: 4.2,
  width: 4.2 * (379.5 / 537), // 约 2.97
  depth: 4.2 * (41 / 537), // 约 0.32
  spacing: 2, // 默认基准间距
  spacingFront: 4.2 * (379.5 / 537) + 0.65, // 正面模式 (front, 0°) 间距 (约 3.62)
  spacingAngled: 2.0, // 斜角模式 (angled, 56°) 间距
  spacingVertical: 1.5, // 侧面模式 (vertical, 90°) 间距
} as const;

/** 相机与场景基础参数 */
export const CAMERA_CONFIG = {
  fov: 45, // 相机垂直视场角 (度)
  baseZ: 9.5, // 相机基准 Z 轴距离
} as const;

/** 主题配色 */
export const THEME_CONFIG = {
  bgColorDark: '#121214',
  bgColorLight: '#f3f4f6',
  plasticEdgeDark: '#1e293b',
  plasticEdgeLight: '#e2e8f0',
} as const;

/** 书本内页与实体光盘主题配色配置 (集中管理并归并同类色彩) */
export const BOOK_COLOR_CONFIG = {
  // 1. 书本衬纸底色与装饰线条
  pageBg: { dark: THEME_CONFIG.plasticEdgeDark, light: THEME_CONFIG.plasticEdgeLight }, // 衬纸底色 (联动 3D 书脊边框)
  border: { dark: 'rgba(255, 255, 255, 0.12)', light: 'rgba(0, 0, 0, 0.1)' }, // 双层几何装饰边框
  borderAccent: { dark: 'rgba(255, 255, 255, 0.22)', light: 'rgba(0, 0, 0, 0.15)' }, // 重点线条 (简介下划线/光盘外圈)
  borderFaint: { dark: 'rgba(255, 255, 255, 0.06)', light: 'rgba(0, 0, 0, 0.05)' }, // 微弱装饰线 (音轨同心光轨)
  highlight: { dark: 'rgba(255, 255, 255, 0.15)', light: 'rgba(255, 255, 255, 0.55)' }, // 凹槽/孔洞倒角高光边

  // 2. 文字排版配色 (标题、标签与正文)
  textPrimary: { dark: '#f8fafc', light: '#0f172a' }, // 主要文本 (影片大标题/简介标题)
  textSecondary: { dark: '#94a3b8', light: '#64748b' }, // 次要标签 (演员/类别)
  textBody: { dark: 'rgba(255, 255, 255, 0.78)', light: 'rgba(15, 23, 42, 0.78)' }, // 简介正文内容

  // 3. 模具托盘与凹槽底座 (同类凹槽底色与边框合并统一控制)
  recessBg: { dark: 'rgba(0, 0, 0, 0.18)', light: 'rgba(0, 0, 0, 0.05)' }, // 凹槽衬底 (托盘凹槽/手指缺口/左印记)
  recessBorder: { dark: 'rgba(0, 0, 0, 0.35)', light: 'rgba(0, 0, 0, 0.12)' }, // 凹槽边缘立体内阴影边框
  centerHole: { dark: '#0f172a', light: '#cbd5e1' }, // 托盘及光盘主轴透空中孔底色
  holeShadow: { dark: 'rgba(0, 0, 0, 0.45)', light: 'rgba(0, 0, 0, 0.18)' }, // 中孔内壁立体投影阴影
  spindleTeeth: { dark: THEME_CONFIG.plasticEdgeDark, light: '#94a3b8' }, // 托盘中心 4 枚卡齿

  // 4. 实体光盘材质与反光
  discRim: {
    darkInner: 'rgba(255, 255, 255, 0.08)', // 暗色外沿塑料内圈渐变色
    darkOuter: 'rgba(255, 255, 255, 0.16)', // 暗色外沿塑料外圈渐变色
    lightInner: 'rgba(255, 255, 255, 0.22)', // 亮色外沿塑料内圈渐变色
    lightOuter: 'rgba(255, 255, 255, 0.42)', // 亮色外沿塑料外圈渐变色
  },
  discHub: { dark: 'rgba(30, 41, 59, 0.94)', light: 'rgba(226, 232, 240, 0.94)' }, // 光盘中心透明亚克力夹持圈
  discMirrorRing: { dark: 'rgba(255, 255, 255, 0.22)', light: 'rgba(255, 255, 255, 0.6)' }, // 光盘中心金属压合环反光
  discFallback: {
    darkStart: '#334155', // 无封面暗色渐变内侧
    darkEnd: '#0f172a', // 无封面暗色渐变外侧
    lightStart: '#cbd5e1', // 无封面亮色渐变内侧
    lightEnd: '#94a3b8', // 无封面亮色渐变外侧
  },
  discShadow: [
    { stop: 0, color: 'rgba(0, 0, 0, 0.3)' }, // 投影中心最深阴影
    { stop: 0.45, color: 'rgba(0, 0, 0, 0.35)' }, // 投影中段过渡阴影
    { stop: 0.75, color: 'rgba(0, 0, 0, 0.1)' }, // 投影外圈弱阴影
    { stop: 1, color: 'rgba(0, 0, 0, 0)' }, // 投影边缘完全透明
  ],
} as const;

/**
 * 获取对应主题下的书本内页与光盘渲染配色
 * @param isDark 是否为暗色主题
 * @returns 对应主题下的颜色值映射对象
 */
export function getBookThemeColors(isDark: boolean) {
  const c = BOOK_COLOR_CONFIG;
  return {
    pageBg: isDark ? c.pageBg.dark : c.pageBg.light,
    border: isDark ? c.border.dark : c.border.light,
    borderAccent: isDark ? c.borderAccent.dark : c.borderAccent.light,
    borderFaint: isDark ? c.borderFaint.dark : c.borderFaint.light,
    highlight: isDark ? c.highlight.dark : c.highlight.light,
    textPrimary: isDark ? c.textPrimary.dark : c.textPrimary.light,
    textSecondary: isDark ? c.textSecondary.dark : c.textSecondary.light,
    textBody: isDark ? c.textBody.dark : c.textBody.light,
    recessBg: isDark ? c.recessBg.dark : c.recessBg.light,
    recessBorder: isDark ? c.recessBorder.dark : c.recessBorder.light,
    centerHole: isDark ? c.centerHole.dark : c.centerHole.light,
    holeShadow: isDark ? c.holeShadow.dark : c.holeShadow.light,
    spindleTeeth: isDark ? c.spindleTeeth.dark : c.spindleTeeth.light,
    discRimInner: isDark ? c.discRim.darkInner : c.discRim.lightInner,
    discRimOuter: isDark ? c.discRim.darkOuter : c.discRim.lightOuter,
    discHub: isDark ? c.discHub.dark : c.discHub.light,
    discMirrorRing: isDark ? c.discMirrorRing.dark : c.discMirrorRing.light,
    discFallbackStart: isDark ? c.discFallback.darkStart : c.discFallback.lightStart,
    discFallbackEnd: isDark ? c.discFallback.darkEnd : c.discFallback.lightEnd,
    discShadow: c.discShadow,
  };
}

/** 3D 播放过渡动画与实体光盘视觉调节参数 */
export const BOOK_ANIM_CONFIG = {
  thickness: 0.03, // 封面单板物理厚度
  colors: BOOK_COLOR_CONFIG, // 主题配色配置

  // 宽屏模式参数 (Wide Mode, >= @3xl: 768px, 左右布局)
  wide: {
    duration: 2050, // 翻开与光盘飞行动画总时长 (毫秒)
    openDuration: 740, // 单独展开停留时的封面翻开时长 (毫秒，轻盈舒展)
    closeDuration: 540, // 展开态收起合拢时长 (毫秒，干脆利落)
    coverOpenMaxAngle: -Math.PI, // 封面翻转展开弧度 -180° (-π)，双页完全对折展平
    coverOpenRatio: 0.36, // 直接播放时阶段 1 封面展开占比 (0.0 ~ 1.0)
    playOverlapRatio: 0.86, // 直接播放时封面翻开至该比例即顺势触发光盘起飞，消除中间停顿
    openPoseTiltY: 0.11, // 翻页中段书身迎合惯性的 Y 轴微偏航角 (弧度，约 6.3°)
    openPoseTiltX: -0.035, // 翻页中段书身微仰呼吸倾角 (弧度，约 -2°)
    openLiftZ: 0.14, // 翻页中段书身轻微前浮呼吸位移 (世界单位)
    openMaxViewportRatio: 0.82, // 展开双页在视口宽高中的最大占比（自动防裁切留白）
    insideClosedBrightness: 0.64, // 封面闭合夹角下内页的环境光遮蔽暗度系数 (0 ~ 1)
    discSheenSweepAngle: -0.62, // 翻页露出光盘时激光高光扫过的起始偏角 (弧度)
    discDetachRightOffset: 0.38, // 阶段 2 光盘向右脱离托盘的位移距离 (世界单位)
    discDetachLiftZ: 0.18, // 阶段 2 光盘脱离托盘拔起高度 (世界单位)
    discFlyoutScale: 1.55, // 光盘飞至视野中心时的放大倍率
    discFlyoutZOffset: 2.0, // 光盘飞向相机的 Z 轴推进位移 (世界单位)
    discSpinAngle: Math.PI * 2, // 旋转总弧度 (360 度一整圈)
    flightTiltX: 0.08, // 飞行中段 X 轴立体微俯仰倾角系数
    flightTiltY: 0.06, // 飞行中段 Y 轴立体微偏航倾角系数
  },

  // 窄屏模式参数 (Narrow Mode, < @3xl: 768px, 上下布局)
  narrow: {
    duration: 1850, // 窄屏飞碟滑出与飞行动画总时长 (毫秒)
    openDuration: 660, // 单独展开停留时的光盘滑出时长 (毫秒)
    closeDuration: 480, // 展开态收起回匣时长 (毫秒)
    slideOutRatio: 0.36, // 直接播放时阶段 A 沿 Y 轴向下滑出脱离封面占比 (0.0 ~ 1.0)
    exitMargin: 0.48, // 光碟滑离封面下沿时的额外安全间隙 (世界单位)
    slideSpinAngle: -0.52, // 光盘抽出时的自然微自旋弧度 (约 -30°，模拟手指顺势抽出)
    slideOvershoot: 0.048, // 展开停留时末端柔和惯性微过冲系数
    openedDiscLiftZ: 0.045, // 光盘完全滑出封面后轻微前浮至前景的 Z 轴高度
    openPoseTiltX: 0.045, // 光盘抽出时封面的轻微前倾呼应角 (弧度)
    xAlignRatio: 0.2, // 阶段 A 下滑过程中 X 轴向视野中心微对齐权重系数
    discFlyoutScale: 2.0, // 光盘飞至视野中心时的放大倍率
    discFlyoutZOffset: 2.0, // 光盘飞向相机的 Z 轴推进位移 (世界单位)
    discSpinAngle: Math.PI * 2, // 旋转总弧度 (360 度一整圈)
    flightTiltX: 0.08, // 飞行中段 X 轴立体微俯仰倾角系数
    flightTiltY: 0.04, // 飞行中段 Y 轴立体微偏航倾角系数
    edgeInertiaOffset: 0.085, // 光盘触碰/脱离封面边缘时封面的微小惯性位移幅度 (世界单位)
    openInertiaDuration: 380, // 展开时光盘向下滑到边缘时封面惯性位移与恢复时长 (毫秒)
    closeInertiaDuration: 300, // 收合时光盘向上滑接触边缘时封面惯性位移与恢复时长 (毫秒)
  },

  // 内页 Canvas 贴图尺寸与装饰边框参数 (双端通用)
  canvas: {
    width: 600, // 内页基础设计宽度 (px)
    height: 850, // 内页基础设计高度 (px)
    scale: 3, // 贴图高分辨率超采样倍率 (3x 超采样达到 1800x2550 超清分辨率，杜绝 3D 渲染模糊)
    borderOuterPadding: 30, // 双层装饰外边框边距 (px)
    borderInnerPadding: 38, // 双层装饰内边框边距 (px)
    borderLineWidth: 1.5, // 装饰边框线条粗细 (px)
  },

  // 实体光盘几何与视觉效果参数 (双端通用)
  disc: {
    centerY: 330, // 光盘垂直中心 Y 坐标 (px)
    outerRadius: 200, // 光盘外边缘半径 (px)
    recessOffset: 8, // 托盘塑料凹槽相较光盘外径的扩张边距 (px)
    holeRadius: 24, // 光盘中心透空圆孔半径 (px)
    hubRadius: 50, // 光盘透明亚克力夹持环外径 (px)
    mirrorRadius: 40, // 光盘中心金属反光压合圈半径 (px)
    sheenOpacity: 0.22, // 光盘微彩光反射强度 (0.0 ~ 1.0)
  },

  // 内页影片典藏排版文字位置与尺寸
  typography: {
    titleY: 600, // 影片标题中心 Y 坐标 (px)
    titleFontSize: 22, // 影片标题字号 (px)
    actorY: 635, // 演员标签 Y 坐标 (px)
    actorValueY: 656, // 演员正文 Y 坐标 (px)
    categoryY: 692, // 类别标签 Y 坐标 (px)
    categoryValueY: 713, // 类别正文 Y 坐标 (px)
    singleMetaY: 650, // 仅单项元数据时的标签 Y 坐标 (px)
    singleMetaValueY: 673, // 仅单项元数据时的正文 Y 坐标 (px)
    metaLabelFontSize: 13, // 演员/类别标签字号 (px)
    metaValueFontSize: 14, // 演员/类别正文字号 (px)
    metaFontSize: 14, // 演员/类别元数据字号 (px)
    descHeaderY: 600, // 左内页简介标题 Y 坐标 (px)
    descHeaderFontSize: 15, // 左内页简介标题字号 (px)
    descContentY: 638, // 左内页简介正文起始 Y 坐标 (px)
    descContentFontSize: 13, // 左内页简介正文字号 (px)
    descLineHeight: 23, // 左内页简介正文行高 (px)
  },

  // 封面后撤与渐隐参数 (在光盘飞出快结束时触发)
  retreat: {
    preFlipDuration: 300, // 播放前若处于背面，翻转回正面的过渡时长 (毫秒)
    startRatio: 0.4, // 封面后撤开始触发的时间比例 (0.0 ~ 1.0)
    fadeStartRatio: 0.45, // 封面渐隐开始触发的时间比例 (0.0 ~ 1.0)
    distance: 1.2, // 封面沿 Z 轴向深处后撤位移 (世界坐标单位)
    minOpacity: 0.0, // 封面渐隐结束时的最终不透明度 (0.0 为完全隐去)
  },
} as const;
