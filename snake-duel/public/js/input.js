/**
 * 键盘输入：WASD、方向键、小键盘 8/4/2/6 都控制自己的蛇。
 * 空格 / 回车：准备、再来一局。
 */
const KEYMAP = {
  KeyW: 'up',
  KeyA: 'left',
  KeyS: 'down',
  KeyD: 'right',
  ArrowUp: 'up',
  ArrowLeft: 'left',
  ArrowDown: 'down',
  ArrowRight: 'right',
  Numpad8: 'up',
  Numpad4: 'left',
  Numpad2: 'down',
  Numpad6: 'right',
};

export function bindInput({ onDir, onAction }) {
  window.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    const dir = KEYMAP[e.code];
    if (dir) {
      e.preventDefault();
      if (!e.repeat) onDir(dir);
      return;
    }
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault();
      if (!e.repeat) onAction();
    }
  });
}
