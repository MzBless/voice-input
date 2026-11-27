import { BrowserWindow, ipcMain, shell } from 'electron';
import path from 'node:path';
import { AppConfig, cleanKey, DEFAULT_CONFIG, maskKey, saveConfig } from './config';
import { testConnection } from './pipeline';

const ROOT = path.join(__dirname, '..');

export interface SettingsDeps {
  /** 当前生效的配置和配置文件路径 */
  getState: () => { cfg: AppConfig | null; file: string };
  /** 保存后重新读取配置 */
  reload: () => void;
  /** 确保配置文件存在并返回路径 */
  ensureFile: () => string;
}

interface Payload {
  apiKey?: string;
  sttModel?: string;
  polishModel?: string;
  baseUrl?: string;
}

let deps: SettingsDeps;
let win: BrowserWindow | null = null;

function normalize(p: Payload, current: AppConfig | null): { cfg: AppConfig; error?: string } {
  const base = (p.baseUrl ?? '').trim() || DEFAULT_CONFIG.baseUrl;
  let url: URL | null = null;
  try {
    url = new URL(base);
  } catch {
    /* 下面统一报错 */
  }
  const cfg: AppConfig = {
    ...DEFAULT_CONFIG,
    ...(current ?? {}),
    openrouterApiKey: cleanKey(p.apiKey ?? '') || current?.openrouterApiKey || '',
    sttModel: (p.sttModel ?? '').trim() || DEFAULT_CONFIG.sttModel,
    polishModel: (p.polishModel ?? '').trim() || DEFAULT_CONFIG.polishModel,
    baseUrl: base.replace(/\/+$/, ''),
  };
  if (!url || !/^https?:$/.test(url.protocol)) return { cfg, error: '接口地址格式不正确,应以 https:// 开头' };
  return { cfg };
}

export function setupSettings(d: SettingsDeps): void {
  deps = d;

  ipcMain.handle('settings:get', () => {
    const { cfg, file } = deps.getState();
    const key = cfg?.openrouterApiKey ?? '';
    return {
      hasKey: Boolean(key),
      keyHint: maskKey(key),
      envKey: Boolean(process.env.OPENROUTER_API_KEY),
      sttModel: cfg?.sttModel ?? DEFAULT_CONFIG.sttModel,
      polishModel: cfg?.polishModel ?? DEFAULT_CONFIG.polishModel,
      baseUrl: cfg?.baseUrl ?? DEFAULT_CONFIG.baseUrl,
      file: file || '(保存后生成)',
    };
  });

  ipcMain.handle('settings:test', async (_e, p: Payload) => {
    const { cfg, error } = normalize(p, deps.getState().cfg);
    if (error) return [{ name: '接口地址', ok: false, detail: error }];
    if (!cfg.openrouterApiKey) return [{ name: 'API Key', ok: false, detail: '请先输入 API Key' }];
    return testConnection(cfg);
  });

  ipcMain.handle('settings:save', (_e, p: Payload) => {
    const { cfg, error } = normalize(p, deps.getState().cfg);
    if (error) return { ok: false, error };
    if (!cfg.openrouterApiKey) return { ok: false, error: '请输入 API Key' };
    try {
      const file = deps.getState().file || deps.ensureFile();
      saveConfig(file, {
        openrouterApiKey: cfg.openrouterApiKey,
        sttModel: cfg.sttModel,
        polishModel: cfg.polishModel,
        baseUrl: cfg.baseUrl,
      });
      deps.reload();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `保存失败: ${(e as Error).message}` };
    }
  });

  ipcMain.handle('settings:openFile', () => {
    const file = deps.getState().file || deps.ensureFile();
    return shell.openPath(file);
  });

  ipcMain.handle('settings:close', () => {
    win?.close();
  });
}

export function openSettings(): void {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 560,
    height: 700,
    title: 'VoiceInput 设置',
    icon: path.join(ROOT, 'assets', 'icon-256.png'),
    resizable: false,
    maximizable: false,
    minimizable: true,
    autoHideMenuBar: true,
    backgroundColor: '#f6f7fb',
    webPreferences: {
      preload: path.join(ROOT, 'renderer', 'settings-preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => {
    win = null;
  });
  void win.loadFile(path.join(ROOT, 'renderer', 'settings.html'));
}
