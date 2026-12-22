import { Router } from 'express';
import {
  invoiceSettingsSchema,
  organizationSettingsSchema,
  type InvoiceSettingsInput,
  uuidSchema,
} from '@ximo/shared';
import type { Database } from '../../database/types.js';
import { requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validation.js';
import { notFound } from '../../shared/errors.js';
import { sendData } from '../../shared/http.js';

export function settingsRouter(database: Database): Router {
  const router = Router();
  router.get('/', async (request, response) => {
    const result = await database.query(
      `select os.business_name as "businessName",o.currency,o.timezone,
        os.tax_rate::text as "taxRate",os.receipt_header as "receiptHeader",
        os.receipt_footer as "receiptFooter",
        os.allow_negative_inventory as "allowNegativeInventory",
        os.payment_methods::text[] as "paymentMethods",
        os.vat_registered as "vatRegistered",
        os.target_margin_percent::text as "targetMarginPercent",
        os.low_margin_threshold_percent::text as "lowMarginThresholdPercent"
       from organization_settings os join organizations o on o.id=os.organization_id
       where os.organization_id=$1`,
      [request.authUser!.organization.id],
    );
    sendData(response, result.rows[0]);
  });
  router.get('/invoice', requirePermission('settings:manage'), async (request, response) => {
    const organizationId = request.authUser!.organization.id;
    const [settings, branches, registers] = await Promise.all([
      database.query(
        `select coalesce(invoice_registered_name,'') as "registeredName",
          coalesce(invoice_tin,'') as tin,vat_registered as "vatRegistered"
         from organization_settings where organization_id=$1`,
        [organizationId],
      ),
      database.query(
        `select id,name,coalesce(address,'') as address,
          coalesce(tin_branch_code,'') as "tinBranchCode"
         from branches where organization_id=$1 and is_active order by name`,
        [organizationId],
      ),
      database.query(
        `select r.id,r.name,r.branch_id as "branchId",coalesce(r.bir_min,'') as min,
          coalesce(r.bir_serial_number,'') as "serialNumber",
          coalesce(r.bir_ptu_number,'') as "ptuNumber",
          coalesce(r.bir_ptu_issued_on::text,'') as "ptuIssuedOn",
          r.last_invoice_number::text as "lastInvoiceNumber",
          r.invoice_device_id is not null as "hasDevice"
         from registers r join branches b on b.id=r.branch_id and b.is_active
         where r.organization_id=$1 and r.is_active order by r.name`,
        [organizationId],
      ),
    ]);
    sendData(response, {
      ...settings.rows[0],
      branches: branches.rows,
      registers: registers.rows,
    });
  });
  router.put(
    '/invoice',
    requirePermission('settings:manage'),
    validateBody(invoiceSettingsSchema),
    async (request, response) => {
      const input = request.body as InvoiceSettingsInput;
      const organizationId = request.authUser!.organization.id;
      await database.transaction(async (tx) => {
        await tx.query(
          `update organization_settings set invoice_registered_name=nullif($2,''),
            invoice_tin=nullif($3,''),vat_registered=$4,updated_at=now()
           where organization_id=$1`,
          [organizationId, input.registeredName, input.tin, input.vatRegistered],
        );
        for (const branch of input.branches) {
          const updated = await tx.query(
            `update branches set tin_branch_code=nullif($3,''),updated_at=now()
             where id=$1 and organization_id=$2`,
            [branch.id, organizationId, branch.tinBranchCode],
          );
          if (!updated.rowCount) throw notFound('Branch');
        }
        for (const register of input.registers) {
          const updated = await tx.query(
            `update registers set bir_min=nullif($3,''),bir_serial_number=nullif($4,''),
              bir_ptu_number=nullif($5,''),bir_ptu_issued_on=nullif($6,'')::date,updated_at=now()
             where id=$1 and organization_id=$2`,
            [
              register.id,
              organizationId,
              register.min,
              register.serialNumber,
              register.ptuNumber,
              register.ptuIssuedOn,
            ],
          );
          if (!updated.rowCount) throw notFound('Register');
        }
        await tx.query(
          `insert into audit_logs (
            organization_id,actor_id,action,entity_type,entity_id,after_data
           ) values ($1,$2,'settings.invoice_updated','organization',$1,$3::jsonb)`,
          [organizationId, request.authUser!.id, JSON.stringify(input)],
        );
      });
      sendData(response, { saved: true });
    },
  );
  router.post(
    '/invoice/registers/:id/release-device',
    requirePermission('settings:manage'),
    async (request, response) => {
      const id = uuidSchema.parse(request.params.id);
      const organizationId = request.authUser!.organization.id;
      await database.transaction(async (tx) => {
        const released = await tx.query(
          `update registers set invoice_device_id=null,updated_at=now()
           where id=$1 and organization_id=$2`,
          [id, organizationId],
        );
        if (!released.rowCount) throw notFound('Register');
        await tx.query(
          `insert into audit_logs (
            organization_id,actor_id,action,entity_type,entity_id
           ) values ($1,$2,'register.device_released','register',$3)`,
          [organizationId, request.authUser!.id, id],
        );
      });
      sendData(response, { released: true });
    },
  );
  router.put(
    '/',
    requirePermission('settings:manage'),
    validateBody(organizationSettingsSchema),
    async (request, response) => {
      const input = request.body;
      const organizationId = request.authUser!.organization.id;
      const result = await database.transaction(async (tx) => {
        await tx.query('update organizations set name=$2,currency=$3,timezone=$4 where id=$1', [
          organizationId,
          input.businessName,
          input.currency,
          input.timezone,
        ]);
        const updated = await tx.query(
          `update organization_settings set business_name=$2,tax_rate=$3,receipt_header=$4,
            receipt_footer=$5,allow_negative_inventory=$6,payment_methods=$7,
            target_margin_percent=$8,low_margin_threshold_percent=$9,updated_at=now()
           where organization_id=$1
           returning business_name as "businessName",tax_rate::text as "taxRate",
            receipt_header as "receiptHeader",receipt_footer as "receiptFooter",
            allow_negative_inventory as "allowNegativeInventory",
            payment_methods::text[] as "paymentMethods",
            target_margin_percent::text as "targetMarginPercent",
            low_margin_threshold_percent::text as "lowMarginThresholdPercent"`,
          [
            organizationId,
            input.businessName,
            input.taxRate,
            input.receiptHeader,
            input.receiptFooter,
            input.allowNegativeInventory,
            input.paymentMethods,
            input.targetMarginPercent,
            input.lowMarginThresholdPercent,
          ],
        );
        await tx.query(
          `insert into audit_logs (
            organization_id,actor_id,action,entity_type,entity_id,after_data
           ) values ($1,$2,'settings.updated','organization',$1,$3::jsonb)`,
          [organizationId, request.authUser!.id, JSON.stringify(input)],
        );
        return updated.rows[0];
      });
      sendData(response, result);
    },
  );
  return router;
}
