'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('DKDesktop', {
  isDesktop: true,
  getInfo: () => ipcRenderer.invoke('desktop:info'),
  openDataDir: () => ipcRenderer.invoke('desktop:open-data-dir'),
  getPrinters: () => ipcRenderer.invoke('desktop:get-printers'),
  printReceiptSilent: ({ html, widthMm = 80, printerName = '' } = {}) =>
    ipcRenderer.invoke('desktop:print-silent', { html, widthMm, printerName }),
  getStartup: () => ipcRenderer.invoke('desktop:get-startup'),
  setStartup: (enabled) => ipcRenderer.invoke('desktop:set-startup', Boolean(enabled)),
  getLanConfig: () => ipcRenderer.invoke('desktop:get-lan-config'),
  setLanConfig: (enabled) => ipcRenderer.invoke('desktop:set-lan-config', Boolean(enabled)),
  checkUpdates: () => ipcRenderer.invoke('desktop:check-updates'),
});
