import type { Journal, Reading } from '@ximo/shared';
import type { Queryable } from '../database/types.js';

export const READING_COLUMNS = `id,kind,reading_number as "readingNumber",business_date::text as "businessDate",
  period_start as "periodStart",period_end as "periodEnd",
  beginning_grand_total::text as "beginningGrandTotal",ending_grand_total::text as "endingGrandTotal",
  reset_count as "resetCount",data,created_at as "createdAt"`;

function group<T extends Record<K, string>, K extends string>(rows: T[], key: K) {
  const map = new Map<string, Array<Omit<T, K>>>();
  for (const row of rows) {
    const { [key]: id, ...rest } = row;
    const list = map.get(id);
    if (list) list.push(rest);
    else map.set(id, [rest]);
  }
  return map;
}

/**
 * Every invoice, return slip and reading of one machine that reached the server after `since` and
 * up to `until`. The records cannot be changed once saved, so the journal is always the same.
 */
export async function loadJournal(
  database: Queryable,
  scope: { organizationId: string; registerId: string; since: unknown; until: unknown },
): Promise<Journal> {
  const values = [scope.organizationId, scope.registerId, scope.since, scope.until];
  const during = (column: string) =>
    `($3::timestamptz is null or ${column}>$3) and ${column}<=$4::timestamptz`;
  // One query at a time: inside a transaction there is a single connection.
  const sales = await database.query<any>(
    `select s.id,s.receipt_number as "receiptNumber",s.status,
      s.subtotal::text,s.discount_total::text as "discountTotal",s.tax_total::text as "taxTotal",
      s.total::text,s.change_due::text as "changeDue",s.completed_at as "completedAt",
      s.created_at as "recordedAt",
      b.name as "branchName",b.address as "branchAddress",p.display_name as "cashierName",
      c.name as "customerName",
      s.vatable_sales::text as "vatableSales",s.vat_exempt_sales::text as "vatExemptSales",
      s.zero_rated_sales::text as "zeroRatedSales",s.vat_exemption::text as "vatExemption",
      s.discount_kind as "discountKind",s.discount_holder_name as "discountHolderName",
      s.discount_holder_id as "discountHolderId",s.discount_holder_tin as "discountHolderTin",
      s.invoice_details as "invoiceDetails"
     from sales s join branches b on b.id=s.branch_id join profiles p on p.id=s.cashier_id
     left join customers c on c.id=s.customer_id
     where s.organization_id=$1 and s.register_id=$2 and s.status<>'held'
       and ${during('s.created_at')}
     order by s.created_at`,
    values,
  );
  const items = await database.query<any>(
    `select si.sale_id as "saleId",si.id,si.product_name as "productName",
      si.quantity::float8 as quantity,si.unit_price::text as "unitPrice",
      si.line_total::text as "lineTotal",si.has_statutory_discount as "hasStatutoryDiscount"
     from sale_items si join sales s on s.id=si.sale_id and s.organization_id=si.organization_id
     where s.organization_id=$1 and s.register_id=$2 and s.status<>'held'
       and ${during('s.created_at')}
     order by si.created_at,si.id`,
    values,
  );
  const payments = await database.query<any>(
    `select py.sale_id as "saleId",py.method,py.kind,py.amount::text,py.tendered::text
     from payments py join sales s on s.id=py.sale_id and s.organization_id=py.organization_id
     where s.organization_id=$1 and s.register_id=$2 and s.status<>'held'
       and ${during('s.created_at')}
     order by py.created_at`,
    values,
  );
  const returns = await database.query<any>(
    `select r.id,r.return_number as "returnNumber",r.created_at as "createdAt",r.reason,
      r.refund_method as "refundMethod",r.refund_total::text as "refundTotal",
      r.vatable_sales::text as "vatableSales",r.vat_amount::text as "vatAmount",
      r.vat_exempt_sales::text as "vatExemptSales",r.zero_rated_sales::text as "zeroRatedSales",
      r.invoice_details as "invoiceDetails",b.name as "branchName",b.address as "branchAddress",
      p.display_name as "staffName",s.receipt_number as "invoiceNumber",
      s.completed_at as "soldAt",s.discount_kind as "discountKind",
      s.discount_holder_name as "discountHolderName",
      s.discount_holder_id as "discountHolderId",
      coalesce(s.invoice_details->'buyer'->>'name',c.name) as "buyerName",
      s.invoice_details->'buyer'->>'address' as "buyerAddress",
      s.invoice_details->'buyer'->>'tin' as "buyerTin"
     from returns r join branches b on b.id=r.branch_id join profiles p on p.id=r.created_by
     join sales s on s.id=r.sale_id and s.organization_id=r.organization_id
     left join customers c on c.id=s.customer_id
     where r.organization_id=$1 and r.register_id=$2 and ${during('r.created_at')}
     order by r.created_at`,
    values,
  );
  const returnItems = await database.query<any>(
    `select ri.return_id as "returnId",ri.id,si.product_name as "productName",
      ri.quantity::float8 as quantity,ri.refund_amount::text as amount
     from return_items ri join returns r on r.id=ri.return_id
     join sale_items si on si.id=ri.sale_item_id
     where r.organization_id=$1 and r.register_id=$2 and ${during('r.created_at')}
     order by si.created_at,si.id`,
    values,
  );
  const readings = await database.query<any>(
    `select ${READING_COLUMNS} from register_readings
     where organization_id=$1 and register_id=$2 and ${during('created_at')}
     order by created_at`,
    values,
  );
  const itemsBySale = group(items.rows, 'saleId');
  const paymentsBySale = group(payments.rows, 'saleId');
  const itemsByReturn = group(returnItems.rows, 'returnId');
  return {
    sales: sales.rows.map((sale) => ({
      ...sale,
      items: itemsBySale.get(sale.id) ?? [],
      payments: paymentsBySale.get(sale.id) ?? [],
    })),
    returns: returns.rows.map((slip) => ({ ...slip, items: itemsByReturn.get(slip.id) ?? [] })),
    readings: readings.rows as Reading[],
  };
}
