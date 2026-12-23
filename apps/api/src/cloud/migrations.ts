import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const FIRST = '0001_initial_schema.sql';

/** The part of a pg client this needs. One connection, because files open their own transaction. */
export interface MigrationClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export async function migrationFiles(folder: string): Promise<string[]> {
  return (await readdir(folder)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
}

/** Undefined when this tool has never set up the database. */
export async function appliedMigrations(client: MigrationClient): Promise<string[] | undefined> {
  const found = await client.query(
    "select to_regclass('ximo_cloud.migrations') is not null as ready",
  );
  if (!found.rows[0]?.ready) return undefined;
  const result = await client.query('select name from ximo_cloud.migrations order by name');
  return result.rows.map((row) => String(row.name));
}

async function hasPosTables(client: MigrationClient): Promise<boolean> {
  const result = await client.query(
    "select to_regclass('public.organizations') is not null as used",
  );
  return Boolean(result.rows[0]?.used);
}

async function createHistory(client: MigrationClient): Promise<void> {
  await client.query(
    `create schema if not exists ximo_cloud;
     create table if not exists ximo_cloud.migrations (
       name text primary key, applied_at timestamptz not null default now()
     );`,
  );
}

const record = (client: MigrationClient, name: string) =>
  client.query('insert into ximo_cloud.migrations (name) values ($1) on conflict do nothing', [
    name,
  ]);

/** Marks files as done without running them, for a database that was set up by hand. */
export async function adoptMigrations(
  client: MigrationClient,
  folder: string,
  through: string,
): Promise<string[]> {
  const files = await migrationFiles(folder);
  const last = files.indexOf(through);
  if (last < 0) throw new Error(`There is no migration file named ${through}.`);
  if (!(await hasPosTables(client))) throw new Error('This database has no POS tables to adopt.');
  if (await appliedMigrations(client)) throw new Error('This database is already managed here.');
  await createHistory(client);
  const done = files.slice(0, last + 1);
  for (const name of done) await record(client, name);
  return done;
}

export async function pendingMigrations(
  client: MigrationClient,
  folder: string,
): Promise<string[]> {
  const applied = await appliedMigrations(client);
  if (!applied && (await hasPosTables(client))) {
    throw new Error(
      'This database already has a POS, but this tool did not set it up. Use the adopt command first.',
    );
  }
  const done = new Set(applied);
  return (await migrationFiles(folder)).filter((name) => !done.has(name));
}

export async function applyMigrations(
  client: MigrationClient,
  folder: string,
  referenceFile: string,
  onApplied: (name: string) => void = () => undefined,
): Promise<string[]> {
  const pending = await pendingMigrations(client, folder);
  await createHistory(client);
  for (const name of pending) {
    try {
      await client.query(await readFile(path.join(folder, name), 'utf8'));
      // Later files extend these rows, so they must exist before those files run.
      if (name === FIRST) await client.query(await readFile(referenceFile, 'utf8'));
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw new Error(`${name} failed: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
    await record(client, name);
    onApplied(name);
  }
  return pending;
}
