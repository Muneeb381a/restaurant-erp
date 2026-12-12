import { app, BrowserWindow, ipcMain, Menu, shell } from 'electron';
import { join } from 'node:path';
import { LocalServer } from './local-server';

/**
 * The till as an installed Windows program (docs/adr/0042-local-server-install.md). It carries its own database and
 * server, starts them, and shows the till from them: everything happens on this computer, so it is fast and works with
 * no internet. (The cloud copy for reports comes later, see the ADR.)
 */
const staticFile = (name: string): string => join(app.getAppPath(), 'static', name);

let win: BrowserWindow | null = null;
let server: LocalServer | null = null;
let origin = '';
let quitting = false;

function show(page: 'firstrun.html' | 'problem.html', hash = ''): void {
  if (!win) return;
  void win.loadFile(staticFile(page), hash ? { hash } : undefined);
}

async function start(): Promise<void> {
  if (!win) return;
  try {
    server ??= new LocalServer({
      resources: app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'),
      data: join(app.getPath('userData'), 'local'),
      node: process.execPath,
    });
    void win.loadFile(staticFile('problem.html'), {
      hash: encodeURIComponent('Starting… (the first start takes about a minute)'),
    });
    const { hasBranch } = await server.startDatabase();
    if (!hasBranch) {
      show('firstrun.html');
      return;
    }
    await openTill();
  } catch (e) {
    show('problem.html', encodeURIComponent(e instanceof Error ? e.message : String(e)));
  }
}

async function openTill(): Promise<void> {
  if (!server || !win) return;
  await server.startServer();
  origin = new URL(server.url).origin;
  await win.loadURL(server.url);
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
  // the window may only ever show the till (this computer's own server) or the local pages of this program
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('file:')) return;
    if (origin && new URL(url).origin === origin) return;
    e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && (!origin || new URL(url).origin !== origin))
      void shell.openExternal(url);
    return { action: 'deny' };
  });
  void start();
}

ipcMain.handle('firstrun:submit', async (_e, form: unknown) => {
  if (!server) return { ok: false, error: 'The server is not running yet.' };
  const f = form as Record<string, unknown> | null;
  const text = (k: string): string => (typeof f?.[k] === 'string' ? (f[k] as string) : '');
  if (
    text('restaurantName').length < 2 ||
    text('ownerName').length < 2 ||
    text('ownerUsername').length < 3
  )
    return { ok: false, error: 'Please fill every box.' };
  if (text('ownerPassword').length < 8)
    return { ok: false, error: 'The password needs at least 8 characters.' };
  const r = await server.prepare({
    restaurantName: text('restaurantName'),
    ownerName: text('ownerName'),
    ownerUsername: text('ownerUsername'),
    ownerPassword: text('ownerPassword'),
  });
  if (!r.ok) return { ok: false, error: r.error ?? 'Could not create the restaurant.' };
  try {
    await openTill();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
});
ipcMain.on('retry', () => {
  void start();
});

function buildMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Till',
        submenu: [
          { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => win?.webContents.reload() },
          { label: 'Full screen', accelerator: 'F11', role: 'togglefullscreen' },
          { type: 'separator' },
          { label: 'Quit', accelerator: 'CmdOrCtrl+Q', role: 'quit' },
        ],
      },
    ]),
  );
}

if (!app.requestSingleInstanceLock()) {
  app.quit(); // one till per computer: a second start brings the first one forward
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  void app.whenReady().then(() => {
    buildMenu();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => app.quit());
  // close the database the polite way before the program ends
  app.on('before-quit', (e) => {
    if (quitting || !server) return;
    e.preventDefault();
    quitting = true;
    void server.stop().finally(() => app.exit(0));
  });
}
