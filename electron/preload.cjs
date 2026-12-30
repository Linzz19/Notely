const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fluentDesktop', {
  isElectron: true,
  platform: process.platform,
  globalShortcut: 'Ctrl+Shift+Space',

  loadWorkspace: () => ipcRenderer.invoke('workspace:load'),
  saveWorkspace: (jsonString) => ipcRenderer.invoke('workspace:save', jsonString),
  getWorkspacePath: () => ipcRenderer.invoke('workspace:getPath'),
  openDataFolder: () => ipcRenderer.invoke('workspace:openFolder'),

  writeClipboard: (payload) => ipcRenderer.invoke('clipboard:write', payload),
  writeClipboardImage: (dataUrl) => ipcRenderer.invoke('clipboard:writeImage', dataUrl),
  saveMediaImage: (id, mimeType, dataUrl) =>
    ipcRenderer.invoke('media:save', id, mimeType, dataUrl),
  loadMediaImage: (id) => ipcRenderer.invoke('media:load', id),
  loadAllMediaImages: () => ipcRenderer.invoke('media:loadAll'),
  deleteMediaImage: (id) => ipcRenderer.invoke('media:delete', id),
  syncTheme: (theme) => ipcRenderer.invoke('theme:sync', theme),

  getDesktopPreferences: () => ipcRenderer.invoke('desktop:getPreferences'),
  setDesktopPreferences: (patch) => ipcRenderer.invoke('desktop:setPreferences', patch),
  onDesktopPreferencesChanged: (callback) => {
    const listener = (_event, prefs) => callback(prefs);
    ipcRenderer.on('desktop:prefsChanged', listener);
    return () => {
      ipcRenderer.removeListener('desktop:prefsChanged', listener);
    };
  },

  getUpdateState: () => ipcRenderer.invoke('updater:getState'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  onUpdateStatus: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('updater:status', listener);
    return () => {
      ipcRenderer.removeListener('updater:status', listener);
    };
  },

  exportBackupDialog: (defaultFilename, jsonString) =>
    ipcRenderer.invoke('backup:export', defaultFilename, jsonString),
  importBackupDialog: () => ipcRenderer.invoke('backup:import'),

  signInWithGoogle: (request) =>
    ipcRenderer.invoke('auth:googleSignIn', request),
  cancelGoogleSignIn: () => ipcRenderer.invoke('auth:cancelGoogleSignIn'),

  onOpenQuickJump: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('desktop:open-quick-jump', listener);
    return () => {
      ipcRenderer.removeListener('desktop:open-quick-jump', listener);
    };
  },
});
