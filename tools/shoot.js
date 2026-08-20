'use strict';
/* Launch the app headlessly and capture screenshots of each example circuit.
   Run with:  npx electron tools/shoot.js [outdir]                             */

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const OUT = process.argv[2] || path.join(__dirname, '..', 'build', 'shots');
// override with e.g.  SHOTS=logic,amp npm run shots
const SHOTS = (process.env.SHOTS || 'led,rc,rectifier,amp,rlc,gauge,divider,logic,clock').split(',');

const wait = ms => new Promise(r => setTimeout(r, ms));

app.commandLine.appendSwitch('force-device-scale-factor', '2');
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const win = new BrowserWindow({
    width: 1480, height: 940, show: false,
    backgroundColor: '#0d1017',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true, nodeIntegration: false, offscreen: false
    }
  });

  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) errors.push(message);
  });
  win.webContents.on('render-process-gone', (_e, d) => { errors.push('render gone: ' + JSON.stringify(d)); });

  await win.loadFile(path.join(__dirname, '..', 'app', 'index.html'));
  await wait(2500);

  for (const name of SHOTS) {
    win.webContents.send('example', name);
    await wait(name === 'rectifier' || name === 'rlc' ? 3000 : 1800);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG());
    console.log('captured', name);
  }

  if (errors.length) {
    console.log('\n--- renderer errors ---');
    for (const e of [...new Set(errors)]) console.log(e);
  } else {
    console.log('\nno renderer errors');
  }
  app.quit();
});
