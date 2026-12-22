import { Router } from 'express';
import { returnSchema, uuidSchema } from '@ximo/shared';
import type { Database } from '../../database/types.js';
import { requireBranchAccess, requireModule, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validation.js';
import { sendData } from '../../shared/http.js';
import { forbidden, notFound } from '../../shared/errors.js';
import type { InvoiceSupplier } from '../../sales/invoice-details.js';
import { ReturnService } from '../../returns/return-service.js';

export function returnsRouter(database: Database, invoiceSupplier?: InvoiceSupplier): Router {
  const router = Router();
  const service = new ReturnService(database, invoiceSupplier);
  router.use(requireModule('returns'), requirePermission('returns:create'));
  router.post(
    '/sales/:saleId',
    requireBranchAccess('body'),
    validateBody(returnSchema),
    async (request, response) => {
      const approval = await database.query(
        `select p.id from profiles p
         join roles r on r.id=p.role_id and r.organization_id=p.organization_id
         where p.organization_id=$1 and p.is_active=true
           and r.code in ('owner','administrator','manager') and p.pin=$3
           and (r.code in ('owner','administrator') or exists (
             select 1 from user_branches ub
             where ub.user_id=p.id and ub.organization_id=p.organization_id and ub.branch_id=$2
           ))
         limit 1`,
        [request.authUser!.organization.id, request.body.branchId, request.body.managerPin],
      );
      if (!approval.rowCount) {
        throw forbidden(
          'INVALID_MANAGER_PIN',
          'Manager PIN is incorrect or not authorized for this branch.',
        );
      }
      const result = await service.create(
        { userId: request.authUser!.id, organizationId: request.authUser!.organization.id },
        uuidSchema.parse(request.params.saleId),
        request.body,
      );
      sendData(response, result, 201);
    },
  );
  router.get('/:id', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const organizationId = request.authUser!.organization.id;
    const found = await database.query(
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
       from returns r
       join branches b on b.id=r.branch_id
       join profiles p on p.id=r.created_by
       join sales s on s.id=r.sale_id and s.organization_id=r.organization_id
       left join customers c on c.id=s.customer_id
       where r.id=$1 and r.organization_id=$2 and r.branch_id=any($3::uuid[])`,
      [id, organizationId, request.authUser!.branches.map((branch) => branch.id)],
    );
    if (!found.rows[0]) throw notFound('Return');
    const items = await database.query(
      `select ri.id,si.product_name as "productName",ri.quantity::float8 as quantity,
        ri.refund_amount::text as amount
       from return_items ri join sale_items si on si.id=ri.sale_item_id
       where ri.return_id=$1 and ri.organization_id=$2 order by si.created_at,si.id`,
      [id, organizationId],
    );
    sendData(response, { ...found.rows[0], items: items.rows });
  });
  return router;
}
