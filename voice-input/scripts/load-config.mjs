// 配置读取顺序:项目目录 config.local.json -> %APPDATA%\voice-input\config.json
// 环境变量 OPENROUTER_API_KEY 优先于文件里的 Key
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidates = [
  path.join(root, 'config.local.json'),
  path.join(process.env.APPDATA ?? '', 'voice-input', 'config.json'),
];

export function loadConfig() {
  const file = candidates.find((p) => fs.existsSync(p));
  if (!file) throw new Error('找不到配置文件,已查找:\n' + candidates.join('\n'));
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (process.env.OPENROUTER_API_KEY) cfg.openrouterApiKey = process.env.OPENROUTER_API_KEY;
  return { cfg, file };
}
