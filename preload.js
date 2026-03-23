const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  openFileDialog: () => ipcRenderer.invoke("open-file-dialog"),
  readFile: (path) => ipcRenderer.invoke("read-file", path),
  getConfig: () => ipcRenderer.invoke("get-config"),
  saveConfig: (config) => ipcRenderer.invoke("save-config", config),
  aiQuery: (payload) => ipcRenderer.invoke("ai-query", payload),
  getPdfServerPort: () => ipcRenderer.invoke("get-pdf-server-port"),

  onOpenPdf: (cb) => ipcRenderer.on("open-pdf", (_e, path) => cb(path)),
  onOpenMarkdown: (cb) => ipcRenderer.on("open-markdown", (_e, data) => cb(data)),
});
