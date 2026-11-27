import { clipboard, ClipboardItem } from 'electron';
import { uIOhook, UiohookKey } from 'uiohook-napi';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Snapshot = Record<string, Blob>[];

/** 保存剪贴板里所有格式(文本、HTML、图片等)。失败时返回空快照,不影响插入。 */
async function snapshot(): Promise<Snapshot> {
  const out: Snapshot = [];
  try {
    for (const item of await clipboard.read()) {
      const rec: Record<string, Blob> = {};
      for (const type of item.types) {
        try {
          const b = await item.getType(type);
          if (b instanceof Blob) rec[type] = b;
        } catch {
          /* 个别格式读不出来就跳过 */
        }
      }
      if (Object.keys(rec).length) out.push(rec);
    }
  } catch {
    /* 忽略 */
  }
  return out;
}

async function restore(s: Snapshot): Promise<void> {
  try {
    clipboard.clear();
    if (s.length) await clipboard.write(s.map((rec) => new ClipboardItem(rec)));
  } catch {
    /* 恢复失败不应让插入流程报错 */
  }
}

/**
 * 通过"写剪贴板 + 模拟 Ctrl+V"把文本插入当前获得焦点的输入框,随后恢复原剪贴板。
 * 已知限制:剪贴板里如果是复制的文件(CF_HDROP),可能无法完整恢复。
 * waitModifiersUp:等用户松开 Ctrl/Alt/Shift/Win,避免变成 Ctrl+Alt+V 之类的组合。
 */
export async function insertText(text: string, waitModifiersUp: () => Promise<void>): Promise<void> {
  const saved = await snapshot();
  await clipboard.writeText(text);
  try {
    await waitModifiersUp();
    uIOhook.keyTap(UiohookKey.V, [UiohookKey.Ctrl]);
    await sleep(400); // 给目标应用读取剪贴板留出时间,之后再恢复
  } finally {
    await restore(saved);
  }
}
