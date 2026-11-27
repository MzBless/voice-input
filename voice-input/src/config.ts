import fs from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  openrouterApiKey: string;
  baseUrl: string;
  sttModel: string;
  polishModel: string;
  language: string;
  /** 开发调试:为 true 时在终端打印听写原文和最终文本(默认不打印,保护隐私) */
  debug?: boolean;
}

export const DEFAULT_CONFIG: AppConfig = {
  openrouterApiKey: '',
  baseUrl: 'https://openrouter.ai/api/v1',
  sttModel: 'mistralai/voxtral-small-24b-2507',
  polishModel: 'deepseek/deepseek-chat',
  language: 'zh',
  debug: false,
};

/** 配置查找顺序:项目目录 config.local.json(仅开发期存在) -> 用户数据目录 config.json(安装后) */
export function configCandidates(userDataDir: string): string[] {
  return [
    path.resolve(__dirname, '..', 'config.local.json'),
    path.join(userDataDir, 'config.json'),
  ];
}

export function loadConfig(userDataDir: string): { cfg: AppConfig; file: string } {
  const file = configCandidates(userDataDir).find((p) => fs.existsSync(p));
  if (!file) throw new Error('找不到配置文件');
  const cfg = { ...DEFAULT_CONFIG, ...(JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<AppConfig>) };
  if (process.env.OPENROUTER_API_KEY) cfg.openrouterApiKey = process.env.OPENROUTER_API_KEY;
  return { cfg, file };
}

/** 首次运行:在用户数据目录生成配置模板(Key 为空),返回文件路径 */
export function ensureUserConfig(userDataDir: string): string {
  const file = path.join(userDataDir, 'config.json');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', 'utf8');
  }
  return file;
}

/** 把修改合并写入配置文件,保留文件里的其他字段。 */
export function saveConfig(file: string, patch: Partial<AppConfig>): void {
  let current: Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    try {
      current = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      current = {};
    }
  }
  const next = { ...DEFAULT_CONFIG, ...current, ...patch };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n', 'utf8');
}

/** 只暴露末四位,用于界面提示"已保存"。 */
export function maskKey(key: string): string {
  return key.length > 8 ? `…${key.slice(-4)}` : key ? '已保存' : '';
}

/** 清理用户粘贴的 Key:去掉首尾空白和引号,以及 "Bearer " 前缀。 */
export function cleanKey(raw: string): string {
  return raw.trim().replace(/^["']|["']$/g, '').replace(/^Bearer\s+/i, '').trim();
}
