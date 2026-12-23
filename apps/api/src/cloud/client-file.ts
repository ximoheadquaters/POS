import { randomBytes } from 'node:crypto';
import { isPublicSupabaseKey } from '../auth/public-key.js';

/** What the owner fills in for one client's cloud. Kept in a file outside this repository. */
export const CLIENT_FIELDS = [
  ['DATABASE_URL', 'Supabase > Connect > Session pooler. Put the database password in it.'],
  ['SUPABASE_URL', 'Supabase > Settings > API. Looks like https://abcd.supabase.co'],
  ['SUPABASE_ANON_KEY', 'Supabase > Settings > API keys. The public (anon) key.'],
  ['SUPABASE_SERVICE_ROLE_KEY', 'Supabase > Settings > API keys. The secret (service_role) key.'],
  ['SERVER_URL', "The client's POS server. Looks like https://bean-bar-pos.onrender.com"],
  ['POS_WEB_URL', 'Your POS web page, the same for all clients.'],
] as const;

export const OPTIONAL_FIELDS = [
  ['DEPLOY_HOOK_URL', 'Optional. The host calls this link to install a new version.'],
  ['PLATFORM_TOKEN', 'Filled in by the setup command. Do not edit.'],
] as const;

export type ClientFile = Record<string, string>;

const CODE = /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/;
/** `shared` is the website's name for the server that existing clients share. */
const RESERVED = new Set(['shared']);

export function parseStoreCode(value: string | undefined): string {
  const code = (value ?? '').trim().toLowerCase();
  if (!CODE.test(code) || RESERVED.has(code)) {
    throw new Error(
      'Use a store code of 3 to 40 small letters, numbers, or dashes, like bean-bar.',
    );
  }
  return code;
}

export function parseClientFile(text: string): ClientFile {
  const values: ClientFile = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(line);
    if (match) values[match[1]!] = match[2]!.trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

/** Catches the two Supabase keys pasted in each other's place. */
export function checkKeys(values: ClientFile): void {
  if (!isPublicSupabaseKey(values.SUPABASE_ANON_KEY!)) {
    throw new Error('SUPABASE_ANON_KEY is not the public key. Copy the anon or publishable key.');
  }
  if (isPublicSupabaseKey(values.SUPABASE_SERVICE_ROLE_KEY!)) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY has the public key in it. Copy the secret key.');
  }
}

export function missingFields(values: ClientFile): string[] {
  return CLIENT_FIELDS.map(([name]) => name).filter((name) => !values[name]);
}

export function clientFileText(code: string, values: ClientFile = {}): string {
  const block = ([name, help]: readonly [string, string]) =>
    `# ${help}\n${name}=${values[name] ?? ''}`;
  return [
    `# Ximo POS cloud for store code: ${code}`,
    '# This file holds passwords. Never send it to anyone or put it in GitHub.',
    '',
    ...[...CLIENT_FIELDS, ...OPTIONAL_FIELDS].map((field) => `${block(field)}\n`),
  ].join('\n');
}

function origin(value: string, name: string): string {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error(`${name} must start with https://`);
  return url.origin;
}

export function serverApiUrl(values: ClientFile): string {
  return `${origin(values.SERVER_URL!, 'SERVER_URL')}/api/v1`;
}

export function inviteUrl(code: string, values: ClientFile): string {
  return `${origin(values.POS_WEB_URL!, 'POS_WEB_URL')}/accept-invitation?store=${code}`;
}

/** The settings to paste into the client's server host. */
export function serverSettings(code: string, values: ClientFile, certificate = ''): string {
  const local = isLocalDatabase(values);
  const settings: Record<string, string> = {
    NODE_ENV: 'production',
    STORE_CODE: code,
    DATABASE_URL: databaseAddress(values),
    DATABASE_SSL: local ? 'false' : 'true',
    ...(local ? {} : { DATABASE_SSL_CA: certificate.trim().replace(/\r?\n/g, '\\n') }),
    SUPABASE_URL: values.SUPABASE_URL!,
    SUPABASE_ANON_KEY: values.SUPABASE_ANON_KEY!,
    SUPABASE_SERVICE_ROLE_KEY: values.SUPABASE_SERVICE_ROLE_KEY!,
    PLATFORM_OWNER_INVITE_REDIRECT_URL: inviteUrl(code, values),
  };
  return `${Object.entries(settings)
    .map(([name, value]) => `${name}=${value}`)
    .join('\n')}\n`;
}

/** One line to paste on the admin page. It contains the server's access token. */
export function connectionKey(code: string, values: ClientFile): string {
  const content = { code, url: serverApiUrl(values), token: values.PLATFORM_TOKEN };
  return `ximo1.${Buffer.from(JSON.stringify(content)).toString('base64url')}`;
}

export function isLocalDatabase(values: ClientFile): boolean {
  return ['localhost', '127.0.0.1'].includes(new URL(values.DATABASE_URL!).hostname);
}

/** The address without its own SSL options, which would override the certificate check. */
export function databaseAddress(values: ClientFile): string {
  const url = new URL(values.DATABASE_URL!);
  for (const name of [...url.searchParams.keys()]) {
    if (name.startsWith('ssl') || name === 'uselibpqcompat') url.searchParams.delete(name);
  }
  return url.toString();
}

export function backupName(code: string, now = new Date()): string {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `${code}-${stamp}-${randomBytes(2).toString('hex')}.dump`;
}
