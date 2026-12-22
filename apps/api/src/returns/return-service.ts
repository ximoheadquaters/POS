import type { ReturnInput } from '@ximo/shared';
import { minorToMoney, moneyToMinor } from '@ximo/shared';
import type { Database } from '../database/types.js';
import { badRequest, notFound } from '../shared/errors.js';
import {
  buildInvoiceDetails,
  INVOICE_SOURCE_COLUMNS,
  type InvoiceSource,
  type InvoiceSupplier,
} from '../sales/invoice-details.js';

interface ReturnActor {
  userId: string;
  organizationId: string;
}

interface SaleItemRow {
  id: string;
  product_id: string;
  variant_id: string | null;
  quantity: number;
  returned_quantity: number;
  line_total: string;
  tax_total: string;
  vat_type: 'vatable' | 'exempt' | 'zero_rated' | null;
  unit_cost: string;
  track_inventory: boolean;
  units_per_base: number;
  portioning_variant_id: string | null;
}

function quantityToThousandths(value: number): bigint {
  return BigInt(Math.round(value * 1_000));
}

export class ReturnService {
  constructor(
    private readonly database: Database,
    private readonly invoiceSupplier?: InvoiceSupplier,
  ) {}

  create(actor: ReturnActor, saleId: string, input: ReturnInput) {
    return this.database.transaction(async (tx) => {
      const sale = await tx.query<{ branch_id: string; status: string }>(
        `select branch_id, status from sales where id = $1 and organization_id = $2
         and branch_id = $3 and status in ('completed','partially_refunded') for update`,
        [saleId, actor.organizationId, input.branchId],
      );
      if (!sale.rows[0]) throw notFound('Completed sale');
      const shift = await tx.query<{
        starting_cash: string;
        cash_sales: string;
        cash_refunds: string;
        cash_in: string;
        cash_out: string;
      }>(
        `select rs.starting_cash::text, rs.cash_sales::text, rs.cash_refunds::text,
           coalesce((
             select sum(cm.amount) from cash_movements cm
             where cm.shift_id=rs.id and cm.type='cash_in'
           ),0)::text as cash_in,
           coalesce((
             select sum(cm.amount) from cash_movements cm
             where cm.shift_id=rs.id and cm.type='cash_out'
           ),0)::text as cash_out
         from register_shifts rs
         where rs.id=$1 and rs.register_id=$2 and rs.branch_id=$3 and rs.organization_id=$4
           and rs.cashier_id=$5 and rs.status='open' for update of rs`,
        [input.shiftId, input.registerId, input.branchId, actor.organizationId, actor.userId],
      );
      if (!shift.rowCount) {
        throw badRequest(
          'INVALID_REFUND_SHIFT',
          'Open a register shift before processing this refund',
        );
      }

      const items: Array<{
        source: SaleItemRow;
        quantity: number;
        refund: bigint;
        restock: boolean;
      }> = [];
      let refundTotal = 0n;
      let taxRefundTotal = 0n;
      const netByType = { vatable: 0n, exempt: 0n, zero_rated: 0n };
      for (const requested of input.items) {
        const found = await tx.query<SaleItemRow>(
          `select si.id, si.product_id, si.variant_id, si.quantity::float8 as quantity,
            si.returned_quantity::float8 as returned_quantity, si.line_total::text,
            si.tax_total::text, si.vat_type,
            si.unit_cost::text,
            p.track_inventory,coalesce(si.units_per_base, v.units_per_base, 1)::float8 as units_per_base,
            portioning.id as portioning_variant_id
           from sale_items si join products p
             on p.id=si.product_id and p.organization_id=si.organization_id
           left join product_variants v
             on v.id=si.variant_id and v.organization_id=si.organization_id
           left join product_variants portioning
             on portioning.product_id=si.product_id
             and portioning.organization_id=si.organization_id
             and portioning.is_portioning_container
           where si.id = $1 and si.sale_id = $2 and si.organization_id = $3
           for update of si`,
          [requested.saleItemId, saleId, actor.organizationId],
        );
        const source = found.rows[0];
        if (!source) throw notFound('Sale item');
        if (source.returned_quantity + requested.quantity > source.quantity) {
          throw badRequest('RETURN_QUANTITY_EXCEEDED', 'Return quantity exceeds the quantity sold');
        }
        const refund =
          (moneyToMinor(source.line_total) * quantityToThousandths(requested.quantity)) /
          quantityToThousandths(source.quantity);
        const taxRefund =
          (moneyToMinor(source.tax_total) * quantityToThousandths(requested.quantity)) /
          quantityToThousandths(source.quantity);
        refundTotal += refund;
        taxRefundTotal += taxRefund;
        const vatType = source.vat_type ?? (Number(source.tax_total) > 0 ? 'vatable' : 'exempt');
        netByType[vatType] += refund - taxRefund;
        const restock = requested.restock ?? input.restock ?? true;
        items.push({ source, quantity: requested.quantity, refund, restock });
      }

      if (input.refundMethod === 'cash') {
        const s = shift.rows[0]!;
        const availableCashMinor =
          moneyToMinor(s.starting_cash) +
          moneyToMinor(s.cash_sales) +
          moneyToMinor(s.cash_in) -
          moneyToMinor(s.cash_out) -
          moneyToMinor(s.cash_refunds);
        if (refundTotal > availableCashMinor) {
          throw badRequest(
            'INSUFFICIENT_DRAWER_CASH',
            `Cash drawer balance (${minorToMoney(availableCashMinor)}) is insufficient for cash refund of ${minorToMoney(refundTotal)}`,
          );
        }
      }

      // Voids and returns have their own series, because the Z reading lists each range.
      const [counter, prefix] = input.isVoid
        ? ['last_void_number', 'VOID-']
        : ['last_return_number', 'RET-'];
      const numberResult = await tx.query<{ value: string }>(
        `update registers r set ${counter} = r.${counter} + 1
         from branches b
         where r.id = $1 and r.organization_id = $2 and b.id = r.branch_id
         returning '${prefix}' || case when starts_with(r.code, b.code || '-') then r.code
           else b.code || '-' || r.code end || '-' ||
           lpad(r.${counter}::text, 8, '0') as value`,
        [input.registerId, actor.organizationId],
      );
      const seller = await tx.query<InvoiceSource>(
        `select ${INVOICE_SOURCE_COLUMNS}
         from registers r join branches b on b.id = r.branch_id
         join organization_settings os on os.organization_id = r.organization_id
         where r.id = $1 and r.organization_id = $2`,
        [input.registerId, actor.organizationId],
      );
      const created = await tx.query<{ id: string; return_number: string }>(
        `insert into returns (
          organization_id, branch_id, register_id, shift_id, sale_id, return_number, reason,
          refund_method, refund_total, created_by, vatable_sales, vat_amount, vat_exempt_sales,
          zero_rated_sales, invoice_details, is_void
         ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16) returning id, return_number`,
        [
          actor.organizationId,
          input.branchId,
          input.registerId,
          input.shiftId,
          saleId,
          numberResult.rows[0]!.value,
          input.reason,
          input.refundMethod,
          minorToMoney(refundTotal),
          actor.userId,
          minorToMoney(netByType.vatable),
          minorToMoney(taxRefundTotal),
          minorToMoney(netByType.exempt),
          minorToMoney(netByType.zero_rated),
          JSON.stringify(buildInvoiceDetails(seller.rows[0] ?? {}, null, this.invoiceSupplier)),
          Boolean(input.isVoid),
        ],
      );
      const returnId = created.rows[0]!.id;
      for (const item of items) {
        await tx.query(
          `insert into return_items (organization_id, return_id, sale_item_id, quantity, refund_amount)
           values ($1,$2,$3,$4,$5)`,
          [
            actor.organizationId,
            returnId,
            item.source.id,
            item.quantity,
            minorToMoney(item.refund),
          ],
        );
        await tx.query(
          `update sale_items set returned_quantity = returned_quantity + $2 where id = $1`,
          [item.source.id, item.quantity],
        );
        if (item.source.track_inventory) {
          const inventoryQuantity = item.quantity * item.source.units_per_base;
          const sealedReturn = item.source.variant_id === item.source.portioning_variant_id;
          const sealedQuantity = sealedReturn ? item.quantity : 0;
          const openedQuantity =
            item.source.portioning_variant_id && !sealedReturn ? inventoryQuantity : 0;
          let currentQty = 0;
          let sealedAfter = 0;
          let openedAfter = 0;

          if (item.restock) {
            const inventory = await tx.query<{
              quantity: number;
              sealedQuantity: number;
              openedQuantity: number;
            }>(
              `update branch_inventory set
                 quantity = quantity + $4,
                 inventory_value = round(inventory_value + $5::numeric * $6::numeric, 4),
                 average_cost = case
                   when (quantity + $4) > 0
                   then round((inventory_value + $5::numeric * $6::numeric) / (quantity + $4), 4)
                   else average_cost
                 end,
                 sealed_quantity=sealed_quantity+$7,
                 opened_quantity=opened_quantity+$8,
                 updated_at = now()
               where organization_id = $1 and branch_id = $2 and product_id = $3
                 and variant_id is null
               returning quantity::float8 as quantity,
                 sealed_quantity::float8 as "sealedQuantity",
                 opened_quantity::float8 as "openedQuantity"`,
              [
                actor.organizationId,
                input.branchId,
                item.source.product_id,
                inventoryQuantity,
                item.quantity,
                item.source.unit_cost,
                sealedQuantity,
                openedQuantity,
              ],
            );
            currentQty = inventory.rows[0]?.quantity ?? 0;
            sealedAfter = inventory.rows[0]?.sealedQuantity ?? 0;
            openedAfter = inventory.rows[0]?.openedQuantity ?? 0;
          } else {
            const current = await tx.query<{
              quantity: number;
              sealedQuantity: number;
              openedQuantity: number;
            }>(
              `select quantity::float8 as quantity,
                 sealed_quantity::float8 as "sealedQuantity",
                 opened_quantity::float8 as "openedQuantity"
               from branch_inventory
               where organization_id = $1 and branch_id = $2 and product_id = $3
                 and variant_id is null`,
              [actor.organizationId, input.branchId, item.source.product_id],
            );
            currentQty = current.rows[0]?.quantity ?? 0;
            sealedAfter = current.rows[0]?.sealedQuantity ?? 0;
            openedAfter = current.rows[0]?.openedQuantity ?? 0;
          }

          if (item.restock) {
            await tx.query(
              `insert into inventory_movements (
                organization_id, branch_id, product_id, variant_id, movement_type,
                quantity_delta, quantity_after, reason, reference_type, reference_id, created_by
               ) values ($1,$2,$3,$4,'return',$5,$6,$7,'return',$8,$9)`,
              [
                actor.organizationId,
                input.branchId,
                item.source.product_id,
                item.source.variant_id,
                inventoryQuantity,
                currentQty,
                input.reason,
                returnId,
                actor.userId,
              ],
            );
          }
          if (item.restock && item.source.portioning_variant_id) {
            await tx.query(
              `insert into inventory_pool_movements (
                organization_id,branch_id,product_id,container_variant_id,movement_type,
                sealed_quantity_delta,opened_quantity_delta,sealed_quantity_after,
                opened_quantity_after,reason,reference_type,reference_id,created_by
               ) values ($1,$2,$3,$4,'sale_return',$5,$6,$7,$8,$9,'return',$10,$11)`,
              [
                actor.organizationId,
                input.branchId,
                item.source.product_id,
                item.source.portioning_variant_id,
                sealedQuantity,
                openedQuantity,
                sealedAfter,
                openedAfter,
                input.reason,
                returnId,
                actor.userId,
              ],
            );
          }
        }
      }
      await tx.query(
        `insert into payments (organization_id, sale_id, method, kind, amount, reference)
         values ($1,$2,$3,'refund',$4,$5)`,
        [
          actor.organizationId,
          saleId,
          input.refundMethod,
          minorToMoney(refundTotal),
          created.rows[0]!.return_number,
        ],
      );
      if (input.refundMethod === 'cash') {
        await tx.query(
          `update register_shifts set cash_refunds=cash_refunds+$4,updated_at=now()
           where id=$1 and register_id=$2 and organization_id=$3 and status='open'`,
          [input.shiftId, input.registerId, actor.organizationId, minorToMoney(refundTotal)],
        );
      }
      await tx.query(
        `update sales set status = case
          when not exists (
            select 1 from sale_items where sale_id = $1 and returned_quantity < quantity
          ) then 'refunded'::sale_status else 'partially_refunded'::sale_status end,
          updated_at = now() where id = $1`,
        [saleId],
      );
      await tx.query(
        `insert into audit_logs (
          organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data
         ) values ($1,$2,$3,$6,'return',$4,$5::jsonb)`,
        [
          actor.organizationId,
          input.branchId,
          actor.userId,
          returnId,
          JSON.stringify({
            refundTotal: minorToMoney(refundTotal),
            taxRefundTotal: minorToMoney(taxRefundTotal),
            reason: input.reason,
            returnNumber: created.rows[0]!.return_number,
          }),
          input.isVoid ? 'sale.voided' : 'return.completed',
        ],
      );
      return {
        id: returnId,
        returnNumber: created.rows[0]!.return_number,
        refundTotal: minorToMoney(refundTotal),
        taxRefundTotal: minorToMoney(taxRefundTotal),
      };
    });
  }
}
