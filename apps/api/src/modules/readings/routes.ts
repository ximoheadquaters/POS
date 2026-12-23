import { Router } from 'express';
import {
  journalText,
  STATUTORY_DISCOUNT_KINDS,
  STATUTORY_DISCOUNTS,
  uuidSchema,
} from '@ximo/shared';
import { z } from 'zod';
import type { Database } from '../../database/types.js';
import { requireBranchAccess, requireAnyModule, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validation.js';
import { forbidden, notFound } from '../../shared/errors.js';
import { sendData } from '../../shared/http.js';
import {
  buildInvoiceDetails,
  INVOICE_SOURCE_COLUMNS,
  type InvoiceSource,
  type InvoiceSupplier,
} from '../../sales/invoice-details.js';
import { loadJournal, READING_COLUMNS } from '../../readings/journal.js';
import { assertDays, journalTitle, ReadingService } from '../../readings/reading-service.js';

const VAT_EXEMPT_KINDS = STATUTORY_DISCOUNT_KINDS.filter(
  (kind) => STATUTORY_DISCOUNTS[kind].vatExempt,
);

const MANAGERS = ['owner', 'administrator', 'manager'];

const listQuery = z.object({
  branchId: uuidSchema,
  registerId: uuidSchema.optional(),
  kind: z.enum(['x', 'z']).optional(),
  from: z.string().date(),
  to: z.string().date(),
});

const registerQuery = z.object({
  branchId: uuidSchema,
  registerId: uuidSchema,
  from: z.string().date(),
  to: z.string().date(),
});

/** Copies and files a device makes by itself, which the server would not know about. */
const activitySchema = z
  .discriminatedUnion('action', [
    z.object({
      branchId: uuidSchema,
      action: z.enum(['document.reprinted', 'document.sent']),
      entity: z.enum(['sale', 'return', 'register_reading']),
      entityId: uuidSchema.optional(),
      detail: z.string().trim().max(200).optional(),
    }),
    z.object({
      branchId: uuidSchema,
      action: z.literal('report.exported'),
      entity: z.literal('report'),
      detail: z.string().trim().max(200).optional(),
    }),
  ])
  .refine(
    // Only a sale can be printed before it reaches the server.
    (input) => input.action === 'report.exported' || input.entity === 'sale' || input.entityId,
    { path: ['entityId'], message: 'The record is required' },
  );

/** $4 is the user and $5 is whether they may see the readings of other people. */
const DOCUMENT_SOURCES = {
  sale: 'select branch_id,receipt_number as number from sales where $4::uuid is not null and $5::boolean is not null',
  return:
    'select branch_id,return_number as number from returns where $4::uuid is not null and $5::boolean is not null',
  register_reading: `select branch_id,upper(kind)||'-'||lpad(reading_number::text,6,'0') as number
    from register_readings where ($5::boolean or created_by=$4::uuid)`,
} as const;

/** The same permissions that let someone open the record. */
const ACTIVITY_PERMISSIONS = {
  sale: ['sales:create', 'sales:read_branch', 'sales:read_all'],
  return: ['returns:create'],
  register_reading: ['shifts:close', 'registers:manage', 'reports:view_tax'],
  report: ['reports:view_tax'],
} as const;

export function readingsRouter(database: Database, invoiceSupplier?: InvoiceSupplier): Router {
  const router = Router();
  const readings = new ReadingService(database, invoiceSupplier);
  router.use(requireAnyModule('registers', 'pos'));
  const actor = (request: Parameters<Parameters<typeof router.get>[1]>[0]) => ({
    userId: request.authUser!.id,
    organizationId: request.authUser!.organization.id,
    canReadAllShifts: MANAGERS.includes(request.authUser!.role),
  });

  router.post(
    '/x',
    requirePermission('shifts:close', 'registers:manage'),
    requireBranchAccess('body'),
    validateBody(z.object({ branchId: uuidSchema, shiftId: uuidSchema })),
    async (request, response) => {
      sendData(
        response,
        await readings.x(actor(request), request.body.branchId, request.body.shiftId),
        201,
      );
    },
  );

  router.post(
    '/z',
    requirePermission('registers:manage', 'reports:view_tax'),
    requireBranchAccess('body'),
    validateBody(z.object({ branchId: uuidSchema, registerId: uuidSchema })),
    async (request, response) => {
      sendData(
        response,
        await readings.z(actor(request), request.body.branchId, request.body.registerId),
        201,
      );
    },
  );

  router.get(
    '/',
    requirePermission('registers:manage', 'reports:view_tax'),
    async (request, response) => {
      const query = listQuery.parse(request.query);
      if (!request.authUser!.branches.some((branch) => branch.id === query.branchId)) {
        throw forbidden('BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
      }
      assertDays(query.from, query.to, 400);
      const result = await database.query(
        `select ${READING_COLUMNS},register_id as "registerId"
         from register_readings
         where organization_id=$1 and branch_id=$2 and ($3::uuid is null or register_id=$3)
           and ($4::text is null or kind=$4) and business_date between $5::date and $6::date
         order by business_date desc,created_at desc limit 1000`,
        [
          request.authUser!.organization.id,
          query.branchId,
          query.registerId ?? null,
          query.kind ?? null,
          query.from,
          query.to,
        ],
      );
      sendData(response, result.rows);
    },
  );

  type ReadingRequest = Parameters<Parameters<typeof router.get>[1]>[0];

  const registerInBranch = async (
    request: ReadingRequest,
    branchId: string,
    registerId: string,
  ) => {
    if (!request.authUser!.branches.some((branch) => branch.id === branchId)) {
      throw forbidden('BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
    }
    const found = await database.query<
      InvoiceSource & {
        name: string;
        code: string;
        branch_name: string;
        organization_name: string;
        timezone: string;
      }
    >(
      `select r.name,r.code,b.name as branch_name,o.name as organization_name,o.timezone,
        ${INVOICE_SOURCE_COLUMNS}
       from registers r join branches b on b.id=r.branch_id
       join organizations o on o.id=r.organization_id
       join organization_settings os on os.organization_id=r.organization_id
       where r.id=$1 and r.organization_id=$2 and r.branch_id=$3`,
      [registerId, request.authUser!.organization.id, branchId],
    );
    if (!found.rows[0]) throw notFound('Register');
    return found.rows[0];
  };

  router.post(
    '/activity',
    requireBranchAccess('body'),
    validateBody(activitySchema),
    async (request, response) => {
      const input = request.body as z.infer<typeof activitySchema>;
      const user = request.authUser!;
      const allowed: readonly string[] = ACTIVITY_PERMISSIONS[input.entity];
      if (!user.permissions.some((permission) => allowed.includes(permission))) {
        throw forbidden('PERMISSION_DENIED', 'Your role cannot perform this action');
      }
      let { branchId, detail } = input;
      const entityId = input.action === 'report.exported' ? undefined : input.entityId;
      if (input.action !== 'report.exported' && entityId) {
        // The branch and number come from the saved record, never from the device.
        const found = await database.query<{ branch_id: string; number: string }>(
          `${DOCUMENT_SOURCES[input.entity]}
           and id=$1 and organization_id=$2 and branch_id=any($3::uuid[])`,
          [
            entityId,
            user.organization.id,
            user.branches.map((branch) => branch.id),
            user.id,
            user.permissions.includes('registers:manage') ||
              user.permissions.includes('reports:view_tax'),
          ],
        );
        if (!found.rows[0]) throw notFound('Document');
        branchId = found.rows[0].branch_id;
        detail = found.rows[0].number;
      } else if (input.action !== 'report.exported') {
        detail = `${detail ?? 'Sale'} (not checked: sale was not on the server)`;
      }
      // The server did not see this happen: the device reported it. The activity log shows this.
      const source = { reportedBy: 'device', recordFound: Boolean(entityId) };
      await database.query(
        `insert into audit_logs (
        organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data,metadata
       ) values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
        [
          user.organization.id,
          branchId,
          user.id,
          input.action,
          input.entity,
          entityId ?? null,
          JSON.stringify({ ...(detail ? { detail } : {}), ...source }),
          JSON.stringify(source),
        ],
      );
      sendData(response, { recorded: true }, 201);
    },
  );

  /**
   * Everything done in a branch during a period. Records of the whole business have no branch, so
   * their values are only for people who work in every branch. BIR asks for this file, so it does
   * not depend on the optional audit module.
   */
  router.get('/activity', requirePermission('audit:read'), async (request, response) => {
    const query = registerQuery.omit({ registerId: true }).parse(request.query);
    if (!request.authUser!.branches.some((branch) => branch.id === query.branchId)) {
      throw forbidden('BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
    }
    assertDays(query.from, query.to, 31);
    const result = await database.query(
      `select to_char(al.created_at at time zone o.timezone,'YYYY-MM-DD HH24:MI:SS') as at,
        coalesce(p.display_name,'System') as "user",al.action,al.entity_type as record,
        al.entity_id as "recordId",case when visible.whole then al.before_data end as before,
        case when visible.whole then al.after_data end as after
       from audit_logs al cross join lateral (
         select al.branch_id is not null or not exists (
           select 1 from branches b where b.organization_id=$1 and b.is_active
             and not (b.id=any($5::uuid[]))
         ) as whole
       ) visible join organizations o on o.id=al.organization_id
       left join profiles p on p.id=al.actor_id
       where al.organization_id=$1 and (al.branch_id is null or al.branch_id=$2)
         and al.created_at >= $3::date::timestamp at time zone o.timezone
         and al.created_at < ($4::date+1)::timestamp at time zone o.timezone
       order by al.created_at limit 50000`,
      [
        request.authUser!.organization.id,
        query.branchId,
        query.from,
        query.to,
        request.authUser!.branches.map((branch) => branch.id),
      ],
    );
    sendData(response, result.rows);
  });

  /** Sales with ID discounts, returns and voids of one machine, for the BIR sales books. */
  router.get('/books', requirePermission('reports:view_tax'), async (request, response) => {
    const query = registerQuery.parse(request.query);
    const register = await registerInBranch(request, query.branchId, query.registerId);
    assertDays(query.from, query.to, 400);
    const values = [
      request.authUser!.organization.id,
      query.registerId,
      query.from,
      query.to,
      register.timezone,
    ];
    const during = (column: string) =>
      `${column} >= $3::date::timestamp at time zone $5
       and ${column} < ($4::date+1)::timestamp at time zone $5`;
    const [sales, reversals] = await Promise.all([
      database.query(
        `select s.id,(s.completed_at at time zone $5)::date::text as date,
          s.receipt_number as "invoiceNumber",s.discount_kind as kind,
          s.discount_holder_name as name,s.discount_holder_id as "idNumber",
          s.discount_holder_tin as tin,s.discount_child_name as "childName",
          s.discount_child_birth_date::text as "childBirthDate",
          (covered.total+s.discount_total)::text as "grossSales",
          case when s.discount_kind=any($6) then s.vat_exemption else covered.tax end::text as vat,
          case when s.discount_kind=any($6)
            then covered.total+s.discount_total-s.vat_exemption
            else covered.exempt end::text as "vatExemptSales",
          (s.discount_total-s.vat_exemption)::text as discount,
          covered.total::text as "netSales",
          case when exists (
              select 1 from returns r where r.sale_id=s.id
                and (r.is_void or r.reason='Sale undone at the register')
            ) then 'Void'
            when s.status='refunded' then 'Returned'
            when s.status='partially_refunded' then 'Partly returned'
            else '' end as remarks
         from sales s
         -- Companions' items on the same sale are not part of the holder's sale.
         cross join lateral (
           select coalesce(sum(si.line_total),0) as total,coalesce(sum(si.tax_total),0) as tax,
             coalesce(sum(si.line_total+si.discount_total)
               filter (where si.vat_type='exempt'),0.00) as exempt
           from sale_items si where si.sale_id=s.id and si.has_statutory_discount
         ) covered
         where s.organization_id=$1 and s.register_id=$2 and s.discount_kind is not null
           and s.status in ('completed','partially_refunded','refunded')
           and ${during('s.completed_at')}
         order by s.completed_at`,
        [...values, VAT_EXEMPT_KINDS],
      ),
      database.query(
        `select r.id,(r.is_void or r.reason='Sale undone at the register') as "isVoid",
          (r.created_at at time zone $5)::date::text as date,r.return_number as number,
          s.receipt_number as "invoiceNumber",
          (s.completed_at at time zone $5)::date::text as "invoiceDate",r.reason,
          r.refund_total::text as amount,r.vat_amount::text as vat,p.display_name as "staffName"
         from returns r join sales s on s.id=r.sale_id and s.organization_id=r.organization_id
         join profiles p on p.id=r.created_by
         where r.organization_id=$1 and r.register_id=$2 and ${during('r.created_at')}
         order by r.created_at`,
        values,
      ),
    ]);
    sendData(response, {
      invoiceDetails: buildInvoiceDetails(register, null, invoiceSupplier),
      sales: sales.rows,
      reversals: reversals.rows,
    });
  });

  /** The electronic journals saved with each Z reading. */
  router.get('/journals', requirePermission('reports:view_tax'), async (request, response) => {
    const query = registerQuery.parse(request.query);
    await registerInBranch(request, query.branchId, query.registerId);
    assertDays(query.from, query.to, 400);
    const result = await database.query(
      `select id,business_date::text as "businessDate",document_count as "documentCount"
       from register_journals
       where organization_id=$1 and register_id=$2 and business_date between $3::date and $4::date
       order by business_date desc`,
      [request.authUser!.organization.id, query.registerId, query.from, query.to],
    );
    sendData(response, result.rows);
  });

  router.get('/journals/:id', requirePermission('reports:view_tax'), async (request, response) => {
    const result = await database.query(
      `select id,business_date::text as "businessDate",content from register_journals
       where id=$1 and organization_id=$2 and branch_id=any($3::uuid[])`,
      [
        uuidSchema.parse(request.params.id),
        request.authUser!.organization.id,
        request.authUser!.branches.map((branch) => branch.id),
      ],
    );
    if (!result.rows[0]) throw notFound('Journal');
    sendData(response, result.rows[0]);
  });

  /** One journal for several days, also for a day that has no Z reading yet. */
  router.get('/journal', requirePermission('reports:view_tax'), async (request, response) => {
    const query = registerQuery.parse(request.query);
    const register = await registerInBranch(request, query.branchId, query.registerId);
    assertDays(query.from, query.to, 31);
    // Days are counted in the shop's time zone.
    const range = await database.query<{ since: string; until: string }>(
      `select (($1::date::timestamp at time zone $3)-interval '1 microsecond')::text as since,
        ((($2::date+1)::timestamp at time zone $3)-interval '1 microsecond')::text as until`,
      [query.from, query.to, register.timezone],
    );
    const journal = await loadJournal(database, {
      organizationId: request.authUser!.organization.id,
      registerId: query.registerId,
      ...range.rows[0]!,
    });
    const { text } = journalText(
      journal,
      journalTitle(register, `${query.from} to ${query.to}`, new Date().toISOString()),
      { businessName: register.organization_name, timeZone: register.timezone },
    );
    sendData(response, { content: text });
  });

  router.get(
    '/:id',
    requirePermission('shifts:close', 'registers:manage', 'reports:view_tax'),
    async (request, response) => {
      const id = uuidSchema.parse(request.params.id);
      const user = request.authUser!;
      // A cashier may reprint only the readings they printed.
      const seesAll =
        user.permissions.includes('registers:manage') ||
        user.permissions.includes('reports:view_tax');
      const result = await database.query(
        `select ${READING_COLUMNS},register_id as "registerId" from register_readings
         where id=$1 and organization_id=$2 and branch_id=any($3::uuid[])
           and ($4 or created_by=$5)`,
        [id, user.organization.id, user.branches.map((branch) => branch.id), seesAll, user.id],
      );
      if (!result.rows[0]) throw notFound('Reading');
      sendData(response, result.rows[0]);
    },
  );

  return router;
}
