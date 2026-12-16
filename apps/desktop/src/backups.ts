import { type BrowserWindow, dialog, shell } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * When backups are taken and where they go (docs/adr/0043-local-backup.md): when the till opens, every hour, and
 * when it closes; into Documents, and into a second folder the owner picks (a USB drive survives a dead disk).
 */
interface Settings {
  extraDir?: string;
  lastOkAt?: string;
  askedForExtra?: boolean;
}

interface Options {
  settingsFile: string;
  /** asked for each time: Windows may move Documents (OneDrive) */
  mainDir: () => string;
  run: (dirs: string[]) => Promise<{ ok: boolean; warnings?: string[]; error?: string }>;
  window: () => BrowserWindow | null;
  /** the menu shows the time of the last backup */
  changed: () => void;
}

const HOUR = 60 * 60 * 1000;

export class Backups {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> = Promise.resolve();
  private complained = false;
  private settings: Settings = {};

  constructor(private readonly o: Options) {
    try {
      this.settings = JSON.parse(readFileSync(o.settingsFile, 'utf8')) as Settings;
    } catch {
      this.settings = {};
    }
  }

  private save(change: Settings): void {
    this.settings = { ...this.settings, ...change };
    writeFileSync(this.o.settingsFile, JSON.stringify(this.settings), 'utf8');
    this.o.changed();
  }

  dirs(): string[] {
    const extra = this.settings.extraDir;
    const main = this.o.mainDir();
    return extra ? [main, extra] : [main];
  }

  status(): string {
    const at = this.settings.lastOkAt;
    return at ? `Last backup: ${new Date(at).toLocaleString()}` : 'No backup yet';
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.now(), HOUR);
    void this.now().then(() => this.askForSecondFolder());
  }

  /** Stops the clock and waits for a backup in progress. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /** The closing backup; never holds the program open for more than a minute. */
  async last(): Promise<void> {
    if (!this.timer) return;
    await this.stop();
    await Promise.race([this.now(), new Promise<void>((r) => setTimeout(r, 60_000).unref())]);
  }

  /** `asked`: the owner pressed the button, so say what happened either way. */
  now(asked = false): Promise<void> {
    this.running = this.running
      .then(async () => {
        const r = await this.o.run(this.dirs());
        const problem = r.ok ? (r.warnings ?? []).join('\n') : (r.error ?? 'Unknown error');
        if (r.ok) this.save({ lastOkAt: new Date().toISOString() });
        if (!problem) {
          this.complained = false;
          if (asked) this.tell('info', 'Backup done', this.dirs().join('\n'));
        } else if (asked || !this.complained) {
          this.complained = true; // once, not every hour
          this.tell('warning', r.ok ? 'Backup not copied' : 'Backup failed', problem);
        }
      })
      // a failure here must not stop the next hour's backup
      .catch((e: unknown) => this.tell('warning', 'Backup failed', String(e)));
    return this.running;
  }

  private tell(type: 'info' | 'warning', message: string, detail: string): void {
    const win = this.o.window();
    if (win) void dialog.showMessageBox(win, { type, message, detail });
  }

  private async askForSecondFolder(): Promise<void> {
    const win = this.o.window();
    if (!win || this.settings.extraDir || this.settings.askedForExtra) return;
    this.save({ askedForExtra: true });
    const r = await dialog.showMessageBox(win, {
      type: 'question',
      message: 'Put a second copy of the backups on a USB drive?',
      detail:
        'Backups are kept in Documents on this computer. If the disk dies, only a copy on another drive saves your data. You can also choose it later from the Backup menu.',
      buttons: ['Choose folder', 'Later'],
      cancelId: 1,
    });
    if (r.response === 0) await this.chooseFolder();
  }

  async chooseFolder(): Promise<void> {
    const win = this.o.window();
    if (!win) return;
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose a folder on the USB drive',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (!r.filePaths[0]) return;
    this.save({ extraDir: r.filePaths[0] });
    await this.now(true);
  }

  async open(): Promise<void> {
    const main = this.o.mainDir();
    mkdirSync(main, { recursive: true });
    await shell.openPath(main);
  }
}
