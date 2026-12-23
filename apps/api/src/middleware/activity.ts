import type { RequestHandler } from 'express';
import type { Queryable } from '../database/types.js';

/**
 * Changes that do not write their own activity record. The BIR asks for a log of every action,
 * with who did it, when, and the values involved.
 */
const RULES: Array<{ method: RegExp; path: RegExp; action: string; entity: string }> = [
  { method: /POST/, path: /^\/customers\/?$/, action: 'customer.created', entity: 'customer' },
  { method: /PATCH/, path: /^\/customers\/[^/]+$/, action: 'customer.updated', entity: 'customer' },
  { method: /POST/, path: /^\/promotions\/?$/, action: 'promotion.created', entity: 'promotion' },
  {
    method: /POST|PUT/,
    path: /^\/promotions\/[^/]+(\/toggle)?$/,
    action: 'promotion.updated',
    entity: 'promotion',
  },
  {
    method: /POST/,
    path: /^\/(registers|shifts)\/?$/,
    action: 'register.created',
    entity: 'register',
  },
  { method: /POST/, path: /^\/categories\/?$/, action: 'category.created', entity: 'category' },
  {
    method: /PATCH/,
    path: /^\/categories\/[^/]+$/,
    action: 'category.updated',
    entity: 'category',
  },
  { method: /POST/, path: /^\/brands\/?$/, action: 'brand.created', entity: 'brand' },
  { method: /PATCH/, path: /^\/brands\/[^/]+$/, action: 'brand.updated', entity: 'brand' },
  { method: /POST/, path: /^\/product-units\/?$/, action: 'unit.created', entity: 'product_unit' },
  {
    method: /PATCH/,
    path: /^\/product-units\/[^/]+$/,
    action: 'unit.updated',
    entity: 'product_unit',
  },
  {
    method: /POST/,
    path: /^\/stock-transfers\/?$/,
    action: 'stock_transfer.created',
    entity: 'stock_transfer',
  },
  {
    method: /POST/,
    path: /^\/stock-transfers\/[^/]+\/receive$/,
    action: 'stock_transfer.received',
    entity: 'stock_transfer',
  },
  {
    method: /POST/,
    path: /^\/stock-transfers\/[^/]+\/cancel$/,
    action: 'stock_transfer.cancelled',
    entity: 'stock_transfer',
  },
  { method: /PATCH/, path: /^\/users\/me\/pin$/, action: 'user.pin_updated', entity: 'user' },
  {
    method: /POST/,
    path: /^\/auth\/change-password$/,
    action: 'user.password_changed',
    entity: 'user',
  },
  { method: /POST/, path: /^\/auth\/signed-in$/, action: 'user.signed_in', entity: 'user' },
  { method: /POST/, path: /^\/auth\/logout$/, action: 'user.signed_out', entity: 'user' },
];

const BRANCH_TABLES: Partial<Record<string, string>> = {
  customer: 'customers',
  promotion: 'promotions',
  register: 'registers',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Records the change before the reply is sent. A failed record never breaks finished work. */
export function recordActivity(database: Queryable): RequestHandler {
  return (request, response, next) => {
    // Express also accepts capital letters and a slash at the end, so the rules must too.
    const path = request.path.toLowerCase().replace(/\/+$/, '');
    const rule = RULES.find(
      (item) =>
        new RegExp(`^(${item.method.source})$`).test(request.method) && item.path.test(path),
    );
    if (!rule) return next();
    // Routers shorten request.path while they handle a request, so take the ID from it now.
    const pathId = path.split('/')[2];
    const send = response.json.bind(response);
    response.json = (body: unknown) => {
      const user = request.authUser;
      if (!user || response.statusCode >= 400) return send(body);
      const {
        pin: _pin,
        password: _password,
        ...values
      } = (request.body ?? {}) as Record<string, unknown>;
      const created = (body as { data?: { id?: string } } | null)?.data?.id;
      const entityId = [rule.entity === 'user' ? user.id : created, pathId].find(
        (id) => id && UUID.test(id),
      );
      const branchId = user.branches.find((branch) => branch.id === values.branchId)?.id;
      // The branch of the record itself, because the request does not always name it.
      const table = BRANCH_TABLES[rule.entity];
      const branch = table
        ? `coalesce((select t.branch_id from ${table} t
             where t.id=$6::uuid and t.organization_id=$1::uuid),$2::uuid)`
        : '$2::uuid';
      database
        .query(
          `insert into audit_logs (
            organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data
           ) values ($1,${branch},$3,$4,$5,$6::uuid,$7::jsonb)`,
          [
            user.organization.id,
            branchId ?? null,
            user.id,
            rule.action,
            rule.entity,
            entityId ?? null,
            // The database cannot store this character, and one must not hide a change.
            JSON.stringify(values).replaceAll('\\u0000', ''),
          ],
        )
        .catch((error: unknown) => request.log?.error({ err: error }, 'activity was not recorded'))
        .finally(() => send(body));
      return response;
    };
    next();
  };
}
