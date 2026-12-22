import { Router } from 'express';
import {
  cashMovementSchema,
  closeShiftSchema,
  createRegisterSchema,
  openShiftSchema,
  uuidSchema,
} from '@ximo/shared';
import { z } from 'zod';
import type { Database } from '../../database/types.js';
import { requireBranchAccess, requireAnyModule, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validation.js';
import { sendData } from '../../shared/http.js';
import { ShiftService } from '../../registers/shift-service.js';
import type { InvoiceSupplier } from '../../sales/invoice-details.js';
import { forbidden } from '../../shared/errors.js';

export function registersRouter(database: Database, invoiceSupplier?: InvoiceSupplier): Router {
  const router = Router();
  const shifts = new ShiftService(database, invoiceSupplier);
  router.use(requireAnyModule('registers', 'pos'));
  router.get(
    '/',
    requirePermission('registers:read', 'shifts:open', 'shifts:close', 'cash:move'),
    requireBranchAccess('query'),
    async (request, response) => {
      const result = await database.query(
        `select r.id,r.name,r.code,r.is_active as "isActive",
          rs.id as "activeShiftId",rs.cashier_id as "activeCashierId",
          rs.opened_at as "shiftOpenedAt",
          (os.invoice_tin is not null and r.bir_min is not null
            and r.bir_ptu_number is not null) as "issuesInvoices",
          r.invoice_device_id as "invoiceDeviceId"
         from registers r
         join organization_settings os on os.organization_id=r.organization_id
         left join register_shifts rs on rs.register_id=r.id and rs.status='open'
         where r.organization_id=$1 and r.branch_id=$2 order by r.name`,
        [request.authUser!.organization.id, request.query.branchId],
      );
      sendData(response, result.rows);
    },
  );
  router.get(
    '/eligible-cashiers',
    requirePermission('shifts:open'),
    requirePermission('users:manage'),
    requireBranchAccess('query'),
    async (request, response) => {
      if (!['owner', 'administrator', 'manager'].includes(request.authUser!.role)) {
        throw forbidden('SHIFT_ASSIGNMENT_DENIED', 'You cannot assign cashier shifts');
      }
      const result = await database.query(
        `select p.id,p.display_name as "displayName"
         from profiles p
         join roles role on role.id=p.role_id and role.organization_id=p.organization_id
         join user_branches ub on ub.user_id=p.id and ub.organization_id=p.organization_id
         where p.organization_id=$1 and p.is_active and role.code='cashier'
           and ub.branch_id=$2
         order by p.display_name`,
        [request.authUser!.organization.id, request.query.branchId],
      );
      sendData(response, result.rows);
    },
  );
  router.post(
    '/',
    requirePermission('registers:manage'),
    requireBranchAccess('body'),
    validateBody(createRegisterSchema),
    async (request, response) => {
      const result = await database.query(
        `insert into registers (organization_id,branch_id,name,code)
         values ($1,$2,$3,$4) returning id,name,code,is_active as "isActive"`,
        [
          request.authUser!.organization.id,
          request.body.branchId,
          request.body.name,
          request.body.code,
        ],
      );
      sendData(response, result.rows[0], 201);
    },
  );
  router.post(
    '/shifts/open',
    requirePermission('shifts:open'),
    requireBranchAccess('body'),
    validateBody(openShiftSchema.extend({ branchId: uuidSchema })),
    async (request, response) => {
      const result = await shifts.open(
        {
          userId: request.authUser!.id,
          organizationId: request.authUser!.organization.id,
          canAssignCashier:
            ['owner', 'administrator', 'manager'].includes(request.authUser!.role) &&
            request.authUser!.permissions.includes('users:manage'),
        },
        request.body.branchId,
        request.body,
      );
      sendData(response, result, 201);
    },
  );
  router.post(
    '/cash-movements',
    requirePermission('cash:move'),
    requireBranchAccess('body'),
    validateBody(cashMovementSchema.extend({ branchId: uuidSchema })),
    async (request, response) => {
      const result = await shifts.cashMovement(
        { userId: request.authUser!.id, organizationId: request.authUser!.organization.id },
        request.body.branchId,
        request.body,
      );
      sendData(response, result, 201);
    },
  );
  router.post(
    '/shifts/:shiftId/close',
    requirePermission('shifts:close'),
    validateBody(closeShiftSchema),
    async (request, response) => {
      const result = await shifts.close(
        { userId: request.authUser!.id, organizationId: request.authUser!.organization.id },
        uuidSchema.parse(request.params.shiftId),
        request.body,
      );
      sendData(response, result);
    },
  );
  return router;
}
