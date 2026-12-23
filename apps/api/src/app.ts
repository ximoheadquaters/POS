import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { loginSchema } from '@ximo/shared';
import { z } from 'zod';
import type { AuthActions, VerifyToken } from './auth/types.js';
import type { Database } from './database/types.js';
import type { AssetStorage } from './storage/assets.js';
import { recordActivity } from './middleware/activity.js';
import { authenticate } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { validateBody } from './middleware/validation.js';
import { adminRouter } from './modules/admin/routes.js';
import { auditRouter } from './modules/audit/routes.js';
import { branchesRouter } from './modules/branches/routes.js';
import { customersRouter } from './modules/customers/routes.js';
import { inventoryRouter } from './modules/inventory/routes.js';
import { organizationsRouter } from './modules/organizations/routes.js';
import { platformRouter } from './modules/platform/routes.js';
import {
  brandsRouter,
  categoriesRouter,
  productsRouter,
  productUnitsRouter,
} from './modules/products/routes.js';
import { posRouter } from './modules/pos/routes.js';
import { promotionsRouter } from './modules/promotions/routes.js';
import { purchasingRouter, suppliersRouter } from './modules/purchasing/routes.js';
import { registersRouter } from './modules/registers/routes.js';
import { reportsRouter } from './modules/reports/routes.js';
import { readingsRouter } from './modules/readings/routes.js';
import { returnsRouter } from './modules/returns/routes.js';
import { salesRouter } from './modules/sales/routes.js';
import type { InvoiceSupplier } from './sales/invoice-details.js';
import { settingsRouter } from './modules/settings/routes.js';
import { stockTransfersRouter } from './modules/stock-transfers/routes.js';
import { usersRouter } from './modules/users/routes.js';
import { forbidden, serviceUnavailable } from './shared/errors.js';
import { sendData } from './shared/http.js';

export interface ServerConnectionInfo {
  storeCode: string;
  supabaseUrl: string;
  /** The public key, which is safe to send to the app. Never the service role key. */
  anonKey: string;
  version: string;
}

export interface AppDependencies {
  database: Database;
  verifyToken: VerifyToken;
  authActions: AuthActions;
  assetStorage?: AssetStorage;
  invoiceSupplier?: InvoiceSupplier;
  /** Public details the app needs to sign in to this server. */
  connection?: ServerConnectionInfo | undefined;
  /**
   * Routes that require a server-only integration and therefore cannot safely
   * run in the loopback fallback API.
   */
  disabledRoutes?: ReadonlyArray<'admin' | 'platform'>;
}

export function createApp(dependencies: AppDependencies) {
  const app = express();
  const disabledRoutes = new Set(dependencies.disabledRoutes);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: true, credentials: false }));
  app.use(express.json({ limit: '4mb' }));
  app.use((request, response, next) => {
    response.locals.requestId = request.header('x-request-id') ?? randomUUID();
    response.setHeader('x-request-id', response.locals.requestId);
    next();
  });
  app.use(
    pinoHttp({
      quietReqLogger: process.env.NODE_ENV === 'test',
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers.idempotency-key',
          'req.headers.x-platform-actor-email',
          'res.headers["set-cookie"]',
        ],
        censor: '[REDACTED]',
      },
    }),
  );

  app.get('/', (_request, response) => {
    sendData(response, {
      service: 'Ximo POS API Backend',
      status: 'online',
      version: 'v1',
      healthUrl: '/health',
      docs: 'API routes are accessible under /api/v1/*',
    });
  });

  app.get('/health', async (_request, response) => {
    await dependencies.database.query('select 1');
    sendData(response, { status: 'ok' });
  });

  // The app calls this once, after it finds the server address from the store code.
  app.get('/api/v1/connect', (_request, response, next) => {
    if (!dependencies.connection) {
      next(serviceUnavailable('CONNECT_UNAVAILABLE', 'This server does not accept store codes'));
      return;
    }
    sendData(response, dependencies.connection);
  });

  const auth = express.Router();
  auth.use(rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: 'draft-8' }));
  auth.post('/login', validateBody(loginSchema), async (request, response) => {
    sendData(
      response,
      await dependencies.authActions.login(request.body.email, request.body.password),
    );
  });
  auth.post(
    '/password-reset',
    validateBody(z.object({ email: z.email() })),
    async (request, response) => {
      await dependencies.authActions.resetPassword(request.body.email);
      sendData(response, { accepted: true });
    },
  );
  app.use('/api/v1/auth', auth);
  const unavailableRoute = (area: string) =>
    express
      .Router()
      .use((_request, _response, next) =>
        next(
          serviceUnavailable(
            'LOCAL_FALLBACK_LIMITED',
            `${area} is unavailable while the local fallback API is running`,
          ),
        ),
      );

  app.use(
    '/api/v1/platform',
    disabledRoutes.has('platform')
      ? unavailableRoute('Platform administration')
      : platformRouter(dependencies.database, dependencies.authActions),
  );
  app.use(
    '/api/v1/admin',
    disabledRoutes.has('admin')
      ? unavailableRoute('Platform administration')
      : adminRouter(dependencies.database, dependencies.verifyToken),
  );

  const protectedApi = express.Router();
  protectedApi.use(authenticate(dependencies.database, dependencies.verifyToken));
  protectedApi.use(recordActivity(dependencies.database));
  protectedApi.get('/auth/current', (request, response) => sendData(response, request.authUser));
  protectedApi.post(
    '/auth/change-password',
    validateBody(
      z.object({
        password: z.string().min(10).max(200).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/),
      }),
    ),
    async (request, response) => {
      if (!dependencies.authActions.changePassword) {
        throw new Error('Password changes are not configured');
      }
      await dependencies.authActions.changePassword(request.authUser!.id, request.body.password);
      await dependencies.database.query(
        'update profiles set must_change_password=false,updated_at=now() where id=$1',
        [request.authUser!.id],
      );
      sendData(response, { changed: true });
    },
  );
  // The app signs in with the auth server directly, then reports it here for the activity log.
  protectedApi.post('/auth/signed-in', (_request, response) =>
    sendData(response, { recorded: true }),
  );
  protectedApi.post('/auth/logout', (_request, response) =>
    sendData(response, { signedOut: true }),
  );
  protectedApi.use((request, _response, next) => {
    if (request.authUser?.mustChangePassword) {
      next(forbidden('PASSWORD_CHANGE_REQUIRED', 'Create your password before using the POS'));
      return;
    }
    next();
  });
  protectedApi.use(
    '/organizations',
    organizationsRouter(dependencies.database, dependencies.assetStorage),
  );
  protectedApi.use('/branches', branchesRouter(dependencies.database));
  protectedApi.use('/users', usersRouter(dependencies.database, dependencies.authActions));
  protectedApi.use('/categories', categoriesRouter(dependencies.database));
  protectedApi.use('/brands', brandsRouter(dependencies.database));
  protectedApi.use('/product-units', productUnitsRouter(dependencies.database));
  protectedApi.use('/products', productsRouter(dependencies.database));
  protectedApi.use('/pos', posRouter(dependencies.database));
  protectedApi.use('/promotions', promotionsRouter(dependencies.database));
  protectedApi.use('/inventory', inventoryRouter(dependencies.database));
  protectedApi.use('/stock-transfers', stockTransfersRouter(dependencies.database));
  protectedApi.use('/suppliers', suppliersRouter(dependencies.database));
  protectedApi.use('/purchase-orders', purchasingRouter(dependencies.database));
  protectedApi.use(
    '/registers',
    registersRouter(dependencies.database, dependencies.invoiceSupplier),
  );
  protectedApi.use('/shifts', registersRouter(dependencies.database, dependencies.invoiceSupplier));
  protectedApi.use('/sales', salesRouter(dependencies.database, dependencies.invoiceSupplier));
  protectedApi.use('/returns', returnsRouter(dependencies.database, dependencies.invoiceSupplier));
  protectedApi.use(
    '/readings',
    readingsRouter(dependencies.database, dependencies.invoiceSupplier),
  );
  protectedApi.use('/customers', customersRouter(dependencies.database));
  protectedApi.use('/reports', reportsRouter(dependencies.database));
  protectedApi.use('/settings', settingsRouter(dependencies.database));
  protectedApi.use('/audit', auditRouter(dependencies.database));
  app.use('/api/v1', protectedApi);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
