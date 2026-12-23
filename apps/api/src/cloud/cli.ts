/* Sets up and updates one separate cloud per client. See docs/individual-cloud.md. */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createPlatformToken } from '../platform/token.js';
import {
  backupName,
  checkKeys,
  clientFileText,
  databaseAddress,
  isLocalDatabase,
  connectionKey,
  inviteUrl,
  missingFields,
  parseClientFile,
  parseStoreCode,
  serverApiUrl,
  serverSettings,
  type ClientFile,
} from './client-file.js';
import { adoptMigrations, applyMigrations, pendingMigrations } from './migrations.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations');
const REFERENCE = path.join(ROOT, 'supabase', 'reference-data.sql');
const FOLDER = process.env.XIMO_CLIENTS_DIR || path.join(homedir(), 'XimoClients');
const SUFFIX = '.cloud.env';
const CERTIFICATE = process.env.XIMO_DB_CA || path.join(FOLDER, 'supabase-ca.crt');

const say = (text = '') => console.log(text);
const fileFor = (code: string) => path.join(FOLDER, `${code}${SUFFIX}`);

async function readClient(code: string): Promise<ClientFile> {
  const file = fileFor(code);
  if (!existsSync(file)) throw new Error(`No client file yet. Run: npm run cloud -- new ${code}`);
  const values = parseClientFile(await readFile(file, 'utf8'));
  const missing = missingFields(values);
  if (missing.length) throw new Error(`Fill in ${missing.join(', ')} in ${file}`);
  checkKeys(values);
  serverApiUrl(values);
  inviteUrl(code, values);
  return values;
}

/** Only this user may open the folder: it holds passwords and copies of client data. */
async function privateFolder(folder: string) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
}

function requireCertificate() {
  if (!existsSync(CERTIFICATE)) {
    throw new Error(
      `Download the certificate from Supabase > Database > Settings > SSL and save it as ${CERTIFICATE}`,
    );
  }
}

async function withDatabase<T>(values: ClientFile, work: (client: pg.Client) => Promise<T>) {
  const local = isLocalDatabase(values);
  if (!local) requireCertificate();
  const client = new pg.Client({
    connectionString: databaseAddress(values),
    connectionTimeoutMillis: 15_000,
    ssl: local ? false : { ca: await readFile(CERTIFICATE, 'utf8'), rejectUnauthorized: true },
  });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Dumps the POS tables with Docker's pg_dump. The address goes through the environment, not the command line. */
async function backup(code: string, values: ClientFile): Promise<string> {
  const folder = path.join(FOLDER, 'backups');
  await privateFolder(FOLDER);
  await privateFolder(folder);
  const local = isLocalDatabase(values);
  if (!local) requireCertificate();
  const name = backupName(code);
  const address = databaseAddress(values).replace(
    /@(localhost|127\.0\.0\.1)([:/])/,
    '@host.docker.internal$2',
  );
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '-e',
      'XIMO_DATABASE',
      '-v',
      `${folder}:/backup`,
      ...(local
        ? []
        : [
            '-v',
            `${path.resolve(CERTIFICATE)}:/ca.crt:ro`,
            '-e',
            'PGSSLMODE=verify-full',
            '-e',
            'PGSSLROOTCERT=/ca.crt',
          ]),
      ...(process.getuid && process.getgid
        ? ['--user', `${process.getuid()}:${process.getgid()}`]
        : []),
      process.env.XIMO_PG_IMAGE || 'postgres:17-alpine',
      'sh',
      '-c',
      `umask 077 && pg_dump "$XIMO_DATABASE" -Fc -n public -n auth -n ximo_cloud -f "/backup/${name}"`,
    ],
    { env: { ...process.env, XIMO_DATABASE: address }, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(
      `The backup failed, so nothing was changed. Start Docker Desktop and try again.\n${(result.stderr || result.error?.message || '').trim()}`,
    );
  }
  return path.join(folder, name);
}

async function serverStatus(values: ClientFile): Promise<{ code: string; version: string } | null> {
  try {
    const response = await fetch(`${serverApiUrl(values)}/connect`, {
      signal: AbortSignal.timeout(60_000),
    });
    const body = (await response.json()) as {
      data?: { storeCode?: string; version?: string };
    };
    return response.ok && body.data
      ? { code: body.data.storeCode ?? '', version: body.data.version ?? '' }
      : null;
  } catch {
    return null;
  }
}

async function createClientFile(code: string) {
  const file = fileFor(code);
  if (existsSync(file)) throw new Error(`This client file already exists: ${file}`);
  await privateFolder(FOLDER);
  const web = process.env.XIMO_POS_WEB_URL ?? '';
  await writeFile(file, clientFileText(code, { POS_WEB_URL: web }), { mode: 0o600 });
  say(`Created ${file}`);
  say('Open it, fill in each line, and save it. Then run:');
  say(`  npm run cloud -- setup ${code}`);
}

async function setup(code: string) {
  const values = await readClient(code);
  await withDatabase(values, async (client) => {
    const done = await applyMigrations(client, MIGRATIONS, REFERENCE, (name) => say(`  ${name}`));
    say(
      done.length ? `Database ready (${done.length} files).` : 'Database was already up to date.',
    );
    if (!values.PLATFORM_TOKEN) {
      const token = createPlatformToken();
      await client.query(
        `insert into platform_api_clients (name,token_prefix,token_hash,scopes)
         values ($1,$2,$3,$4)`,
        [
          'Ximo admin page',
          token.tokenPrefix,
          token.tokenHash,
          ['platform:read', 'platform:write'],
        ],
      );
      values.PLATFORM_TOKEN = token.token;
      await writeFile(fileFor(code), clientFileText(code, values), { mode: 0o600 });
      say('Access token created.');
    }
  });
  const settings = path.join(FOLDER, `${code}.server.env`);
  const certificate = isLocalDatabase(values) ? '' : await readFile(CERTIFICATE, 'utf8');
  await writeFile(settings, serverSettings(code, values, certificate), { mode: 0o600 });

  const status = await serverStatus(values);
  if (status?.code === code) {
    say(`Server is online (version ${status.version}).`);
    say();
    say('Paste this connection key on your admin page. Keep it secret:');
    say(connectionKey(code, values));
    return;
  }
  say();
  say(
    status
      ? `The server at ${values.SERVER_URL} answers with store code "${status.code}", not "${code}".`
      : `The server at ${values.SERVER_URL} is not online yet.`,
  );
  say(`1. On the client's host, paste the settings from ${settings}`);
  say(`2. In Supabase > Authentication > URL Configuration, set Site URL and Redirect URL to:`);
  say(`   ${inviteUrl(code, values)}`);
  say('3. Start the server, then run this command again to get the connection key.');
}

async function update(code: string) {
  const values = await readClient(code);
  const pending = await withDatabase(values, (client) => pendingMigrations(client, MIGRATIONS));
  if (pending.length) {
    say(`  Backup: ${await backup(code, values)}`);
    await withDatabase(values, (client) =>
      applyMigrations(client, MIGRATIONS, REFERENCE, (name) => say(`  ${name}`)),
    );
  } else {
    say('  Database is up to date.');
  }
  if (!values.DEPLOY_HOOK_URL) {
    say('  No DEPLOY_HOOK_URL. Start the new server version by hand on the host.');
    return;
  }
  const response = await fetch(values.DEPLOY_HOOK_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`The host refused the update (${response.status}).`);
  say('  The host is installing the new server. Run check in a few minutes.');
}

async function check(code: string) {
  const values = await readClient(code);
  const pending = await withDatabase(values, (client) => pendingMigrations(client, MIGRATIONS));
  const status = await serverStatus(values);
  say(`  Server: ${status ? `online, version ${status.version}` : 'NOT ONLINE'}`);
  say(`  Database: ${pending.length ? `${pending.length} updates waiting` : 'up to date'}`);
  if (status && status.code !== code) throw new Error(`Its store code is "${status.code}".`);
  if (!status) throw new Error('The server is not online.');
}

async function adopt(code: string, through: string | undefined) {
  if (!through) throw new Error('Add the last migration file that this database already has.');
  const values = await readClient(code);
  const done = await withDatabase(values, (client) => adoptMigrations(client, MIGRATIONS, through));
  say(`Marked ${done.length} files as already done.`);
}

/** Runs for one client or, with "all", for every client. One failure does not stop the others. */
async function forClients(target: string | undefined, work: (code: string) => Promise<void>) {
  const codes =
    target === 'all'
      ? (existsSync(FOLDER) ? await readdir(FOLDER) : [])
          .filter((name) => name.endsWith(SUFFIX))
          .map((name) => name.slice(0, -SUFFIX.length))
          .sort()
      : [parseStoreCode(target)];
  if (!codes.length) throw new Error(`There are no client files in ${FOLDER}`);
  const failed: string[] = [];
  for (const code of codes) {
    say(code);
    try {
      await work(code);
    } catch (error) {
      failed.push(code);
      say(`  PROBLEM: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failed.length) throw new Error(`Needs attention: ${failed.join(', ')}`);
}

const [command, target, extra] = process.argv.slice(2);
try {
  if (command === 'new') await createClientFile(parseStoreCode(target));
  else if (command === 'setup') await setup(parseStoreCode(target));
  else if (command === 'adopt') await adopt(parseStoreCode(target), extra);
  else if (command === 'update') await forClients(target, update);
  else if (command === 'check') await forClients(target, check);
  else {
    say('npm run cloud -- new <code>       make a client file to fill in');
    say('npm run cloud -- setup <code>     prepare the database and get the connection key');
    say('npm run cloud -- update <code>    back up, then update one client (or: all)');
    say('npm run cloud -- check <code>     see if one client is healthy (or: all)');
    say('npm run cloud -- adopt <code> <last-file>   manage a database that already exists');
  }
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
