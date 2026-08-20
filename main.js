'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs/promises');

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: '#0d1017',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 18 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    },
    show: false
  });

  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  win.once('ready-to-show', () => win.show());

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' }
          ]
        }]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Circuit', accelerator: 'CmdOrCtrl+N', click: () => send('menu', 'new') },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => send('menu', 'open') },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => send('menu', 'save') },
        { label: 'Save As…', accelerator: 'Shift+CmdOrCtrl+S', click: () => send('menu', 'saveAs') },
        { type: 'separator' },
        { label: 'Export Image…', accelerator: 'Shift+CmdOrCtrl+E', click: () => send('menu', 'exportPng') },
        ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit' }])
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => send('menu', 'undo') },
        { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', click: () => send('menu', 'redo') },
        { type: 'separator' },
        { label: 'Cut', accelerator: 'CmdOrCtrl+X', click: () => send('menu', 'cut') },
        { label: 'Copy', accelerator: 'CmdOrCtrl+C', click: () => send('menu', 'copy') },
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', click: () => send('menu', 'paste') },
        { label: 'Duplicate', accelerator: 'CmdOrCtrl+D', click: () => send('menu', 'duplicate') },
        // registerAccelerator:false — the key is shown in the menu but left for
        // the renderer to handle, so it fires once and stays inert while a text
        // field has focus.
        { label: 'Delete', accelerator: 'Backspace', registerAccelerator: false, click: () => send('menu', 'delete') },
        { type: 'separator' },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: () => send('menu', 'selectAll') },
        { label: 'Rotate', accelerator: 'R', registerAccelerator: false, click: () => send('menu', 'rotate') },
        { label: 'Flip', accelerator: 'F', registerAccelerator: false, click: () => send('menu', 'flip') }
      ]
    },
    {
      label: 'Simulate',
      submenu: [
        { label: 'Run / Pause', accelerator: 'Space', registerAccelerator: false, click: () => send('menu', 'toggleRun') },
        { label: 'Reset State', accelerator: 'CmdOrCtrl+R', click: () => send('menu', 'resetSim') },
        { label: 'Single Step', accelerator: 'CmdOrCtrl+.', click: () => send('menu', 'stepSim') },
        { type: 'separator' },
        { label: 'Show Node Voltages', accelerator: 'CmdOrCtrl+1', click: () => send('menu', 'toggleVoltages') },
        { label: 'Show Current Flow', accelerator: 'CmdOrCtrl+2', click: () => send('menu', 'toggleCurrent') },
        { label: 'Show Values', accelerator: 'CmdOrCtrl+3', click: () => send('menu', 'toggleValues') },
        { label: 'Show Oscilloscope', accelerator: 'CmdOrCtrl+4', click: () => send('menu', 'toggleScope') },
        { label: 'Show Heat', accelerator: 'CmdOrCtrl+5', click: () => send('menu', 'toggleHeat') }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: () => send('menu', 'zoomIn') },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => send('menu', 'zoomOut') },
        { label: 'Zoom to Fit', accelerator: 'CmdOrCtrl+0', click: () => send('menu', 'zoomFit') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    },
    {
      label: 'Examples',
      submenu: [
        { label: 'Voltage Divider', click: () => send('example', 'divider') },
        { label: 'RC Low-Pass Filter', click: () => send('example', 'rc') },
        { label: 'LED + Current-Limiting Resistor', click: () => send('example', 'led') },
        { label: 'RLC Resonant Tank', click: () => send('example', 'rlc') },
        { label: 'Half-Wave Rectifier + Smoothing', click: () => send('example', 'rectifier') },
        { label: 'BJT Common-Emitter Amplifier', click: () => send('example', 'amp') },
        { label: 'Wire Gauge / Voltage Drop Demo', click: () => send('example', 'gauge') },
        { label: 'Quad NAND Gate (7400)', click: () => send('example', 'logic') },
        { label: 'Crystal Oscillator Clock', click: () => send('example', 'clock') }
      ]
    },
    { role: 'windowMenu' }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('dialog:save', async (_e, { defaultPath, data, filters }) => {
  const res = await dialog.showSaveDialog(win, { defaultPath, filters });
  if (res.canceled || !res.filePath) return null;
  await fs.writeFile(res.filePath, data, typeof data === 'string' ? 'utf8' : undefined);
  return res.filePath;
});

ipcMain.handle('dialog:saveBinary', async (_e, { defaultPath, base64, filters }) => {
  const res = await dialog.showSaveDialog(win, { defaultPath, filters });
  if (res.canceled || !res.filePath) return null;
  await fs.writeFile(res.filePath, Buffer.from(base64, 'base64'));
  return res.filePath;
});

ipcMain.handle('file:write', async (_e, { filePath, data }) => {
  await fs.writeFile(filePath, data, 'utf8');
  return filePath;
});

ipcMain.handle('dialog:open', async () => {
  const res = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'Circuit', extensions: ['circuit', 'json'] }]
  });
  if (res.canceled || !res.filePaths.length) return null;
  const filePath = res.filePaths[0];
  return { filePath, data: await fs.readFile(filePath, 'utf8') };
});

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
