import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  clientFileText,
  databaseAddress,
  isLocalDatabase,
  connectionKey,
  missingFields,
  parseClientFile,
  parseStoreCode,
  serverSettings,
} from './client-file.js';
import {
  adoptMigrations,
  applyMigrations,
  migrationFiles,
  pendingMigrations,
  type MigrationClient,
} from './migrations.js';

const SUPABASE = fileURLToPath(new URL('../../../../supabase/', import.meta.url));
const FOLDER = path.join(SUPABASE, 'migrations');
const REFERENCE = path.join(SUPABASE, 'reference-data.sql');

const VALUES = {
  DATABASE_URL: 'postgresql://postgres.abc:pw@pooler.supabase.com:5432/postgres',
  SUPABASE_URL: 'https://abc.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_x',
  SUPABASE_SERVICE_ROLE_KEY: 'secret',
  SERVER_URL: 'https://bean-bar.example.com/',
  POS_WEB_URL: 'https://pos.example.com',
  PLATFORM_TOKEN: 'token',
};

class FakeDatabase implements MigrationClient {
  ran: string[] = [];
  history: string[] | undefined;
  constructor(
    private hasTables = false,
    private failOn = '',
  ) {}
  async query(text: string, values?: unknown[]) {
    if (text.includes("ximo_cloud.migrations') is not null"))
      return { rows: [{ ready: Boolean(this.history) }] };
    if (text.includes("public.organizations') is not null"))
      return { rows: [{ used: this.hasTables }] };
    if (text.startsWith('select name')) return { rows: this.history!.map((name) => ({ name })) };
    if (text.includes('create schema if not exists ximo_cloud')) this.history ??= [];
    else if (text.startsWith('insert into ximo_cloud')) this.history!.push(String(values![0]));
    else {
      if (this.failOn && text.includes(this.failOn)) throw new Error('boom');
      this.ran.push(text);
      this.hasTables = true;
    }
    return { rows: [] };
  }
}

describe('client file', () => {
  it('accepts simple store codes only', () => {
    expect(parseStoreCode(' Bean-Bar ')).toBe('bean-bar');
    for (const bad of ['', 'ab', '-bean', 'bean bar', '../x', 'shared'])
      expect(() => parseStoreCode(bad)).toThrow();
  });

  it('survives being saved and read again', () => {
    const read = parseClientFile(clientFileText('bean-bar', VALUES));
    expect(read).toMatchObject(VALUES);
    expect(missingFields(read)).toEqual([]);
    expect(missingFields({ ...read, SERVER_URL: '' })).toEqual(['SERVER_URL']);
  });

  it('writes server settings with the store code and an encrypted database connection', () => {
    const settings = parseClientFile(serverSettings('bean-bar', VALUES, 'line1\r\nline2\n'));
    expect(settings).toMatchObject({
      STORE_CODE: 'bean-bar',
      DATABASE_SSL: 'true',
      DATABASE_SSL_CA: 'line1\\nline2',
      PLATFORM_OWNER_INVITE_REDIRECT_URL:
        'https://pos.example.com/accept-invitation?store=bean-bar',
    });
    expect(settings).not.toHaveProperty('PLATFORM_TOKEN');
  });

  it('ignores address options that would turn off the certificate check', () => {
    const values = {
      ...VALUES,
      DATABASE_URL: `${VALUES.DATABASE_URL}?sslmode=no-verify&options=x`,
    };
    expect(databaseAddress(values)).toBe(`${VALUES.DATABASE_URL}?options=x`);
    expect(isLocalDatabase(values)).toBe(false);
    expect(isLocalDatabase({ DATABASE_URL: 'postgresql://a:b@127.0.0.1:5432/x' })).toBe(true);
  });

  it('makes a connection key the website can read', () => {
    const [prefix, body] = connectionKey('bean-bar', VALUES).split('.');
    expect(prefix).toBe('ximo1');
    expect(JSON.parse(Buffer.from(body!, 'base64url').toString())).toEqual({
      code: 'bean-bar',
      url: 'https://bean-bar.example.com/api/v1',
      token: 'token',
    });
    expect(() =>
      connectionKey('bean-bar', { ...VALUES, SERVER_URL: 'http://bean-bar.example.com' }),
    ).toThrow('https');
  });
});

describe('migrations', () => {
  it('runs every file once, with the reference data after the first', async () => {
    const database = new FakeDatabase();
    const files = await migrationFiles(FOLDER);
    expect(await applyMigrations(database, FOLDER, REFERENCE)).toEqual(files);
    expect(database.ran).toHaveLength(files.length + 1);
    expect(database.ran[1]).toContain('Modules, plans, and permissions');
    expect(await applyMigrations(database, FOLDER, REFERENCE)).toEqual([]);
  });

  it('stops at a failed file and continues from it next time', async () => {
    const database = new FakeDatabase(false, 'lock_reference');
    const broken = new FakeDatabase(false, 'had no row level security');
    await applyMigrations(database, FOLDER, REFERENCE);
    await expect(applyMigrations(broken, FOLDER, REFERENCE)).rejects.toThrow(
      '0047_lock_reference_tables.sql failed: boom',
    );
    expect(broken.history).not.toContain('0047_lock_reference_tables.sql');
    expect((await pendingMigrations(broken, FOLDER))[0]).toBe('0047_lock_reference_tables.sql');
  });

  it('refuses a POS database it did not set up until it is adopted', async () => {
    const database = new FakeDatabase(true);
    await expect(pendingMigrations(database, FOLDER)).rejects.toThrow('adopt');
    await adoptMigrations(database, FOLDER, '0041_registered_website_clients.sql');
    expect((await pendingMigrations(database, FOLDER))[0]).toBe('0042_invoice_details.sql');
  });
});
