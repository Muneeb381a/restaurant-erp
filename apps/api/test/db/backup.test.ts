import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backupName, backupTo, outdated, restoreFrom } from '../../src/db/backup';
import { startDb, type TestDb } from './harness';

const dir = mkdtempSync(path.join(tmpdir(), 'erp-backup-test-'));
let source: TestDb;
let target: TestDb;

async function query<T extends pg.QueryResultRow>(url: string, sqlText: string): Promise<T[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query<T>(sqlText)).rows;
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  source = await startDb(['core', 'phase2']);
  target = await startDb(['core', 'phase2']);
  await query(
    source.url,
    `INSERT INTO branches (code, name) VALUES ('MAIN', E'Sajji \\"House\\"\\nلاہور');
     INSERT INTO audit_log (branch_id, action, entity, after)
       SELECT id, 'test.sale', 'bill', '{"paisa": 9007199254740993}' FROM branches;`,
  );
}, 240_000);

afterAll(async () => {
  await source.stop();
  await target.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe('backup and restore', () => {
  const file = path.join(dir, 'b.erpbak');
  const snapshot = async (url: string) => ({
    branches: await query(url, 'SELECT * FROM branches ORDER BY code'),
    audit: await query(url, `SELECT id, after::text FROM audit_log WHERE action = 'test.sale'`),
    roles: await query(url, 'SELECT * FROM roles ORDER BY code'),
  });

  it('brings every row back exactly, and the guards work again afterwards', async () => {
    await backupTo(source.url, file);
    await query(target.url, `INSERT INTO branches (code, name) VALUES ('OLD', 'to be replaced')`);
    await restoreFrom(target.url, file);
    expect(await snapshot(target.url)).toEqual(await snapshot(source.url));
    // numbering continues after the restored rows, and history is append-only again
    await query(target.url, `INSERT INTO audit_log (action, entity) VALUES ('after', 'x')`);
    await expect(query(target.url, `DELETE FROM audit_log`)).rejects.toThrow();
    expect(
      await query(target.url, `SELECT 1 FROM audit_log WHERE action = 'backup.restore'`),
    ).toHaveLength(1);
  });

  it('refuses a cut-off or foreign file and leaves the data as it was', async () => {
    const before = await snapshot(target.url);
    const cut = path.join(dir, 'cut.erpbak');
    const bytes = readFileSync(file);
    writeFileSync(cut, bytes.subarray(0, Math.floor(bytes.length / 2)));
    await expect(restoreFrom(target.url, cut)).rejects.toThrow(/damaged/);
    writeFileSync(cut, 'not a backup');
    await expect(restoreFrom(target.url, cut)).rejects.toThrow(/damaged/);
    expect(await snapshot(target.url)).toEqual(before);
  });

  it('keeps the newest 48 files and one per day for 30 days, and touches nothing else', () => {
    const hourly = Array.from({ length: 24 * 40 }, (_, h) =>
      backupName(new Date(2026, 0, 1, h, 5)),
    );
    const gone = outdated([...hourly, 'photo.jpg', 'before-restore-2026-01-01_00-05.erpbak']);
    const kept = hourly.filter((n) => !gone.includes(n));
    expect(gone).not.toContain('photo.jpg');
    expect(gone.some((n) => n.startsWith('before-restore'))).toBe(false);
    expect(kept).toHaveLength(48 + 28); // the newest two days are inside the 48
    expect(kept).toContain('backup-2026-02-09_23-05.erpbak');
    expect(kept).toContain('backup-2026-01-11_23-05.erpbak');
    expect(kept).not.toContain('backup-2026-01-10_23-05.erpbak');
  });
});
