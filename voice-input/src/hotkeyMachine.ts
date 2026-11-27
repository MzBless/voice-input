// 快捷键状态机(纯逻辑,不依赖 Electron/uiohook,便于单元测试)
//
// 两种交互合并在同一个快捷键上:
//   - 按住说话:按下立即开始录音,按住超过 holdMs 后松开 -> 结束
//   - 点按切换:按下立即开始录音,在 holdMs 内松开 -> 继续录音,再按一次 -> 结束
//
// 输入:onKeyDown / onKeyUp(主键按下/松开,调用方负责判断修饰键是否匹配)
// 输出:通过 emit 回调发出 'start' | 'stop'

export type HotkeyEvent = 'start' | 'stop';
export type HotkeyState = 'idle' | 'recording-held' | 'recording-toggle';

export class HotkeyMachine {
  private _state: HotkeyState = 'idle';
  private pressedAt = 0;
  private isDown = false;

  constructor(
    private readonly emit: (e: HotkeyEvent) => void,
    private readonly holdMs = 300,
    private readonly now: () => number = Date.now,
  ) {}

  get state(): HotkeyState {
    return this._state;
  }

  onKeyDown(): void {
    if (this.isDown) return; // 忽略系统按键重复
    this.isDown = true;
    if (this._state === 'idle') {
      this._state = 'recording-held';
      this.pressedAt = this.now();
      this.emit('start');
    } else if (this._state === 'recording-toggle') {
      this._state = 'idle';
      this.emit('stop');
    }
  }

  onKeyUp(): void {
    if (!this.isDown) return;
    this.isDown = false;
    if (this._state !== 'recording-held') return;
    if (this.now() - this.pressedAt >= this.holdMs) {
      this._state = 'idle';
      this.emit('stop');
    } else {
      this._state = 'recording-toggle';
    }
  }

  /** 外部强制复位(例如录音失败、达到时长上限时)。保留"键仍按着"的记录,避免按键重复再次触发开始 */
  reset(): void {
    this._state = 'idle';
  }
}
