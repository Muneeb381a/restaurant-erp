import { app, BrowserWindow, ipcMain, Menu, shell } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseAddress, type Address } from './address';

/**
 * The till as an installed Windows program. It is a window around the restaurant's own page on the cloud: the page keeps
 * itself and its data on this computer (service worker + local storage, ADR 0025/0040), so sales continue with no
 * internet and are sent when it is back. Nothing of the restaurant's code is on the customer's disk except this small
 * shell; the page itself comes from the cloud.
 */
const configFile = (): string => join(app.getPath('userData'), 'config.json');

function readAddress(): Address | null {
  try {
    if (!existsSync(configFile())) return null;
    const saved = JSON.parse(readFileSync(configFile(), 'utf8')) as { address?: string };
    return saved.address ? parseAddress(saved.address) : null;
  } catch {
    return null;
  }
}
function saveAddress(a: Address): void {
  mkdirSync(dirname(configFile()), { recursive: true });
  writeFileSync(configFile(), JSON.stringify({ address: a.url }), 'utf8');
}

let win: BrowserWindow | null = null;
let address: Address | null = null;
const staticFile = (name: string): string => join(app.getAppPath(), 'static', name);

function openRestaurant(): void {
  if (!win) return;
  if (!address) {
    void win.loadFile(staticFile('setup.html'));
    return;
  }
  void win.loadURL(address.url).catch(() => undefined); // a failure is shown by did-fail-load below
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#ffffff',
    title: 'Restaurant POS',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => {
    win = null;
  });

  // the window may only ever show the restaurant's own page (or the two local pages of this program)
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('file:')) return;
    if (address && new URL(url).origin === address.origin) return;
    e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && address && new URL(url).origin !== address.origin)
      void shell.openExternal(url); // a link to another site opens in the browser, not in the till
    return { action: 'deny' };
  });
  // no internet and the page was never opened here: say so, with a button to try again
  win.webContents.on('did-fail-load', (_e, code, _d, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* aborted by a newer navigation */) return;
    if (url.startsWith('file:')) return;
    void win?.loadFile(staticFile('offline.html'));
  });
  openRestaurant();
}

ipcMain.handle('address:save', (_e, input: unknown) => {
  const parsed = typeof input === 'string' ? parseAddress(input) : null;
  if (!parsed) return { ok: false };
  address = parsed;
  saveAddress(parsed);
  openRestaurant();
  return { ok: true };
});
ipcMain.handle('address:get', () => address?.url ?? '');
ipcMain.on('retry', () => openRestaurant());

function buildMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Till',
        submenu: [
          { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => win?.webContents.reload() },
          { label: 'Full screen', accelerator: 'F11', role: 'togglefullscreen' },
          {
            label: 'Change restaurant address',
            click: () => {
              address = null;
              openRestaurant();
            },
          },
          { type: 'separator' },
          { label: 'Quit', accelerator: 'CmdOrCtrl+Q', role: 'quit' },
        ],
      },
    ]),
  );
}

if (!app.requestSingleInstanceLock()) {
  app.quit(); // one till window per computer: a second start brings the first one forward
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  void app.whenReady().then(() => {
    address = readAddress();
    buildMenu();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => app.quit());
}
