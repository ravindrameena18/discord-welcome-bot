const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gyroUpdate", {
    state: () => ipcRenderer.invoke("gyro-update:state"),
    onState: callback => { ipcRenderer.on("gyro-update:state", (event, state) => callback(state)); },
    action: action => ipcRenderer.send("gyro-update:action", action)
});
