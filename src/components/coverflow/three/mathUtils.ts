/**
 * @file mathUtils.ts
 * @description 3D Coverflow 动画插值与物理动力学数学工具函数
 * 提供三次贝塞尔平滑缓动曲线（Ease-In-Out Cubic）与数值区间约束函数。
 */

/**
 * 平滑缓动函数 (Ease-In-Out，支持自定义曲线强度)
 * @param t 当前归一化进度 [0, 1]
 * @param intensity 缓动强度/幂次 (默认 3 为三次立方缓动，数值越大起止越平缓、中间加速越陡峭)
 */
export function easeInOutCubic(t: number, intensity = 3): number {
  return t < 0.5
    ? Math.pow(2, intensity - 1) * Math.pow(t, intensity)
    : 1 - Math.pow(-2 * t + 2, intensity) / 2;
}

/**
 * 约束数值在 [min, max] 区间内
 * @param value 输入值
 * @param min 最小值
 * @param max 最大值
 */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * 具有平滑起止特性的柔和过冲缓动函数 (Smooth Overshoot)
 * 初速度与终速度严格为 0，避免生硬弹射，在末端呈现自然的物理惯性微过冲与阻尼回稳
 * @param t 当前归一化进度 [0, 1]
 * @param overshoot 末端过冲幅度 (默认 0.055，即约 5.5% 的柔和微回弹)
 */
export function easeSmoothOvershoot(t: number, overshoot = 0.055): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  // 主位移：快速响应、柔和起步、绵长收尾
  const base = easeNaturalOpen(t);
  // 叠加一个起止一阶导数均为 0、峰值位于 t≈0.76 的平滑过冲脉冲
  const pulse = Math.pow(t, 2.2) * Math.pow(1 - t, 1.4) * 14.5;
  return base + overshoot * pulse;
}

/**
 * 自然物理展开缓动函数（轻柔起步 + 流畅展开 + 绵长阻尼落定）
 * 兼顾点击瞬间的跟手响应与末端平滑无顿挫着陆（起止速度均为 0）
 * @param t 当前归一化进度 [0, 1]
 */
export function easeNaturalOpen(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  // 轻微加速起步后转入类五次方缓出（类似 iOS 弹簧的视觉节奏，无震荡）
  const s = t * t * (3 - 2 * t);
  const out = 1 - Math.pow(1 - t, 4);
  // 前 22% 融合 smoothstep 保证零初速丝滑起步，后段平滑过渡至四次方缓出长尾着陆
  const blend = clamp(t / 0.22, 0, 1);
  const smoothBlend = blend * blend * (3 - 2 * blend);
  return s * (1 - smoothBlend) + out * smoothBlend;
}

/**
 * 干脆利落的收合缓动函数（轻微蓄力加速 + 柔和阻尼合拢）
 * @param t 当前归一化进度 [0, 1]
 */
export function easeNaturalClose(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t < 0.42
    ? 0.5 * Math.pow(t / 0.42, 2.2)
    : 1 - 0.5 * Math.pow((1 - t) / 0.58, 2.8);
}

/**
 * 具有平滑起止特性的非对称惯性冲击与阻尼恢复脉冲函数
 * 适用于物体受力冲击位移后平滑复原物理质感（C1 连续，起止速度与加速度平滑归零）
 * @param u 归一化进度 [0, 1]
 * @param attackRatio 冲击达到峰值的时间比例 (默认 0.35)
 */
export function smoothInertiaPulse(u: number, attackRatio = 0.35): number {
  if (u <= 0 || u >= 1) return 0;
  if (u < attackRatio) {
    const p = u / attackRatio;
    return Math.pow(Math.sin((Math.PI / 2) * p), 2);
  } else {
    const p = (u - attackRatio) / (1 - attackRatio);
    return 0.5 * (1 + Math.cos(Math.PI * p));
  }
}

/**
 * 将任意弧度角归一化至 (-π, π] 区间
 * @param angle 待归一化的弧度值
 */
export function normalizeAngle(angle: number): number {
  let a = angle % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * 将基于 60FPS 的单帧指数平滑系数换算为帧率无关的当前帧插值系数
 * @param baseAlpha 60FPS 下的基准插值系数 (0 ~ 1)
 * @param frameScale 当前帧相对 60FPS 基准帧的倍率 (dt * 60)
 */
export function getFrameLerpFactor(baseAlpha: number, frameScale: number): number {
  if (frameScale <= 0) return 0;
  return 1 - Math.pow(1 - baseAlpha, frameScale);
}
