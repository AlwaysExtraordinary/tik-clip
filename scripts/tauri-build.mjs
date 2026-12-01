import { spawnSync } from 'node:child_process';

const hasSigningKey = Boolean(
  process.env.TAURI_SIGNING_PRIVATE_KEY || process.env.TAURI_SIGNING_PRIVATE_KEY_PATH
);
const extraArgs = process.argv.slice(2);
const hasExplicitConfig = extraArgs.some((arg) => arg === '-c' || arg === '--config');

const args = ['tauri', 'build', ...extraArgs];

// 未配置签名私钥时自动降级为本地非签名构建配置，避免因 createUpdaterArtifacts 报错
if (!hasSigningKey && !hasExplicitConfig) {
  console.log(
    '[tauri:build] TAURI_SIGNING_PRIVATE_KEY not set; using src-tauri/tauri.local.conf.json (createUpdaterArtifacts: false).'
  );
  args.push('--config', 'src-tauri/tauri.local.conf.json');
}

const isWin = process.platform === 'win32';
const result = spawnSync(isWin ? 'npx.cmd' : 'npx', args, {
  stdio: 'inherit',
  shell: isWin,
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);
