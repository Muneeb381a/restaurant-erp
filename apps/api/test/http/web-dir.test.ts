import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/http/app';
import { createLogger } from '../../src/shared/logger';
import type { AppContext } from '../../src/http/context';

// the app only touches the database inside routes, never while it is built or while it serves files
const ctx = { db: {}, logger: createLogger('silent') } as unknown as AppContext;

describe('serving the web app from a folder (installed program)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'webdir-'));
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'index.html'), '<html>till</html>');
  writeFileSync(path.join(dir, 'sw.js'), '//sw');
  writeFileSync(path.join(dir, 'assets', 'app-abc.js'), '//app');
  const app = createApp(ctx, { webDir: dir });

  it('serves the page at the root and for the app’s own routes', async () => {
    expect((await request(app).get('/')).text).toContain('till');
    const deep = await request(app).get('/order/12');
    expect(deep.status).toBe(200);
    expect(deep.text).toContain('till');
  });
  it('caches hashed assets for a year and never the service worker', async () => {
    expect((await request(app).get('/assets/app-abc.js')).headers['cache-control']).toContain(
      'immutable',
    );
    expect((await request(app).get('/sw.js')).headers['cache-control']).toBe('no-cache');
  });
  it('keeps unknown API addresses as API errors, not the page', async () => {
    const r = await request(app).get('/api/v1/nope');
    expect(r.status).toBe(404);
    expect(r.text).not.toContain('till');
  });
  it('serves no page when no folder is given', async () => {
    expect((await request(createApp(ctx)).get('/order/12')).status).toBe(404);
  });
});
