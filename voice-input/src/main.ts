// M1:全局快捷键 -> 录音 -> 听写 -> 润色 -> 插入当前输入框
import { app, BrowserWindow, Menu, Tray, clipboard, ipcMain, nativeImage, screen, session, shell } from 'electron';
import path from 'node:path';
import { uIOhook, UiohookKey } from 'uiohook-napi';
import { HotkeyMachine } from './hotkeyMachine';
import { AppConfig, ensureUserConfig, loadConfig } from './config';
import { runPipeline } from './pipeline';
import { insertText } from './insert';
import { openSettings, setupSettings } from './settings';

const HOTKEY_MAIN = UiohookKey.Space; // 默认 Ctrl+Alt+Space
const MAX_RECORD_MS = 90_000; // 单次录音上限,防止忘记结束
const ROOT = path.join(__dirname, '..');

let cfg: AppConfig | null = null;
let configFile = '';
let tray: Tray | null = null;
let recWin: BrowserWindow;
let overlay: BrowserWindow;
let lastResult = '';
let maxTimer: NodeJS.Timeout | null = null;
let overlayTimer: NodeJS.Timeout | null = null;
let chain: Promise<void> = Promise.resolve(); // 识别/插入串行执行,保证文字按说话顺序插入

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function log(msg: string): void {
  const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  console.log(`[${t}] ${msg}`);
}
const debugText = (label: string, s: string) => {
  if (cfg?.debug) log(`${label}: ${s}`);
};

/** 读取配置;文件不存在时生成模板。每次录音前调用,所以改完 Key 不用重启。 */
function reloadConfig(): void {
  try {
    const loaded = loadConfig(app.getPath('userData'));
    cfg = loaded.cfg;
    configFile = loaded.file;
  } catch {
    configFile = ensureUserConfig(app.getPath('userData'));
    try {
      cfg = loadConfig(app.getPath('userData')).cfg;
    } catch (e) {
      log(`读取配置失败: ${(e as Error).message}`);
    }
  }
}

// ---------- 状态浮窗(不抢焦点) ----------
type Kind = 'rec' | 'busy' | 'ok' | 'err';
function showOverlay(kind: Kind, text: string, autoHideMs = 0): void {
  if (overlayTimer) clearTimeout(overlayTimer);
  overlay.webContents.send('overlay:set', { kind, text });
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const [w, h] = overlay.getSize();
  overlay.setPosition(
    Math.round(d.workArea.x + (d.workArea.width - w) / 2),
    Math.round(d.workArea.y + d.workArea.height - h - 60),
  );
  if (!overlay.isVisible()) overlay.showInactive();
  if (autoHideMs) overlayTimer = setTimeout(() => overlay.hide(), autoHideMs);
}

// ---------- 与隐藏录音窗口通信 ----------
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
let seq = 0;
ipcMain.on('rec:reply', (_e, msg) => {
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  msg.ok ? p.resolve(msg) : p.reject(new Error(msg.error));
});
function recCall(cmd: 'start' | 'stop'): Promise<any> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    recWin.webContents.send('rec:cmd', { id, cmd });
    setTimeout(() => {
      if (pending.delete(id)) reject(new Error('录音模块无响应'));
    }, 15_000);
  });
}

// ---------- 修饰键跟踪:粘贴前等用户松开 Ctrl/Alt/Shift/Win ----------
const MODS = new Set<number>([
  UiohookKey.Ctrl, UiohookKey.CtrlRight, UiohookKey.Alt, UiohookKey.AltRight,
  UiohookKey.Shift, UiohookKey.ShiftRight, UiohookKey.Meta, UiohookKey.MetaRight,
]);
const modsDown = new Set<number>();
async function waitModifiersUp(): Promise<void> {
  const t0 = Date.now();
  while (modsDown.size > 0 && Date.now() - t0 < 1500) await sleep(30);
  if (modsDown.size > 0) {
    log('修饰键长时间未松开,仍继续粘贴');
    modsDown.clear();
  }
}

// ---------- 业务流程 ----------
async function onStart(): Promise<void> {
  reloadConfig();
  if (!cfg?.openrouterApiKey) {
    machine.reset();
    log(`未填写 API Key,请编辑: ${configFile}`);
    shell.beep();
    showOverlay('err', '请先在设置窗口里填写 API Key', 4000);
    openSettings();
    return;
  }
  log('>>> 开始录音');
  tray?.setToolTip('语音输入 - 录音中');
  showOverlay('rec', '正在录音…');
  maxTimer = setTimeout(() => {
    log('达到录音时长上限,自动结束');
    machine.reset();
    void onStop();
  }, MAX_RECORD_MS);
  try {
    await recCall('start');
  } catch (e) {
    if (maxTimer) clearTimeout(maxTimer);
    machine.reset();
    log(`无法录音: ${(e as Error).message}`);
    shell.beep();
    showOverlay('err', '无法使用麦克风,请检查系统隐私设置', 4000);
    tray?.setToolTip('语音输入 - 待命');
  }
}

async function onStop(): Promise<void> {
  if (maxTimer) clearTimeout(maxTimer);
  log('<<< 结束录音');
  showOverlay('busy', '识别中…');
  let rec: any;
  try {
    rec = await recCall('stop');
  } catch (e) {
    log(`停止录音失败: ${(e as Error).message}`);
    showOverlay('err', '录音失败', 3000);
    return;
  }
  if (!rec.wav) {
    log(`未检测到有效语音 (${rec.reason}, 录音 ${rec.seconds?.toFixed?.(1) ?? '?'}s)`);
    if (rec.reason === 'no-speech') showOverlay('err', '没有听到声音', 1500);
    else overlay.hide();
    tray?.setToolTip('语音输入 - 待命');
    return;
  }
  const wav = Buffer.from(rec.wav);
  log(`录音 ${rec.seconds.toFixed(1)}s,裁剪后 ${rec.sentSeconds.toFixed(1)}s,${Math.round(wav.length / 1024)} KB`);
  chain = chain.then(() => process(wav)).catch((e) => log(`未处理的错误: ${e}`));
}

async function process(wav: Buffer): Promise<void> {
  reloadConfig();
  if (!cfg || !cfg.openrouterApiKey) {
    showOverlay('err', '未配置 API Key', 4000);
    return;
  }
  try {
    const r = await runPipeline(cfg, wav);
    log(`听写 ${r.sttMs}ms,润色 ${r.polishMs}ms${r.polishFailed ? '(润色失败,使用听写原文)' : ''}`);
    debugText('听写原文', r.raw);
    debugText('最终文本', r.text);
    if (!r.text) {
      showOverlay('err', '没有识别到内容', 1500);
      return;
    }
    lastResult = r.text;
    refreshMenu();
    showOverlay('busy', '插入中…');
    await insertText(r.text, waitModifiersUp);
    showOverlay(r.polishFailed ? 'err' : 'ok', r.polishFailed ? '已插入(未润色)' : '已插入', 1200);
  } catch (e) {
    log(`处理失败: ${(e as Error).message}`);
    shell.beep();
    showOverlay('err', (e as Error).message.slice(0, 40), 4000);
  } finally {
    tray?.setToolTip('语音输入 - 待命');
  }
}

const machine = new HotkeyMachine((e) => {
  if (e === 'start') void onStart();
  else void onStop();
});

// ---------- 托盘 ----------
function refreshMenu(): void {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: '语音输入 (Ctrl+Alt+Space)', enabled: false },
      { type: 'separator' },
      { label: '设置…', click: () => openSettings() },
      { label: '复制最近一次结果', enabled: Boolean(lastResult), click: () => void clipboard.writeText(lastResult) },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() },
    ]),
  );
}

function createWindows(): void {
  const webPreferences = {
    preload: path.join(ROOT, 'renderer', 'preload.js'),
    contextIsolation: true,
    sandbox: true,
    backgroundThrottling: false,
  };
  recWin = new BrowserWindow({ show: false, webPreferences });
  void recWin.loadFile(path.join(ROOT, 'renderer', 'recorder.html'));

  overlay = new BrowserWindow({
    width: 260, height: 56, show: false, frame: false, transparent: true, resizable: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false, webPreferences,
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true);
  void overlay.loadFile(path.join(ROOT, 'renderer', 'overlay.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('window-all-closed', () => {}); // 托盘应用,不因无窗口而退出

  app.whenReady().then(async () => {
    reloadConfig();
    log(`配置文件: ${configFile}`);
    if (cfg) log(`API Key 已填写: ${Boolean(cfg.openrouterApiKey)}  听写: ${cfg.sttModel}  润色: ${cfg.polishModel}`);

    setupSettings({
      getState: () => ({ cfg, file: configFile }),
      reload: reloadConfig,
      ensureFile: () => ensureUserConfig(app.getPath('userData')),
    });

    // 只放行麦克风权限
    session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
    session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === 'media');

    createWindows();
    await new Promise<void>((r) => recWin.webContents.once('did-finish-load', () => r()));

    tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png')));
    tray.setToolTip('语音输入 - 待命');
    refreshMenu();

    uIOhook.on('keydown', (e) => {
      if (MODS.has(e.keycode)) modsDown.add(e.keycode);
      if (e.keycode === HOTKEY_MAIN && e.ctrlKey && e.altKey) machine.onKeyDown();
    });
    uIOhook.on('keyup', (e) => {
      modsDown.delete(e.keycode);
      if (e.keycode === HOTKEY_MAIN) machine.onKeyUp();
    });
    uIOhook.start();
    log('就绪。按住或点按 Ctrl+Alt+Space 说话;托盘图标在任务栏右下角');
    if (!cfg?.openrouterApiKey) openSettings(); // 首次启动:直接引导用户填写 Key
  });

  app.on('will-quit', () => uIOhook.stop());
}
