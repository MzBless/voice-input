// 预加载脚本:只暴露最小的 IPC 通道给页面
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  onCmd: (cb) => ipcRenderer.on('rec:cmd', (_e, msg) => cb(msg)),
  reply: (msg) => ipcRenderer.send('rec:reply', msg),
  onOverlay: (cb) => ipcRenderer.on('overlay:set', (_e, msg) => cb(msg)),
});
