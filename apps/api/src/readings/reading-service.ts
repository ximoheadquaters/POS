import {
  formatDate,
  journalText,
  minorToMoney,
  moneyToMinor,
  STATUTORY_DISCOUNT_KINDS,
  type DocumentRange,
  type PaymentTotals,
  type Reading,
  type ReadingData,
} from '@ximo/shared';
import type { Database, Queryable } from '../database/types.js';
import { badRequest, conflict, forbidden, notFound } from '../shared/errors.js';
import {
  buildInvoiceDetails,
  INVOICE_SOURCE_COLUMNS,
  issuesInvoices,
  type InvoiceSource,
  type InvoiceSupplier,
} from '../sales/invoice-details.js';
import { loadJournal, READING_COLUMNS } from './journal.js';

interface ReadingActor {
  userId: string;
  organizationId: string;
  /** May read any cashier's shift, not only their own. */
  canReadAllShifts: boolean;
}

const money = (value: string | null | undefined) => moneyToMinor(value ?? '0');
const methods = (rows: Array<{ method: string; amount: string }>): PaymentTotals => {
  const result: PaymentTotals = { cash: '0.00', card: '0.00', ewallet: '0.00' };
  for (const row of rows)
    result[row.method as keyof PaymentTotals] = minorToMoney(money(row.amount));
  return result;
};

// The shop's own days, for register r of organization o.
const LAST_SHIFT_DAY = `(select max((rs.opened_at at time zone o.timezone)::date)
  from register_shifts rs where rs.register_id=r.id
    and rs.opened_at>coalesce(r.last_z_at,'-infinity'::timestamptz))`;
const LAST_Z_DAY_DATE = `(select max(z.business_date) from register_readings z
  where z.register_id=r.id and z.kind='z')`;
const LAST_Z_DAY = `${LAST_Z_DAY_DATE}::text`;

export function journalTitle(
  register: {
    organization_name: string;
    branch_name: string;
    name: string;
    code: string;
    timezone: string;
  },
  days: string,
  madeAt: string,
): string {
  return [
    'ELECTRONIC JOURNAL',
    register.organization_name,
    `${register.branch_name} · ${register.name} (${register.code})`,
    days,
    `Made ${formatDate(madeAt, register.timezone)}`,
  ].join('\n');
}

export class ReadingService {
  constructor(
    private readonly database: Database,
    private readonly invoiceSupplier?: InvoiceSupplier,
  ) {}

  /** A check of one shift's sales so far. It resets nothing, so it can be printed any time. */
  x(actor: ReadingActor, branchId: string, shiftId: string): Promise<Reading> {
    return this.database.transaction(async (tx) => {
      const shift = await tx.query<{
        register_id: string;
        cashier_id: string;
        opened_at: string;
        closed_at: string | null;
      }>(
        `select register_id,cashier_id,opened_at,closed_at
         from register_shifts where id=$1 and organization_id=$2 and branch_id=$3`,
        [shiftId, actor.organizationId, branchId],
      );
      const found = shift.rows[0];
      if (!found) throw notFound('Shift');
      if (found.cashier_id !== actor.userId && !actor.canReadAllShifts) {
        throw forbidden('SHIFT_ACCESS_DENIED', 'You can print a reading of your own shift only');
      }
      const register = await this.lockRegister(tx, actor, branchId, found.register_id);
      const end = found.closed_at ?? (await this.now(tx));
      const data = await this.totals(tx, actor, register, {
        shiftId,
        cashierId: found.cashier_id,
      });
      data.cash = await this.drawer(tx, actor, data, { shiftId });
      // The X reading shows where the grand total would be if the day ended now.
      const sinceZ = await this.totals(tx, actor, register, { since: register.last_z_at });
      return this.save(tx, actor, register, {
        kind: 'x',
        shiftId,
        number: register.last_x_number + 1,
        start: found.opened_at,
        end,
        beginning: register.grand_total,
        ending: minorToMoney(money(register.grand_total) + money(sinceZ.grossSales)),
        data,
      });
    });
  }

  /**
   * The end of the day for one machine. Counts every sale that reached the server since the last
   * Z reading, adds the gross sales to the grand total, and can be done once a day.
   */
  z(actor: ReadingActor, branchId: string, registerId: string): Promise<Reading> {
    return this.database.transaction((tx) => this.closeDay(tx, actor, branchId, registerId));
  }

  /**
   * Runs before a shift opens. No sale may follow the Z reading of the same day, so a closed day
   * stays closed. If an earlier day was left without its Z reading, it is done now.
   */
  async startDay(
    tx: Queryable,
    actor: Omit<ReadingActor, 'canReadAllShifts'>,
    branchId: string,
    registerId: string,
  ): Promise<Reading | null> {
    const found = await tx.query<
      InvoiceSource & { today: string; last_z_day: string | null; last_shift_day: string | null }
    >(
      `select ${INVOICE_SOURCE_COLUMNS},(now() at time zone o.timezone)::date::text as today,
        ${LAST_Z_DAY} as last_z_day,${LAST_SHIFT_DAY}::text as last_shift_day
       from registers r join branches b on b.id=r.branch_id
       join organizations o on o.id=r.organization_id
       join organization_settings os on os.organization_id=r.organization_id
       where r.id=$1 and r.organization_id=$2 and r.branch_id=$3`,
      [registerId, actor.organizationId, branchId],
    );
    const day = found.rows[0];
    if (!day) return null;
    if (day.last_z_day && day.last_z_day >= day.today) {
      throw conflict(
        'DAY_CLOSED',
        'The Z reading for today is done, so this register can sell again tomorrow.',
      );
    }
    const registered = issuesInvoices(buildInvoiceDetails(day, null));
    if (!registered || !day.last_shift_day || day.last_shift_day >= day.today) return null;
    return this.closeDay(tx, { ...actor, canReadAllShifts: true }, branchId, registerId);
  }

  private async closeDay(
    tx: Queryable,
    actor: ReadingActor,
    branchId: string,
    registerId: string,
  ): Promise<Reading> {
    const register = await this.lockRegister(tx, actor, branchId, registerId);
    const open = await tx.query(
      `select 1 from register_shifts where register_id=$1 and organization_id=$2 and status='open'`,
      [registerId, actor.organizationId],
    );
    if (open.rowCount) {
      throw conflict('SHIFT_STILL_OPEN', 'Close the open shift on this register first.');
    }
    // The reading belongs to the day the last shift opened, so a shop that closes after midnight
    // still closes the right day.
    const days = await tx.query<{ day: string | null; today: string; now: string }>(
      `select greatest(${LAST_SHIFT_DAY},${LAST_Z_DAY_DATE}+1)::text as day,
        ${LAST_SHIFT_DAY} is not null as "hasShift",
        (now() at time zone o.timezone)::date::text as today,now() as now
       from registers r join organizations o on o.id=r.organization_id
       where r.id=$1 and r.organization_id=$2`,
      [registerId, actor.organizationId],
    );
    const { day, today, now, hasShift } = days.rows[0]! as (typeof days.rows)[0] & {
      hasShift: boolean;
    };
    if (!hasShift) {
      throw conflict(
        'Z_READING_DONE',
        'There is nothing to close: no shift was opened on this register since its last Z reading.',
      );
    }
    if (!day || day > today) {
      throw conflict('Z_READING_DONE', 'This register already has its Z reading for today.');
    }
    const data = await this.totals(tx, actor, register, { since: register.last_z_at, until: now });
    data.cash = await this.drawer(tx, actor, data, { registerId, since: register.last_z_at });
    const ending = minorToMoney(money(register.grand_total) + money(data.grossSales));
    const number = register.last_z_number + 1;
    await tx.query(
      `update registers set grand_total=$3,last_z_number=$4,last_z_at=$5,updated_at=now()
       where id=$1 and organization_id=$2`,
      [registerId, actor.organizationId, ending, number, now],
    );
    const reading = await this.save(tx, actor, register, {
      kind: 'z',
      shiftId: null,
      number,
      start: register.last_z_at ?? register.created_at,
      end: now,
      beginning: register.grand_total,
      ending,
      data,
      businessDate: day,
    });
    await this.saveJournal(tx, actor, register, reading, now);
    return reading;
  }

  /** Keeps the day's electronic journal as text, together with its Z reading. */
  private async saveJournal(
    tx: Queryable,
    actor: ReadingActor,
    register: Awaited<ReturnType<ReadingService['lockRegister']>>,
    reading: Reading,
    until: string,
  ): Promise<void> {
    const journal = await loadJournal(tx, {
      organizationId: actor.organizationId,
      registerId: register.id,
      since: register.last_z_at,
      until,
    });
    // The clock of a Z reading is a fraction later than the period it closes, so the last one can
    // show up here. It is already in its own day's journal.
    journal.readings = [...journal.readings.filter((item) => item.kind !== 'z'), reading];
    const { text, count } = journalText(
      journal,
      journalTitle(register, reading.businessDate, reading.createdAt),
      { businessName: register.organization_name, timeZone: register.timezone },
    );
    await tx.query(
      `insert into register_journals (
        organization_id,branch_id,register_id,reading_id,business_date,document_count,content
       ) select $1,branch_id,id,$3,$4,$5,$6 from registers where id=$2`,
      [actor.organizationId, register.id, reading.id, reading.businessDate, count, text],
    );
  }

  /** The cash drawer of one shift, or of all shifts since the last Z reading. */
  private async drawer(
    tx: Queryable,
    actor: ReadingActor,
    data: ReadingData,
    scope: { shiftId?: string; registerId?: string; since?: string | null },
  ): Promise<ReadingData['cash']> {
    const shifts = await tx.query<{
      starting: string;
      counted: string | null;
      cash_in: string;
      cash_out: string;
    }>(
      `with chosen as (
         select id,starting_cash,actual_cash from register_shifts
         where organization_id=$1 and ($2::uuid is null or id=$2)
           and ($3::uuid is null or register_id=$3)
           and ($4::timestamptz is null or opened_at>$4)
       ), moved as (
         select type::text as type,sum(amount) as amount from cash_movements
         where organization_id=$1 and shift_id in (select id from chosen) group by type
       )
       select coalesce(sum(starting_cash),0)::text as starting,
         case when count(*)=count(actual_cash) then sum(actual_cash)::text end as counted,
         coalesce((select amount from moved where type='cash_in'),0)::text as cash_in,
         coalesce((select amount from moved where type='cash_out'),0)::text as cash_out
       from chosen`,
      [actor.organizationId, scope.shiftId ?? null, scope.registerId ?? null, scope.since ?? null],
    );
    const row = shifts.rows[0]!;
    const expected =
      money(row.starting) +
      money(data.payments.cash) -
      money(data.refunds.cash) +
      money(row.cash_in) -
      money(row.cash_out);
    return {
      startingCash: minorToMoney(money(row.starting)),
      cashIn: minorToMoney(money(row.cash_in)),
      cashOut: minorToMoney(money(row.cash_out)),
      expected: minorToMoney(expected),
      counted: row.counted === null ? null : minorToMoney(money(row.counted)),
      shortOrOver: row.counted === null ? null : minorToMoney(money(row.counted) - expected),
    };
  }

  private async now(tx: Queryable): Promise<string> {
    return (await tx.query<{ now: string }>(`select now() as now`)).rows[0]!.now;
  }

  private async lockRegister(
    tx: Queryable,
    actor: ReadingActor,
    branchId: string,
    registerId: string,
  ) {
    const register = await tx.query<
      InvoiceSource & {
        id: string;
        name: string;
        code: string;
        branch_name: string;
        grand_total: string;
        last_z_number: number;
        last_x_number: number;
        reset_count: number;
        last_z_at: string | null;
        created_at: string;
        printed_by: string;
        organization_name: string;
        timezone: string;
      }
    >(
      `select r.id,r.name,r.code,b.name as branch_name,r.grand_total::text,r.last_z_number,
        r.last_x_number,r.reset_count,r.last_z_at,r.created_at,
        (select display_name from profiles where id=$4) as printed_by,
        o.name as organization_name,o.timezone,
        ${INVOICE_SOURCE_COLUMNS}
       from registers r join branches b on b.id=r.branch_id
       join organizations o on o.id=r.organization_id
       join organization_settings os on os.organization_id=r.organization_id
       where r.id=$1 and r.organization_id=$2 and r.branch_id=$3
       for update of r`,
      [registerId, actor.organizationId, branchId, actor.userId],
    );
    if (!register.rows[0]) throw notFound('Register');
    return register.rows[0];
  }

  /** Totals of the sales and returns that reached the server in the period. */
  private async totals(
    tx: Queryable,
    actor: ReadingActor,
    register: Awaited<ReturnType<ReadingService['lockRegister']>>,
    filter: { shiftId?: string; cashierId?: string; since?: string | null; until?: string },
  ): Promise<ReadingData> {
    const where = `organization_id=$1 and register_id=$2
      and ($3::uuid is null or shift_id=$3)
      and ($4::timestamptz is null or created_at>$4)
      and ($5::timestamptz is null or created_at<=$5)`;
    const values = [
      actor.organizationId,
      register.id,
      filter.shiftId ?? null,
      filter.since ?? null,
      filter.until ?? null,
    ];
    // One query at a time: a transaction runs on a single connection.
    const queries = [
      () =>
        tx.query<Record<string, string>>(
          `select count(*)::int as count,
          coalesce(sum(total+discount_total),0)::text as gross,
          coalesce(sum(discount_total),0)::text as discounts,
          coalesce(sum(coalesce(vatable_sales,
            case when tax_total>0 then total-tax_total else 0 end)),0)::text as vatable,
          coalesce(sum(tax_total),0)::text as vat,
          coalesce(sum(coalesce(vat_exempt_sales,
            case when tax_total=0 then total else 0 end)),0)::text as exempt,
          coalesce(sum(coalesce(zero_rated_sales,0)),0)::text as zero_rated,
          -- In the order they were issued: an offline sale can reach the server late.
          (array_agg(receipt_number order by completed_at,receipt_number))[1] as first,
          (array_agg(receipt_number order by completed_at desc,receipt_number desc))[1] as last
         from sales where ${where} and status<>'held'`,
          values,
        ),
      () =>
        tx.query<{ kind: string | null; count: number; discount: string; exemption: string }>(
          `select discount_kind as kind,count(*)::int as count,
          sum(discount_total-vat_exemption)::text as discount,sum(vat_exemption)::text as exemption
         from sales where ${where} and status<>'held' and discount_total>0
         group by discount_kind`,
          values,
        ),
      () =>
        tx.query<{
          is_void: boolean;
          count: number;
          amount: string;
          vat: string;
          first: string | null;
          last: string | null;
        }>(
          `select (is_void or reason='Sale undone at the register') as is_void,count(*)::int as count,
          sum(refund_total)::text as amount,coalesce(sum(vat_amount),0)::text as vat,
          (array_agg(return_number order by created_at))[1] as first,
          (array_agg(return_number order by created_at desc))[1] as last
         from returns where ${where} group by 1`,
          values,
        ),
      () =>
        tx.query<{ method: string; kind: string; amount: string }>(
          `select p.method::text,'payment' as kind,sum(p.amount)::text as amount
         from payments p join sales s on s.id=p.sale_id and s.organization_id=p.organization_id
         where p.organization_id=$1 and s.register_id=$2
           and ($3::uuid is null or s.shift_id=$3)
           and ($4::timestamptz is null or s.created_at>$4)
           and ($5::timestamptz is null or s.created_at<=$5)
           and p.kind='payment' and s.status<>'held'
         group by p.method
         union all
         select refund_method::text,'refund',sum(refund_total)::text
         from returns where ${where} group by refund_method`,
          values,
        ),
      () =>
        filter.cashierId
          ? tx.query<{ name: string }>(`select display_name as name from profiles where id=$1`, [
              filter.cashierId,
            ])
          : Promise.resolve({ rows: [] as Array<{ name: string }> }),
    ] as const;
    const results: unknown[] = [];
    for (const run of queries) results.push(await run());
    const [sales, discounts, returns, payments, cashier] = results as [
      Awaited<ReturnType<(typeof queries)[0]>>,
      Awaited<ReturnType<(typeof queries)[1]>>,
      Awaited<ReturnType<(typeof queries)[2]>>,
      Awaited<ReturnType<(typeof queries)[3]>>,
      Awaited<ReturnType<(typeof queries)[4]>>,
    ];
    const row = sales.rows[0]!;
    const back = (isVoid: boolean) => returns.rows.find((item) => item.is_void === isVoid);
    const returned = back(false);
    const voided = back(true);
    const allReturns = [returned, voided].filter(Boolean);
    const sum = (pick: (item: (typeof allReturns)[number]) => string | undefined) =>
      allReturns.reduce((total, item) => total + money(pick(item)), 0n);
    const order = [...STATUTORY_DISCOUNT_KINDS, null];
    const totalDiscounts = money(row.discounts);
    const vatOnReturns = sum((item) => item?.vat);
    const slips = (item: typeof returned): DocumentRange => ({
      first: item?.first ?? null,
      last: item?.last ?? null,
      count: item?.count ?? 0,
    });
    return {
      registerName: register.name,
      registerCode: register.code,
      branchName: register.branch_name,
      printedBy: register.printed_by,
      cashierName: cashier.rows[0]?.name ?? null,
      invoiceDetails: buildInvoiceDetails(register, null, this.invoiceSupplier),
      invoices: { first: row.first ?? null, last: row.last ?? null, count: Number(row.count) },
      returnSlips: slips(returned),
      voidSlips: slips(voided),
      grossSales: minorToMoney(money(row.gross)),
      discounts: discounts.rows
        .sort((a, b) => order.indexOf(a.kind as never) - order.indexOf(b.kind as never))
        .map((item) => ({
          kind: item.kind ?? 'other',
          count: item.count,
          vatExemption: minorToMoney(money(item.exemption)),
          discount: minorToMoney(money(item.discount)),
        })),
      totalDiscounts: minorToMoney(totalDiscounts),
      returns: {
        count: returned?.count ?? 0,
        amount: minorToMoney(money(returned?.amount)),
        vat: minorToMoney(money(returned?.vat)),
      },
      voids: {
        count: voided?.count ?? 0,
        amount: minorToMoney(money(voided?.amount)),
        vat: minorToMoney(money(voided?.vat)),
      },
      netSales: minorToMoney(money(row.gross) - totalDiscounts - sum((item) => item?.amount)),
      vatableSales: minorToMoney(money(row.vatable)),
      vatAmount: minorToMoney(money(row.vat)),
      vatExemptSales: minorToMoney(money(row.exempt)),
      zeroRatedSales: minorToMoney(money(row.zero_rated)),
      vatOnReturns: minorToMoney(vatOnReturns),
      vatPayable: minorToMoney(money(row.vat) - vatOnReturns),
      payments: methods(payments.rows.filter((item) => item.kind === 'payment')),
      refunds: methods(payments.rows.filter((item) => item.kind === 'refund')),
      cash: null,
    };
  }

  private async save(
    tx: Queryable,
    actor: ReadingActor,
    register: Awaited<ReturnType<ReadingService['lockRegister']>>,
    reading: {
      kind: 'x' | 'z';
      shiftId: string | null;
      number: number;
      start: string;
      end: string;
      beginning: string;
      ending: string;
      data: ReadingData;
      businessDate?: string;
    },
  ): Promise<Reading> {
    if (reading.kind === 'x') {
      await tx.query(`update registers set last_x_number=$2 where id=$1`, [
        register.id,
        reading.number,
      ]);
    }
    const saved = await tx.query<Reading>(
      `insert into register_readings (
        organization_id,branch_id,register_id,shift_id,kind,reading_number,business_date,
        period_start,period_end,beginning_grand_total,ending_grand_total,reset_count,data,created_by
       ) select $1,r.branch_id,r.id,$3,$4,$5,
          coalesce($6::date,(now() at time zone o.timezone)::date),
          $7,$8,$9,$10,$11,$12::jsonb,$13
         from registers r join organizations o on o.id=r.organization_id where r.id=$2
       returning ${READING_COLUMNS}`,
      [
        actor.organizationId,
        register.id,
        reading.shiftId,
        reading.kind,
        reading.number,
        reading.businessDate ?? null,
        reading.start,
        reading.end,
        reading.beginning,
        reading.ending,
        register.reset_count,
        JSON.stringify(reading.data),
        actor.userId,
      ],
    );
    await tx.query(
      `insert into audit_logs (
        organization_id,branch_id,actor_id,action,entity_type,entity_id
       ) select $1,branch_id,$2,$3,'register_reading',$4 from registers where id=$5`,
      [
        actor.organizationId,
        actor.userId,
        `register.${reading.kind}_reading`,
        saved.rows[0]!.id,
        register.id,
      ],
    );
    return saved.rows[0]!;
  }
}

export function assertDays(from: string, to: string, most: number): void {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (!Number.isFinite(days) || days < 0)
    throw badRequest('INVALID_RANGE', 'Choose a valid date range');
  if (days > most) throw badRequest('RANGE_TOO_LONG', `Choose ${most} days or fewer`);
}
