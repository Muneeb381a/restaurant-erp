import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';

/**
 * The restaurant's own server, run by the installed program (docs/adr/0042-local-server-install.md):
 * PostgreSQL 16 (its programs ship inside the installer) + the API, which also serves the till's web page.
 * Everything lives on this computer; nothing here needs the internet.
 */
export interface LocalPaths {
  /** The installer's read-only resources (pg/, server/, web/). */
  resources: string;
  /** Per-user writable folder: the database, logs and secrets. */
  data: string;
  /** The program that runs the API as plain Node (Electron itself, in "run as node" mode). */
  node: string;
}

interface Secrets {
  jwtSecret: string;
  pgPassword: string;
  pgPort: number;
  apiPort: number;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '127.0.0.1');
  });
}
async function firstFreePort(from: number): Promise<number> {
  for (let p = from; p < from + 50; p++) if (await portFree(p)) return p;
  throw new Error(`No free port near ${from}`);
}

export class LocalServer {
  private pg: ChildProcess | null = null;
  private api: ChildProcess | null = null;
  private secrets!: Secrets;
  private stopping = false;

  constructor(private readonly p: LocalPaths) {}

  private get pgBin(): string {
    return join(this.p.resources, 'pg', 'bin');
  }
  private get pgData(): string {
    return join(this.p.data, 'pgdata');
  }
  private get serverDir(): string {
    return join(this.p.resources, 'server');
  }
  private get secretsFile(): string {
    return join(this.p.data, 'local.json');
  }
  get url(): string {
    return `http://127.0.0.1:${this.secrets.apiPort}`;
  }
  private get databaseUrl(): string {
    const s = this.secrets;
    return `postgres://erp:${s.pgPassword}@127.0.0.1:${s.pgPort}/postgres`;
  }

  /** Generates the passwords once; the ports are kept unless something else took them. */
  private async loadSecrets(): Promise<void> {
    mkdirSync(this.p.data, { recursive: true });
    let s: Partial<Secrets> = {};
    if (existsSync(this.secretsFile)) {
      try {
        s = JSON.parse(readFileSync(this.secretsFile, 'utf8')) as Partial<Secrets>;
      } catch {
        s = {};
      }
    }
    // an existing database cannot be opened without its password: never regenerate it when pgdata exists
    if (!s.pgPassword && existsSync(join(this.pgData, 'PG_VERSION')))
      throw new Error('The database folder exists but its password file is missing');
    const next: Secrets = {
      jwtSecret: s.jwtSecret ?? randomBytes(48).toString('base64'),
      pgPassword: s.pgPassword ?? randomBytes(24).toString('hex'),
      pgPort:
        s.pgPort && (this.pg || (await portFree(s.pgPort))) ? s.pgPort : await firstFreePort(54329),
      apiPort: s.apiPort && (await portFree(s.apiPort)) ? s.apiPort : await firstFreePort(18090),
    };
    this.secrets = next;
    writeFileSync(this.secretsFile, JSON.stringify(next), 'utf8');
  }

  private log(name: string): ReturnType<typeof createWriteStream> {
    mkdirSync(join(this.p.data, 'logs'), { recursive: true });
    return createWriteStream(join(this.p.data, 'logs', name), { flags: 'a' });
  }

  private initDatabase(): void {
    if (existsSync(join(this.pgData, 'PG_VERSION'))) return;
    const pwfile = join(this.p.data, 'pw.tmp');
    writeFileSync(pwfile, this.secrets.pgPassword, 'utf8');
    try {
      const r = spawnSync(
        join(this.pgBin, 'initdb.exe'),
        [
          '-D',
          this.pgData,
          '-U',
          'erp',
          '--pwfile',
          pwfile,
          '--auth=scram-sha-256',
          '-E',
          'UTF8',
          '--locale=C',
        ],
        { encoding: 'utf8', windowsHide: true },
      );
      if (r.status !== 0) {
        rmSync(this.pgData, { recursive: true, force: true }); // never leave a half-made database behind
        throw new Error(`Could not create the database: ${r.stderr || r.stdout}`);
      }
    } finally {
      rmSync(pwfile, { force: true });
    }
  }

  private startPostgres(): Promise<void> {
    return new Promise((resolve, reject) => {
      const out = this.log('postgres.log');
      const child = spawn(
        join(this.pgBin, 'postgres.exe'),
        [
          '-D',
          this.pgData,
          '-p',
          String(this.secrets.pgPort),
          '-c',
          'listen_addresses=127.0.0.1',
          '-c',
          'max_connections=60',
        ],
        { windowsHide: true },
      );
      this.pg = child;
      let ready = false;
      const onData = (b: Buffer): void => {
        out.write(b);
        if (!ready && b.toString().includes('ready to accept connections')) {
          ready = true;
          resolve();
        }
      };
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);
      child.once('exit', (code) => {
        this.pg = null;
        if (!ready)
          reject(new Error(`The database stopped at start (code ${code}). See logs/postgres.log`));
      });
      setTimeout(() => {
        if (!ready) reject(new Error('The database did not start in time. See logs/postgres.log'));
      }, 90_000).unref();
    });
  }

  /** Runs one `local.mjs` command: JSON goes in on stdin, one line of JSON comes back. */
  private command<T extends { ok: boolean; error?: string }>(
    name: 'prepare' | 'backup' | 'restore',
    input?: unknown,
  ): Promise<T> {
    return new Promise((resolve) => {
      const child = spawn(this.p.node, [join(this.serverDir, 'local.mjs'), name], {
        cwd: this.serverDir,
        windowsHide: true,
        env: this.env(),
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (b: Buffer) => (out += b.toString()));
      child.stderr.on('data', (b: Buffer) => (err += b.toString()));
      child.once('exit', () => {
        try {
          const line = out.trim().split('\n').filter(Boolean).pop() ?? '';
          resolve(JSON.parse(line) as T);
        } catch {
          resolve({ ok: false, error: err.slice(-500) || 'The step gave no answer' } as T);
        }
      });
      child.stdin.end(input ? JSON.stringify(input) : '');
    });
  }

  /** Migrations, and (given the first-run form) the branch and the owner. */
  prepare(
    form?: unknown,
  ): Promise<{ ok: boolean; created?: boolean; hasBranch?: boolean; error?: string }> {
    return this.command('prepare', form);
  }

  /** The database must be running. The first folder gets the file, the others a copy. */
  backup(
    dirs: string[],
    prefix?: string,
  ): Promise<{ ok: boolean; file?: string; warnings?: string[]; error?: string }> {
    return this.command('backup', { dirs, prefix });
  }

  /** `checkOnly` verifies the owner's password without touching the data. */
  restore(input: {
    file: string;
    username: string;
    password: string;
    checkOnly?: boolean;
  }): Promise<{ ok: boolean; error?: string }> {
    return this.command('restore', input);
  }

  /** Stops the API and waits for it to be gone, leaving the database up (for a restore). */
  stopApi(): Promise<void> {
    const api = this.api;
    if (!api) return Promise.resolve();
    this.stopping = true;
    return new Promise((resolve) => {
      api.once('exit', () => {
        this.stopping = false;
        resolve();
      });
      api.kill();
    });
  }

  private env(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      DATABASE_URL: this.databaseUrl,
      JWT_SECRET: this.secrets.jwtSecret,
      PORT: String(this.secrets.apiPort),
      WEB_DIR: join(this.p.resources, 'web'),
      ERP_API_ROOT: this.serverDir,
      EMBEDDED_WORKER: 'true',
      LOG_LEVEL: 'info',
    };
  }

  private startApi(): Promise<void> {
    return new Promise((resolve, reject) => {
      const out = this.log('api.log');
      const child = spawn(this.p.node, [join(this.serverDir, 'local.mjs')], {
        cwd: this.serverDir,
        windowsHide: true,
        env: this.env(),
      });
      this.api = child;
      child.stdout.on('data', (b: Buffer) => out.write(b));
      child.stderr.on('data', (b: Buffer) => out.write(b));
      let up = false;
      child.once('exit', (code) => {
        this.api = null;
        if (!up && !this.stopping)
          reject(new Error(`The server stopped at start (code ${code}). See logs/api.log`));
      });
      void (async () => {
        for (let i = 0; i < 120 && !this.stopping; i++) {
          if (!this.api) return;
          if (await this.healthy()) {
            up = true;
            resolve();
            return;
          }
          await wait(500);
        }
        if (!up) reject(new Error('The server did not answer in time. See logs/api.log'));
      })();
    });
  }

  private healthy(): Promise<boolean> {
    return new Promise((resolve) => {
      const req = http.get(`${this.url}/health`, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.on('error', () => resolve(false));
      req.setTimeout(2000, () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  /** Database up, migrated. Returns whether the restaurant has been set up yet (first run asks for the owner). */
  async startDatabase(): Promise<{ hasBranch: boolean }> {
    await this.loadSecrets();
    if (!this.pg) {
      this.initDatabase();
      await this.startPostgres();
    }
    const r = await this.prepare();
    if (!r.ok) throw new Error(`The database could not be prepared: ${r.error ?? ''}`);
    return { hasBranch: !!r.hasBranch };
  }

  async startServer(): Promise<void> {
    if (!this.api) await this.startApi();
  }

  /** Stops the API, then the database the polite way (so the next start needs no crash recovery). */
  async stop(): Promise<void> {
    this.stopping = true;
    this.api?.kill();
    if (existsSync(join(this.pgData, 'postmaster.pid'))) {
      spawnSync(
        join(this.pgBin, 'pg_ctl.exe'),
        ['stop', '-D', this.pgData, '-m', 'fast', '-w', '-t', '20'],
        {
          windowsHide: true,
          timeout: 30_000,
        },
      );
    }
    this.pg = null;
  }
}
