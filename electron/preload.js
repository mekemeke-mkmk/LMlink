import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("lmlink", {
  proxyJson: (target, options) => ipcRenderer.invoke("lmlink:proxy-json", { target, options }),
  chooseProjectFolder: () => ipcRenderer.invoke("lmlink:choose-project-folder"),
  listProjectFiles: () => ipcRenderer.invoke("lmlink:list-project-files"),
  readFile: (fullPath) => ipcRenderer.invoke("lmlink:read-file", fullPath),
  writeFile: (fullPath, content) => ipcRenderer.invoke("lmlink:write-file", { fullPath, content }),
});
