import { createApp } from './app.js';
import { isPublicSupabaseKey } from './auth/public-key.js';
import { createSupabaseAuth } from './auth/supabase.js';
import { loadConfig } from './config.js';
import { PostgresDatabase } from './database/postgres.js';
import { createSupabaseAssetStorage } from './storage/supabase-assets.js';

const config = loadConfig();
const database = new PostgresDatabase(config);
const auth = createSupabaseAuth(config);
const app = createApp({
  database,
  verifyToken: auth.verifyToken,
  authActions: auth.actions,
  assetStorage: createSupabaseAssetStorage(config),
  connection:
    config.STORE_CODE && isPublicSupabaseKey(config.SUPABASE_ANON_KEY)
      ? {
          storeCode: config.STORE_CODE,
          supabaseUrl: config.SUPABASE_URL,
          anonKey: config.SUPABASE_ANON_KEY,
          version: config.APP_VERSION,
        }
      : undefined,
  invoiceSupplier: {
    name: config.INVOICE_SUPPLIER_NAME,
    address: config.INVOICE_SUPPLIER_ADDRESS,
    tin: config.INVOICE_SUPPLIER_TIN,
    accreditationNumber: config.INVOICE_ACCREDITATION_NUMBER,
    accreditationIssued: config.INVOICE_ACCREDITATION_ISSUED,
    accreditationValidUntil: config.INVOICE_ACCREDITATION_VALID_UNTIL,
  },
});

const server = app.listen(config.PORT, () => {
  console.log(`Ximo POS API listening on http://localhost:${config.PORT}`);
});

async function shutdown() {
  server.close();
  await database.close();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
