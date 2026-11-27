// 设置窗口的预加载脚本:只暴露设置相关的几个调用
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  get: () => ipcRenderer.invoke('settings:get'),
  test: (payload) => ipcRenderer.invoke('settings:test', payload),
  save: (payload) => ipcRenderer.invoke('settings:save', payload),
  openFile: () => ipcRenderer.invoke('settings:openFile'),
  close: () => ipcRenderer.invoke('settings:close'),
});
