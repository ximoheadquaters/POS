import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { recordActivity } from './activity.js';

function appWith(query: ReturnType<typeof vi.fn>, status = 200) {
  const app = express();
  app.use(express.json());
  app.use((incoming, _response, next) => {
    incoming.authUser = { id: 'actor', organization: { id: 'org' }, branches: [] } as never;
    next();
  });
  app.use(recordActivity({ query } as never));
  const router = express.Router();
  router.patch('/me/pin', (_request, response) => void response.status(status).json({ data: {} }));
  router.patch('/:id', (_request, response) => void response.status(status).json({ data: {} }));
  router.get('/:id', (_request, response) => void response.json({ data: {} }));
  app.use(['/customers', '/users'], router);
  return app;
}

const id = '8c0f30e0-df34-40b8-81e1-a817a4030c24';

describe('recordActivity', () => {
  it('records who changed what, with the values', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await request(appWith(query)).patch(`/customers/${id}`).send({ name: 'Ana' }).expect(200);
    expect(query.mock.calls[0]![1]).toEqual([
      'org',
      null,
      'actor',
      'customer.updated',
      'customer',
      id,
      '{"name":"Ana"}',
    ]);
  });

  it.each([`/customers/${id}/`, `/CUSTOMERS/${id}`])('also records %s', async (path) => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await request(appWith(query)).patch(path).send({ name: 'A\u0000na' }).expect(200);
    expect(query.mock.calls[0]![1]).toContain('customer.updated');
    expect(query.mock.calls[0]![1]).toContain('{"name":"Ana"}');
  });

  it('never records a PIN', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await request(appWith(query)).patch('/users/me/pin').send({ pin: '1234' }).expect(200);
    expect(query.mock.calls[0]![1]).toContain('user.pin_updated');
    expect(JSON.stringify(query.mock.calls)).not.toContain('1234');
  });

  it('skips reads and failed changes, and still answers when the record fails', async () => {
    const query = vi.fn().mockRejectedValue(new Error('down'));
    await request(appWith(query)).get(`/customers/${id}`).expect(200);
    await request(appWith(query, 409)).patch(`/customers/${id}`).send({}).expect(409);
    expect(query).not.toHaveBeenCalled();
    await request(appWith(query)).patch(`/customers/${id}`).send({}).expect(200);
  });
});
