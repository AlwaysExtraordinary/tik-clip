#!/usr/bin/env bash
set -euo pipefail

# 将 Icon Composer 的 AppIcon.icon 编译为 macOS 26/27+ Liquid Glass 所需的 Assets.car

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ICON_BUNDLE="$ROOT_DIR/src-tauri/icons/AppIcon.icon"
OUTPUT_CAR="$ROOT_DIR/src-tauri/icons/Assets.car"
APP_ICON_NAME="AppIcon"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Error: 此脚本仅支持在 macOS 上运行（需要 Xcode actool）。" >&2
  exit 1
fi

if [[ ! -d "$ICON_BUNDLE" ]]; then
  echo "Error: 未找到图标源目录: $ICON_BUNDLE" >&2
  exit 1
fi

if ! command -v xcrun >/dev/null 2>&1 || ! xcrun --find actool >/dev/null 2>&1; then
  echo "Error: 未检测到 Xcode actool，请安装 Xcode 26+ 并配置 xcode-select。" >&2
  exit 1
fi

# 校验 actool 主版本号（Liquid Glass .icon 编译要求 Xcode 26+）
ACTOOL_VERSION="$(xcrun actool --version --output-format=human-readable-text < /dev/null | awk -F': ' '/short-bundle-version/ {print $2}' | tr -d '[:space:]')"
ACTOOL_MAJOR="${ACTOOL_VERSION%%.*}"
if [[ -z "$ACTOOL_MAJOR" || "$ACTOOL_MAJOR" -lt 26 ]]; then
  echo "Error: 当前 actool 版本为 ${ACTOOL_VERSION:-unknown}，编译 Liquid Glass 图标需要 Xcode 26 及以上版本。" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "正在使用 actool ($ACTOOL_VERSION) 编译 $ICON_BUNDLE ..."

xcrun actool "$ICON_BUNDLE" \
  --compile "$TMP_DIR" \
  --output-format human-readable-text \
  --notices --warnings --errors \
  --output-partial-info-plist "$TMP_DIR/assetcatalog_generated_info.plist" \
  --app-icon "$APP_ICON_NAME" \
  --include-all-app-icons \
  --enable-on-demand-resources NO \
  --target-device mac \
  --minimum-deployment-target 26.0 \
  --platform macosx \
  < /dev/null

if [[ ! -f "$TMP_DIR/Assets.car" ]]; then
  echo "Error: actool 未生成 Assets.car。" >&2
  exit 1
fi

cp "$TMP_DIR/Assets.car" "$OUTPUT_CAR"
echo "已生成: $OUTPUT_CAR ($(du -h "$OUTPUT_CAR" | awk '{print $1}'))"
