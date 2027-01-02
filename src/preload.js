'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const CALLS = ['state', 'selectVariant', 'setRam', 'play', 'ping', 'news', 'openFolder', 'update', 'compact', 'login', 'cancelLogin', 'logout'];
const EVENTS = ['progress', 'update', 'login-code', 'game', 'outdated', 'updates', 'account', 'shown'];

const api = {
  on(channel, callback) {
    if (EVENTS.includes(channel)) ipcRenderer.on(channel, (event, data) => callback(data));
  },
};
for (const name of CALLS) {
  api[name] = async (...args) => {
    const { value, error } = await ipcRenderer.invoke(name, ...args);
    if (error) throw new Error(error);
    return value;
  };
}
contextBridge.exposeInMainWorld('launcher', api);
