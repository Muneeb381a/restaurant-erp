/**
 * Prepares everything the installed program carries besides its own shell (docs/adr/0042-local-server-install.md):
 *
 *   resources/server/  the API as one file (+ SQL migrations + the argon2 native module)
 *   resources/web/     the web app, built in single-restaurant mode (no restaurant code in the address)
 *   resources/pg/      the PostgreSQL 16 programs (from the embedded-postgres package, Windows x64)
 *
 *   node build-server.mjs
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const api = path.join(root, 'apps', 'api');
const res = path.join(here, 'resources');
rmSync(res, { recursive: true, force: true });
mkdirSync(res, { recursive: true });

// 1. the web app without cloud mode
const web = spawnSync('pnpm', ['--filter', '@erp/web', 'build'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, VITE_MULTI_TENANT: '' },
});
if (web.status !== 0) throw new Error('web build failed');
cpSync(path.join(root, 'apps', 'web', 'dist'), path.join(res, 'web'), { recursive: true });
if (!existsSync(path.join(res, 'web', 'index.html')))
  throw new Error('web build has no index.html');

// 2. the API as one ES module
const server = path.join(res, 'server');
mkdirSync(server, { recursive: true });
await build({
  entryPoints: [path.join(api, 'src', 'local.ts')],
  outfile: path.join(server, 'local.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: ['pg-native', '@node-rs/argon2'],
  alias: { '@napi-rs/canvas': path.join(root, 'scripts', 'stubs', 'canvas-stub.mjs') },
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  minifyWhitespace: true,
  minifySyntax: true,
  keepNames: true,
  legalComments: 'none',
  logLevel: 'warning',
});
for (const dir of ['migrations', 'migrations-phase2'])
  cpSync(path.join(api, dir), path.join(server, dir), { recursive: true });
const argonPkg = createRequire(path.join(api, 'package.json')).resolve(
  '@node-rs/argon2/package.json',
);
const scope = path.resolve(path.dirname(argonPkg), '..');
const target = path.join(server, 'node_modules', '@node-rs');
mkdirSync(target, { recursive: true });
for (const name of readdirSync(scope)) {
  if (name.startsWith('argon2'))
    cpSync(path.join(scope, name), path.join(target, name), { recursive: true, dereference: true });
}
if (!readdirSync(target).some((n) => n.startsWith('argon2-')))
  throw new Error('No argon2 native binding found: was pnpm install run on this platform?');
writeFileSync(path.join(server, 'package.json'), JSON.stringify({ type: 'module' }));

// 3. PostgreSQL programs (without the graphical-tool libraries nobody here needs)
// pnpm keeps the platform package next to embedded-postgres (same node_modules folder in its store)
const epkgDir = realpathSync(path.join(here, 'node_modules', 'embedded-postgres'));
const native = path.join(path.dirname(epkgDir), '@embedded-postgres', 'windows-x64', 'native');
const pg = path.join(res, 'pg');
cpSync(native, pg, {
  recursive: true,
  dereference: true,
  filter: (src) => !/[\\/](wx[^\\/]*\.dll|testplug\.dll)$/.test(src),
});
if (!existsSync(path.join(pg, 'bin', 'postgres.exe'))) throw new Error('postgres.exe is missing');
console.log('local server resources ready');
