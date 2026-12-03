/**
 * @file coverAspectRatio.ts
 * @description 封面比例配置默认值、归一化校验以及 2D 封面列表与 3D 封面流尺寸换算工具
 */

import { CoverAspectRatio } from '@/types/settings';

// 默认封面比例（与原有 800×537 展开封套、单封面 379.5、书脊 41 完全一致）
export const DEFAULT_COVER_ASPECT_RATIO: CoverAspectRatio = {
  height: 537,
  width: 800,
  singleWidth: 379.5,
};

export const MIN_COVER_RATIO_VALUE = 0.1;
export const MAX_COVER_RATIO_VALUE = 10000;
export const MIN_FULL_ASPECT_RATIO = 1 / 3;
export const MAX_FULL_ASPECT_RATIO = 4;
export const MIN_SINGLE_ASPECT_RATIO = 1 / 3;
export const MAX_SINGLE_ASPECT_RATIO = 3;
export const MIN_SINGLE_TO_FULL_WIDTH_RATIO = 0.25;

export type CoverRatioFieldKey = keyof CoverAspectRatio;

export type CoverRatioValidationErrorCode =
  | 'invalid_number'
  | 'single_exceeds_width'
  | 'single_too_small_for_width'
  | 'full_aspect_out_of_range'
  | 'single_aspect_out_of_range';

/** 封面比例表单校验结果 */
export interface CoverRatioValidationResult {
  isValid: boolean;
  normalized?: CoverAspectRatio;
  errorCode?: CoverRatioValidationErrorCode;
  invalidFields: Partial<Record<CoverRatioFieldKey, boolean>>;
}

const CARD_BASE_HEIGHT = 4.2;
const CARD_MAX_WIDTH = 5.6;
const CARD_MIN_HEIGHT = 1.5;
const CARD_MIN_WIDTH = 0.8;
const CARD_MIN_DEPTH = 0.12;
const CARD_MAX_DEPTH = 1.2;
const DEFAULT_SPINE_WIDTH = DEFAULT_COVER_ASPECT_RATIO.width - DEFAULT_COVER_ASPECT_RATIO.singleWidth * 2;
const DEFAULT_CARD_WIDTH =
  CARD_BASE_HEIGHT * (DEFAULT_COVER_ASPECT_RATIO.singleWidth / DEFAULT_COVER_ASPECT_RATIO.height);
const DEFAULT_CARD_DEPTH =
  CARD_BASE_HEIGHT * (DEFAULT_SPINE_WIDTH / DEFAULT_COVER_ASPECT_RATIO.height);

/** 归一化后的通用封面比例派生指标 */
export interface CoverRatioMetrics {
  height: number;
  width: number;
  singleWidth: number;
  /** 完整封套宽高比 (width / height) */
  fullAspectRatio: number;
  /** 单页正面封面宽高比 (singleWidth / height) */
  singleAspectRatio: number;
  /** 书脊逻辑宽度 (max(0, width - singleWidth * 2)) */
  spineWidth: number;
  /** 书脊占完整宽度的比例 */
  spineWidthRatio: number;
  /** 单页正面封面占完整宽度的比例 */
  frontWidthRatio: number;
  /** 判定实拍图片是否为完整展开图的宽高比阈值 */
  spreadAspectThreshold: number;
}

/** 3D Coverflow 卡片几何与排布派生尺寸 */
export interface CoverflowCardMetrics extends CoverRatioMetrics {
  aspectRatio: CoverAspectRatio;
  cardHeight: number;
  cardWidth: number;
  cardDepth: number;
  spacing: number;
  spacingFront: number;
  spacingAngled: number;
  spacingVertical: number;
  expandedOffset: number;
}

/**
 * 规范化单个封面比例数值（钳制合法范围并保留最多两位小数）
 * @param value 原始输入值
 * @param fallback 非法时的回退默认值
 */
export function normalizeCoverRatioValue(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return fallback;
  }
  const clamped = Math.min(MAX_COVER_RATIO_VALUE, Math.max(MIN_COVER_RATIO_VALUE, num));
  return Math.round(clamped * 100) / 100;
}

/**
 * 规范化封面比例配置对象，缺省或非法字段回退至默认值
 * @param value 原始配置值
 */
export function normalizeCoverAspectRatio(value: unknown): CoverAspectRatio {
  if (!value || typeof value !== 'object') {
    return { ...DEFAULT_COVER_ASPECT_RATIO };
  }
  const raw = value as Partial<Record<keyof CoverAspectRatio, unknown>>;
  return {
    height: normalizeCoverRatioValue(raw.height, DEFAULT_COVER_ASPECT_RATIO.height),
    width: normalizeCoverRatioValue(raw.width, DEFAULT_COVER_ASPECT_RATIO.width),
    singleWidth: normalizeCoverRatioValue(raw.singleWidth, DEFAULT_COVER_ASPECT_RATIO.singleWidth),
  };
}

/**
 * 比较两份封面比例配置是否完全一致
 * @param a 配置 A
 * @param b 配置 B
 */
export function isSameCoverAspectRatio(a: CoverAspectRatio, b: CoverAspectRatio): boolean {
  return a.height === b.height && a.width === b.width && a.singleWidth === b.singleWidth;
}

/**
 * 校验自定义封面比例三个输入框的草稿数值及相互比例关系的合理性
 * @param drafts 高度、宽度、单封面宽度的原始字符串草稿
 */
export function validateCoverAspectRatioDraft(
  drafts: Record<CoverRatioFieldKey, string>
): CoverRatioValidationResult {
  const fields: CoverRatioFieldKey[] = ['height', 'width', 'singleWidth'];
  const parsedValues = {} as Record<CoverRatioFieldKey, number>;
  const invalidNumberFields: Partial<Record<CoverRatioFieldKey, boolean>> = {};
  let hasInvalidNumber = false;

  for (const field of fields) {
    const trimmed = drafts[field].trim();
    const num = trimmed && trimmed !== '.' ? Number.parseFloat(trimmed) : Number.NaN;
    if (
      !Number.isFinite(num) ||
      num < MIN_COVER_RATIO_VALUE ||
      num > MAX_COVER_RATIO_VALUE
    ) {
      invalidNumberFields[field] = true;
      hasInvalidNumber = true;
    } else {
      parsedValues[field] = normalizeCoverRatioValue(num, DEFAULT_COVER_ASPECT_RATIO[field]);
    }
  }

  if (hasInvalidNumber) {
    return {
      isValid: false,
      errorCode: 'invalid_number',
      invalidFields: invalidNumberFields,
    };
  }

  const { height, width, singleWidth } = parsedValues;

  // 单封面宽度不可大于完整封面宽度
  if (singleWidth > width) {
    return {
      isValid: false,
      errorCode: 'single_exceeds_width',
      invalidFields: { width: true, singleWidth: true },
    };
  }

  // 单封面宽度过小会导致书脊占比超过 50%，属于明显异常比例
  if (singleWidth < width * MIN_SINGLE_TO_FULL_WIDTH_RATIO) {
    return {
      isValid: false,
      errorCode: 'single_too_small_for_width',
      invalidFields: { width: true, singleWidth: true },
    };
  }

  // 完整封面宽高比限制在 1:3 ~ 4:1
  const fullAspect = width / height;
  if (fullAspect < MIN_FULL_ASPECT_RATIO - 1e-6 || fullAspect > MAX_FULL_ASPECT_RATIO + 1e-6) {
    return {
      isValid: false,
      errorCode: 'full_aspect_out_of_range',
      invalidFields: { height: true, width: true },
    };
  }

  // 单封面宽高比限制在 1:3 ~ 3:1
  const singleAspect = singleWidth / height;
  if (
    singleAspect < MIN_SINGLE_ASPECT_RATIO - 1e-6 ||
    singleAspect > MAX_SINGLE_ASPECT_RATIO + 1e-6
  ) {
    return {
      isValid: false,
      errorCode: 'single_aspect_out_of_range',
      invalidFields: { height: true, singleWidth: true },
    };
  }

  return {
    isValid: true,
    normalized: { height, width, singleWidth },
    invalidFields: {},
  };
}

/**
 * 根据封面比例配置计算通用 2D 封面展示与裁剪派生指标
 * @param ratio 封面比例配置
 */
export function getCoverRatioMetrics(ratio: CoverAspectRatio): CoverRatioMetrics {
  const normalized = normalizeCoverAspectRatio(ratio);
  const { height, width, singleWidth } = normalized;
  const fullAspectRatio = width / height;
  const singleAspectRatio = singleWidth / height;
  const spineWidth = Math.max(0, width - singleWidth * 2);
  const spineWidthRatio = width > 0 ? spineWidth / width : 0;
  const frontWidthRatio = width > 0 ? Math.min(1, singleWidth / width) : 1;

  // 若单封面宽度接近或达到完整宽度，则不视为双页展开图
  const spreadAspectThreshold =
    singleWidth >= width * 0.95
      ? Number.POSITIVE_INFINITY
      : singleAspectRatio + (fullAspectRatio - singleAspectRatio) * 0.68;

  return {
    height,
    width,
    singleWidth,
    fullAspectRatio,
    singleAspectRatio,
    spineWidth,
    spineWidthRatio,
    frontWidthRatio,
    spreadAspectThreshold,
  };
}

/**
 * 根据封面比例配置计算 3D Coverflow 卡片实体尺寸与各视图模式间距
 * @param ratio 封面比例配置
 */
export function getCoverflowCardMetrics(ratio: CoverAspectRatio): CoverflowCardMetrics {
  const base = getCoverRatioMetrics(ratio);
  let cardHeight = CARD_BASE_HEIGHT;
  let cardWidth = cardHeight * base.singleAspectRatio;

  // 横向超宽比例时等比缩放整体高度与宽度，防止卡片溢出视口
  if (cardWidth > CARD_MAX_WIDTH) {
    cardWidth = CARD_MAX_WIDTH;
    cardHeight = Math.max(CARD_MIN_HEIGHT, cardWidth / base.singleAspectRatio);
  } else if (cardWidth < CARD_MIN_WIDTH) {
    cardWidth = CARD_MIN_WIDTH;
  }

  let cardDepth: number;
  if (base.spineWidth > 0) {
    const rawDepth = cardHeight * (base.spineWidth / base.height);
    cardDepth = Math.min(Math.min(CARD_MAX_DEPTH, cardWidth * 0.45), Math.max(CARD_MIN_DEPTH, rawDepth));
  } else {
    const fallbackDepth = cardHeight * (DEFAULT_SPINE_WIDTH / DEFAULT_COVER_ASPECT_RATIO.height);
    cardDepth = Math.min(0.36, Math.min(cardWidth * 0.25, Math.max(CARD_MIN_DEPTH, fallbackDepth)));
  }

  const widthScale = cardWidth / DEFAULT_CARD_WIDTH;
  const spacingFront = cardWidth + 0.65;
  const spacing = Math.max(1.2, 2.0 * widthScale);
  const spacingAngled = Math.max(1.2, 2.0 * widthScale);
  const spacingVertical = 1.5 + Math.max(0, cardDepth - DEFAULT_CARD_DEPTH);
  const expandedOffset = Math.max(2.0, 2.8 * widthScale);

  return {
    ...base,
    aspectRatio: {
      height: base.height,
      width: base.width,
      singleWidth: base.singleWidth,
    },
    cardHeight,
    cardWidth,
    cardDepth,
    spacing,
    spacingFront,
    spacingAngled,
    spacingVertical,
    expandedOffset,
  };
}
