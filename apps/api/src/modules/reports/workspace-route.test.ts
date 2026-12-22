import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import type { Database } from '../../database/types.js';
import { errorHandler } from '../../middleware/errors.js';
import { result, testUser } from '../../test/fakes.js';
import { reportsRouter } from './routes.js';

class ParameterCheckingDatabase implements Database {
  readonly statements: string[] = [];

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<T>> {
    this.statements.push(text.replace(/\s+/g, ' ').trim());
    const parameterNumbers = [...text.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]));
    const requiredParameters = parameterNumbers.length > 0 ? Math.max(...parameterNumbers) : 0;
    if (requiredParameters !== values.length) {
      throw new Error(
        `Query parameter mismatch: supplied ${values.length}, query requires ${requiredParameters}`,
      );
    }
    return result([] as T[]);
  }

  async transaction<T>(work: (transaction: Database) => Promise<T>): Promise<T> {
    return work(this);
  }

  async close(): Promise<void> {}
}

describe('Reports workspace route', () => {
  it('opens the tax report only with tax permission and for an allowed branch', async () => {
    const open = async (permissions: string[], otherBranch = false) => {
      const database = new ParameterCheckingDatabase();
      const authUser = testUser({
        modules: ['reports'],
        permissions: permissions as ReturnType<typeof testUser>['permissions'],
      });
      const app = express();
      app.use((request_, _response, next) => {
        request_.authUser = authUser;
        next();
      });
      app.use('/reports', reportsRouter(database));
      app.use(errorHandler);
      const branchId = otherBranch
        ? '99999999-9999-4999-8999-999999999999'
        : authUser.branches[0]!.id;
      const response = await request(app).get(
        `/reports/tax?from=2026-12-01&to=2026-12-31&branchId=${branchId}`,
      );
      return { status: response.status, queries: database.statements.length };
    };

    expect(await open(['reports:read', 'reports:view_tax'])).toEqual({ status: 200, queries: 4 });
    expect(await open(['reports:read'])).toEqual({ status: 403, queries: 0 });
    expect(await open(['reports:read', 'reports:view_tax'], true)).toEqual({
      status: 403,
      queries: 0,
    });
  });

  it('keeps every workspace SQL statement aligned with its supplied scope parameters', async () => {
    const database = new ParameterCheckingDatabase();
    const authUser = testUser({
      role: 'owner',
      modules: ['dashboard', 'reports'],
      permissions: [
        'reports:read',
        'reports:view_all_branches',
        'reports:view_cost',
        'reports:view_profit',
      ],
    });
    const app = express();
    app.use((request_, _response, next) => {
      request_.authUser = authUser;
      next();
    });
    app.use('/reports', reportsRouter(database));
    app.use(errorHandler);

    const response = await request(app).get(
      `/reports/workspace?from=2026-07-15&to=2026-08-13&branchId=${authUser.branches[0]!.id}`,
    );

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
  });

  it('limits every summary query to the selected branch', async () => {
    const database = new ParameterCheckingDatabase();
    const authUser = testUser({
      role: 'owner',
      modules: ['dashboard', 'reports'],
      permissions: ['reports:read', 'reports:view_all_branches'],
    });
    const app = express();
    app.use((request_, _response, next) => {
      request_.authUser = authUser;
      next();
    });
    app.use('/reports', reportsRouter(database));
    app.use(errorHandler);

    const response = await request(app).get(
      `/reports/summary?from=2026-08-13T00:00:00Z&to=2026-08-14T00:00:00Z&branchId=${authUser.branches[0]!.id}`,
    );

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ salesByHour: [], cashShort: [] });
    expect(database.statements).toHaveLength(7);
    for (const statement of database.statements) expect(statement).toMatch(/::uuid is null or/);
  });

  it('groups historical sales by the product’s current category', async () => {
    const database = new ParameterCheckingDatabase();
    const authUser = testUser({
      role: 'owner',
      modules: ['dashboard', 'reports'],
      permissions: ['reports:read', 'reports:view_all_branches'],
    });
    const app = express();
    app.use((request_, _response, next) => {
      request_.authUser = authUser;
      next();
    });
    app.use('/reports', reportsRouter(database));
    app.use(errorHandler);

    const response = await request(app).get(
      `/reports/workspace?from=2026-07-15&to=2026-08-13&branchId=${authUser.branches[0]!.id}`,
    );

    expect(response.status).toBe(200);
    const categorySalesQuery = database.statements.find(
      (statement) =>
        statement.includes("coalesce(c.name,'Uncategorized') as name") &&
        statement.includes('from sale_items si'),
    );
    expect(categorySalesQuery).toContain('join products p on p.id=si.product_id');
    expect(categorySalesQuery).toContain('left join categories c on c.id=p.category_id');
    expect(categorySalesQuery).toContain('group by c.id,c.name');
  });
});
