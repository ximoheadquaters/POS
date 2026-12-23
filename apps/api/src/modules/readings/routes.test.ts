import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Database } from '../../database/types.js';
import { errorHandler } from '../../middleware/errors.js';
import { readingsRouter } from './routes.js';

const branch = '22222222-2222-4222-8222-222222222222';
const otherBranch = '22222222-2222-4222-8222-222222222223';
const saleId = '66666666-6666-4666-8666-666666666666';

function setup(permissions: string[], sale?: { branch_id: string; number: string }) {
  const saved: unknown[][] = [];
  const lookups: unknown[][] = [];
  const database = {
    query: async (sql: string, values: unknown[]) => {
      if (sql.trim().startsWith('insert into audit_logs')) saved.push(values);
      else lookups.push(values);
      const rows = sql.includes('from sales') && sale ? [sale] : [];
      return { rows, rowCount: rows.length };
    },
  } as unknown as Database;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.authUser = {
      id: 'user',
      organization: { id: 'organization' },
      branches: [{ id: branch }, { id: otherBranch }],
      modules: ['pos'],
      permissions,
      role: 'cashier',
    } as never;
    next();
  });
  app.use(readingsRouter(database));
  app.use(errorHandler);
  const send = (body: object) =>
    request(app)
      .post('/activity')
      .send({ branchId: branch, ...body });
  return { send, saved, lookups };
}

const reprint = { action: 'document.reprinted', entity: 'sale', entityId: saleId };

describe('activity reported by a device', () => {
  it('takes the branch and number from the saved record', async () => {
    const { send, saved, lookups } = setup(['sales:create'], {
      branch_id: otherBranch,
      number: 'REAL-1',
    });
    expect((await send({ ...reprint, detail: 'FAKE-9' })).status).toBe(201);
    expect(lookups[0]).toEqual([saleId, 'organization', [branch, otherBranch], 'user', false]);
    expect(saved[0]![1]).toBe(otherBranch);
    expect(saved[0]![6]).toBe('{"detail":"REAL-1","reportedBy":"device","recordFound":true}');
    expect(saved[0]![7]).toBe('{"reportedBy":"device","recordFound":true}');
  });

  it('refuses a record the user cannot reach', async () => {
    const { send, saved } = setup(['sales:create']);
    expect((await send(reprint)).status).toBe(404);
    expect(saved).toHaveLength(0);
  });

  it('marks a sale that has not synced yet as not found', async () => {
    const { send, saved } = setup(['sales:create']);
    expect((await send({ ...reprint, entityId: undefined, detail: 'OFF-1' })).status).toBe(201);
    expect(saved[0]![7]).toBe('{"reportedBy":"device","recordFound":false}');
    expect(saved[0]![6]).toContain('OFF-1 (not checked: sale was not on the server)');
  });

  it('needs the record for a return or a reading', async () => {
    const { send, saved } = setup(['returns:create', 'shifts:close']);
    for (const entity of ['return', 'register_reading']) {
      expect((await send({ ...reprint, entity, entityId: undefined })).status).toBe(400);
    }
    expect(saved).toHaveLength(0);
  });

  it('checks the permission of each kind of record', async () => {
    const reading = { ...reprint, entity: 'register_reading' };
    expect((await setup(['sales:create']).send(reading)).status).toBe(403);
    expect((await setup(['sales:create']).send({ ...reprint, entity: 'return' })).status).toBe(403);
    expect((await setup(['shifts:close']).send(reprint)).status).toBe(403);
    // A cashier may report only their own readings; the query gets the user and this limit.
    const cashier = setup(['shifts:close']);
    expect((await cashier.send(reading)).status).toBe(404);
    expect(cashier.lookups[0]!.slice(3)).toEqual(['user', false]);
    const manager = setup(['registers:manage']);
    await manager.send(reading);
    expect(manager.lookups[0]!.slice(3)).toEqual(['user', true]);
  });

  it('checks the permission and the kind of record', async () => {
    const exported = { action: 'report.exported', entity: 'report', detail: 'file.csv' };
    expect((await setup(['sales:create']).send(exported)).status).toBe(403);
    expect((await setup(['reports:view_tax']).send(exported)).status).toBe(201);
    expect((await setup(['products:read']).send(reprint)).status).toBe(403);
    const wrong = await setup(['reports:view_tax']).send({ ...exported, entity: 'sale' });
    expect(wrong.status).toBe(400);
  });
});
