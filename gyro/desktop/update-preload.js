const { contextBridge, ipcRenderer } = require("electron");

const origin = process.argv.find(arg => arg.startsWith("--gyro-origin="))?.slice("--gyro-origin=".length);
if (window.top === window && location.origin === origin && location.pathname === "/gyro/app.html") contextBridge.exposeInMainWorld("gyroUpdate", {
    state: () => ipcRenderer.invoke("gyro-update:state"),
    onState: callback => { ipcRenderer.on("gyro-update:state", (event, state) => callback(state)); },
    action: action => ipcRenderer.send("gyro-update:action", action)
});
