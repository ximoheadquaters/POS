import { z } from 'zod';
import {
  BUSINESS_PROFILES,
  EMPLOYEE_ROLE_CODES,
  MODULE_CODES,
  PAYMENT_METHODS,
  PERMISSIONS,
  PREPARATION_BEHAVIORS,
  ROLE_CODES,
} from './constants.js';
import { moneyStringSchema } from './money.js';
import { validateUnitConversion } from './units.js';

export const uuidSchema = z.uuid();
export const dateTimeSchema = z.iso.datetime({ offset: true });
const optionalBarcodeSchema = z.preprocess(
  (value) =>
    value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value,
  z.string().trim().min(3).max(80).optional(),
);

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(1000).default(20),
  search: z.string().trim().max(120).optional(),
});

export const productLookupSchema = z.object({
  code: z.string().trim().min(3).max(80),
});

export const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(8).max(200),
});

export const createEmployeeSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  email: z.email().transform((value) => value.trim().toLowerCase()),
  temporaryPassword: z.string().min(12).max(200),
  pin: z
    .string()
    .transform((val) => (val && val.trim() ? val.trim() : undefined))
    .pipe(z.string().min(4).max(8).optional())
    .optional(),
  role: z.enum(EMPLOYEE_ROLE_CODES),
  branchIds: z
    .array(uuidSchema)
    .min(1)
    .max(100)
    .refine((values) => new Set(values).size === values.length, 'Select each branch only once'),
});

export const branchSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .min(2)
    .max(24)
    .regex(/^[A-Z0-9_-]+$/),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(40).optional(),
  isActive: z.boolean().default(true),
});

export const categorySchema = z.object({
  branchId: uuidSchema,
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  isActive: z.boolean().default(true),
});

export const brandSchema = z.object({
  branchId: uuidSchema,
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  isActive: z.boolean().default(true),
});

export const productUnitCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(24)
  .regex(/^[a-z][a-z0-9_-]*$/);

export const productUnitSchema = z.object({
  code: productUnitCodeSchema,
  name: z.string().trim().min(1).max(80),
  kind: z.enum(['discrete', 'decimal']).default('discrete'),
  defaultStep: z.number().positive().max(1_000_000).multipleOf(0.001).default(1),
  isActive: z.boolean().default(true),
});

export const productInventoryRoleSchema = z.enum(['sellable', 'ingredient', 'both']);
export const preparationBehaviorSchema = z.enum(PREPARATION_BEHAVIORS);
export const businessProfileSchema = z.enum(BUSINESS_PROFILES);

export const productSchema = z.object({
  categoryId: uuidSchema.nullable().optional(),
  brandId: uuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(180),
  sku: z.string().trim().min(1).max(80),
  barcode: optionalBarcodeSchema,
  unit: productUnitCodeSchema.default('piece'),
  inventoryRole: productInventoryRoleSchema.default('sellable'),
  preparationBehavior: preparationBehaviorSchema.default('standard'),
  trackInventory: z.boolean().default(true),
  description: z.string().trim().max(2000).optional(),
  cost: moneyStringSchema,
  sellingPrice: moneyStringSchema,
  taxRate: z
    .string()
    .regex(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/)
    .default('0.00'),
  isTaxInclusive: z.boolean().default(false),
  isZeroRated: z.boolean().optional(),
  status: z.enum(['active', 'inactive', 'pending_receipt']).default('active'),
  imagePath: z.string().trim().max(500).optional(),
});

export const recipeItemSchema = z.object({
  ingredientProductId: uuidSchema,
  ingredientVariantId: uuidSchema.nullable().optional(),
  quantityRequired: z.number().positive().max(1_000_000),
  unit: productUnitCodeSchema.default('piece'),
});

export const saveRecipeSchema = z.object({
  items: z.array(recipeItemSchema),
  costOverride: moneyStringSchema.optional(),
});

export const updateProductSchema = z.object({
  categoryId: uuidSchema.nullable().optional(),
  brandId: uuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(180).optional(),
  sku: z.string().trim().min(1).max(80).optional(),
  // Null explicitly removes an existing barcode. Undefined leaves it unchanged.
  barcode: optionalBarcodeSchema.nullable().optional(),
  unit: productUnitCodeSchema.optional(),
  inventoryRole: productInventoryRoleSchema.optional(),
  preparationBehavior: preparationBehaviorSchema.optional(),
  trackInventory: z.boolean().optional(),
  description: z.string().trim().max(2000).optional(),
  cost: moneyStringSchema.optional(),
  sellingPrice: moneyStringSchema.optional(),
  taxRate: z
    .string()
    .regex(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/)
    .optional(),
  isTaxInclusive: z.boolean().optional(),
  isZeroRated: z.boolean().optional(),
  status: z.enum(['active', 'inactive', 'pending_receipt']).optional(),
  imagePath: z.string().trim().max(500).optional(),
});

export const createProductSchema = productSchema
  .extend({
    branchId: uuidSchema,
    openingQuantity: z.number().min(0).max(1_000_000).multipleOf(0.001).default(0),
    openingContainerQuantity: z.number().min(0).max(1_000_000).multipleOf(0.001).default(0),
    sellingUnits: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(120),
          sku: z.string().trim().min(1).max(80),
          barcode: optionalBarcodeSchema,
          unit: productUnitCodeSchema,
          unitsPerBase: z.number().positive().max(1_000_000).multipleOf(0.001),
          cost: moneyStringSchema.optional(),
          sellingPrice: moneyStringSchema,
          isPortioningContainer: z.boolean().default(false),
        }),
      )
      .max(20)
      .default([]),
  })
  .superRefine((input, context) => {
    const unitCodes = new Set<string>();
    for (const [index, unit] of input.sellingUnits.entries()) {
      const normalizedCode = unit.unit.toLowerCase().trim();
      if (unitCodes.has(normalizedCode)) {
        context.addIssue({
          code: 'custom',
          path: ['sellingUnits', index, 'unit'],
          message: `Duplicate selling unit '${unit.unit}' is not allowed`,
        });
      }
      unitCodes.add(normalizedCode);

      const validation = validateUnitConversion(input.unit, unit.unit, unit.unitsPerBase);
      if (!validation.valid) {
        context.addIssue({
          code: 'custom',
          path: ['sellingUnits', index, 'unit'],
          message: validation.reason || 'Invalid unit conversion configuration',
        });
      }
    }

    const portioningUnits = input.sellingUnits.filter((unit) => unit.isPortioningContainer);
    if (portioningUnits.length > 1) {
      context.addIssue({
        code: 'custom',
        path: ['sellingUnits'],
        message: 'Select only one whole-container unit for portioning',
      });
    }
    if (portioningUnits.some((unit) => unit.unitsPerBase <= 1)) {
      context.addIssue({
        code: 'custom',
        path: ['sellingUnits'],
        message: 'A portioning container must contain more than one base unit',
      });
    }
    if (input.openingContainerQuantity > 0 && portioningUnits.length !== 1) {
      context.addIssue({
        code: 'custom',
        path: ['openingContainerQuantity'],
        message: 'Choose a portioning container before entering sealed opening stock',
      });
    }
    if (!Number.isInteger(input.openingContainerQuantity)) {
      context.addIssue({
        code: 'custom',
        path: ['openingContainerQuantity'],
        message: 'Sealed opening stock must be a whole number of containers',
      });
    }
  });

export const productVariantSchema = z.object({
  name: z.string().trim().min(1).max(120),
  sku: z.string().trim().min(1).max(80),
  barcode: optionalBarcodeSchema,
  unit: productUnitCodeSchema.default('piece'),
  unitsPerBase: z.number().positive().max(1_000_000).multipleOf(0.001).default(1),
  cost: moneyStringSchema.optional(),
  sellingPrice: moneyStringSchema.optional(),
  isActive: z.boolean().default(true),
  isPortioningContainer: z.boolean().default(false),
});

export const stockAdjustmentSchema = z.object({
  branchId: uuidSchema,
  productId: uuidSchema,
  variantId: uuidSchema.nullable().optional(),
  quantityDelta: z
    .number()
    .min(-1_000_000)
    .max(1_000_000)
    .multipleOf(0.001)
    .refine((value) => value !== 0),
  reason: z.string().trim().min(3).max(300),
  pool: z.enum(['shared', 'sealed', 'opened']).default('shared'),
});

export const openPortioningStockSchema = z.object({
  branchId: uuidSchema,
  productId: uuidSchema,
  containerQuantity: z.number().positive().max(1_000_000).multipleOf(0.001),
  reason: z.string().trim().min(3).max(300).default('Opened for portioning'),
});

export const productionBatchSchema = z.object({
  branchId: uuidSchema,
  productId: uuidSchema,
  quantityProduced: z.number().positive().max(1_000_000).multipleOf(0.001),
  notes: z.string().trim().max(1000).optional(),
});

const purchaseQuantitySchema = z.number().positive().max(1_000_000).multipleOf(0.001);

export const supplierSchema = z.object({
  branchId: uuidSchema,
  name: z.string().trim().min(2).max(180),
  contactName: z.string().trim().max(120).optional(),
  email: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.email().optional(),
  ),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(500).optional(),
  taxId: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(1000).optional(),
  isActive: z.boolean().default(true),
});

export const purchaseOrderItemSchema = z.object({
  productId: uuidSchema,
  variantId: uuidSchema.nullable().optional(),
  quantity: purchaseQuantitySchema,
  unitCost: moneyStringSchema,
});

export const purchaseOrderSchema = z.object({
  branchId: uuidSchema,
  supplierId: uuidSchema,
  expectedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  supplierReference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(1000).optional(),
  items: z.array(purchaseOrderItemSchema).min(1).max(250),
});

export const receivePurchaseOrderSchema = z.object({
  receivedAt: z.iso.datetime({ offset: true }).optional(),
  supplierInvoiceNumber: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(1000).optional(),
  items: z
    .array(
      z.object({
        purchaseOrderItemId: uuidSchema,
        quantity: purchaseQuantitySchema,
      }),
    )
    .min(1)
    .max(250),
});

export const purchaseReturnSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  resolution: z.enum(['refund', 'replacement', 'supplier_credit']),
  supplierReference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(1000).optional(),
  items: z
    .array(
      z.object({
        purchaseOrderItemId: uuidSchema,
        quantity: purchaseQuantitySchema,
      }),
    )
    .min(1)
    .max(250),
});

export const supplierInvoiceSchema = z
  .object({
    stockReceiptId: uuidSchema.nullable().optional(),
    invoiceNumber: z.string().trim().min(1).max(120),
    invoiceDate: z.iso.date(),
    dueDate: z.iso.date().nullable().optional(),
    total: moneyStringSchema.refine((value) => Number(value) > 0, 'Invoice total must be positive'),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine((input) => !input.dueDate || input.dueDate >= input.invoiceDate, {
    path: ['dueDate'],
    message: 'Due date cannot be before the invoice date',
  });

export const supplierPaymentSourceSchema = z.enum([
  'cashier_drawer',
  'owner_cash',
  'bank_transfer',
  'ewallet',
  'cheque',
]);

export const supplierPaymentSchema = z
  .object({
    amount: moneyStringSchema.refine((value) => Number(value) > 0, 'Payment must be positive'),
    source: supplierPaymentSourceSchema,
    registerId: uuidSchema.nullable().optional(),
    shiftId: uuidSchema.nullable().optional(),
    reference: z.string().trim().max(160).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine(
    (input) =>
      input.source !== 'cashier_drawer' || (Boolean(input.registerId) && Boolean(input.shiftId)),
    {
      path: ['shiftId'],
      message: 'An open register shift is required when paying from the cashier drawer',
    },
  )
  .refine((input) => input.source === 'cashier_drawer' || (!input.registerId && !input.shiftId), {
    path: ['shiftId'],
    message: 'Register details are only allowed for cashier-drawer payments',
  });

export const supplierRefundSchema = z.object({
  supplierPaymentId: uuidSchema,
  amount: moneyStringSchema.refine((value) => Number(value) > 0, 'Refund must be positive'),
  registerId: uuidSchema.optional().nullable(),
  shiftId: uuidSchema.optional().nullable(),
  reference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const openShiftSchema = z.object({
  registerId: uuidSchema,
  startingCash: moneyStringSchema,
  cashierId: uuidSchema.optional(),
});

export const cashMovementSchema = z.object({
  shiftId: uuidSchema,
  type: z.enum(['cash_in', 'cash_out']),
  amount: moneyStringSchema.refine((value) => value !== '0' && value !== '0.00'),
  reason: z.string().trim().min(3).max(300),
});

export const closeShiftSchema = z.object({
  actualCash: moneyStringSchema,
  notes: z.string().trim().max(500).optional(),
});

export const cartItemSchema = z.object({
  productId: uuidSchema,
  variantId: uuidSchema.nullable().optional(),
  quantity: z.number().positive().max(999_999).multipleOf(0.001),
  /** Optional POS-locked price (e.g. combo allocation). When set, checkout uses this instead of catalog price. */
  unitPrice: moneyStringSchema.optional(),
  promoId: uuidSchema.optional(),
  /** For a companion: the ID holder's discount on this sale skips the item. */
  fullPrice: z.boolean().optional(),
});

/** Nine digits, with an optional three to five digit branch code. Dashes and spaces are allowed. */
export const tinSchema = z
  .string()
  .trim()
  .max(24)
  .refine(
    (value) => /^[\d\s-]+$/.test(value) && /^\d{9}(\d{3,5})?$/.test(value.replace(/\D/g, '')),
    'Enter a valid TIN, for example 123-456-789',
  );

const statutoryDiscountHolder = {
  name: z.string().trim().min(2, 'Enter the name on the ID').max(180),
  idNumber: z.string().trim().min(3, 'Enter the ID number').max(60),
  tin: tinSchema.optional(),
};

export const birthDateSchema = z.iso
  .date('Enter the birth date as year-month-day, for example 2020-05-31')
  .refine(
    (value) => value >= '1900-01-01' && Date.parse(value) <= Date.now(),
    'Enter a birth date in the past',
  );

export const discountSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('fixed'), value: moneyStringSchema }),
  z.object({
    type: z.literal('percentage'),
    value: z.string().regex(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/),
  }),
  z.object({ type: z.literal('senior'), ...statutoryDiscountHolder }),
  z.object({ type: z.literal('pwd'), ...statutoryDiscountHolder }),
  z.object({
    type: z.literal('solo_parent'),
    ...statutoryDiscountHolder,
    // The solo parent sales book lists the child the goods are for.
    childName: z.string().trim().min(2, "Enter the child's name").max(180),
    childBirthDate: birthDateSchema,
  }),
  z.object({ type: z.literal('athlete'), ...statutoryDiscountHolder }),
  z.object({ type: z.literal('senior_basic'), ...statutoryDiscountHolder }),
]);

export const paymentSchema = z.object({
  method: z.enum(PAYMENT_METHODS),
  amount: moneyStringSchema,
  reference: z.string().trim().max(120).optional(),
  tendered: moneyStringSchema.optional(),
});

export const createRegisterSchema = z.object({
  branchId: uuidSchema,
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  code: z
    .string()
    .trim()
    .min(2, 'Code must be at least 2 characters')
    .max(24)
    .regex(
      /^[A-Z0-9_-]+$/,
      'Code can only contain uppercase letters, numbers, hyphens, and underscores',
    ),
});

export type CreateRegisterInput = z.infer<typeof createRegisterSchema>;

export const checkoutSchema = z.object({
  branchId: uuidSchema,
  registerId: uuidSchema,
  shiftId: uuidSchema,
  customerId: uuidSchema.nullable().optional(),
  items: z.array(cartItemSchema).min(1).max(250),
  discount: discountSchema.optional(),
  payments: z.array(paymentSchema).min(1).max(10),
  note: z.string().trim().max(500).optional(),
  /** The device making the sale. A BIR-registered register accepts one device only. */
  deviceId: z.string().trim().min(8).max(100).optional(),
  /** Last invoice number this device issued, so sales still waiting to sync keep their numbers. */
  lastInvoiceNumber: z.number().int().min(0).optional(),
  /** Set when the sale was made without a connection and is being sent later. */
  offline: z
    .object({
      issuedAt: z.iso.datetime({ offset: true }),
      invoiceNumber: z.number().int().positive().optional(),
    })
    .optional(),
});

export const holdSaleSchema = z.object({
  branchId: uuidSchema,
  registerId: uuidSchema.nullable().optional(),
  shiftId: uuidSchema.nullable().optional(),
  customerId: uuidSchema.nullable().optional(),
  note: z.string().trim().max(500).optional(),
  items: z.array(cartItemSchema).min(1).max(250),
});

export const returnSchema = z.object({
  branchId: uuidSchema,
  registerId: uuidSchema,
  shiftId: uuidSchema,
  managerPin: z.string().trim().min(4).max(8),
  /** The whole sale is undone at the register. The BIR reports voids apart from returns. */
  isVoid: z.boolean().optional(),
  restock: z.boolean().default(true).optional(),
  items: z
    .array(
      z.object({
        saleItemId: uuidSchema,
        quantity: z.number().positive().max(999_999).multipleOf(0.001),
        restock: z.boolean().optional(),
      }),
    )
    .min(1),
  reason: z.string().trim().min(3).max(500),
  refundMethod: z.enum(PAYMENT_METHODS),
});

export const customerSchema = z.object({
  branchId: uuidSchema,
  name: z.string().trim().min(1).max(180),
  email: z.email().optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(500).optional(),
  tin: tinSchema.optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const organizationSettingsSchema = z
  .object({
    businessName: z.string().trim().min(2).max(180),
    currency: z.string().length(3).toUpperCase(),
    timezone: z.string().min(3).max(80),
    taxRate: z.string().regex(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/),
    receiptHeader: z.string().max(500),
    receiptFooter: z.string().max(500),
    allowNegativeInventory: z.boolean(),
    paymentMethods: z.array(z.enum(PAYMENT_METHODS)).min(1),
    targetMarginPercent: z.string().regex(/^(\d{1,2}(\.\d{1,2})?)$/),
    lowMarginThresholdPercent: z.string().regex(/^(\d{1,2}(\.\d{1,2})?)$/),
  })
  .refine(
    (settings) =>
      Number(settings.lowMarginThresholdPercent) <= Number(settings.targetMarginPercent),
    {
      path: ['lowMarginThresholdPercent'],
      message: 'Low-margin warning must not exceed the target margin',
    },
  );

const invoiceText = (max: number) => z.string().trim().max(max);

/** Business and register details printed on invoices. Blank means not yet issued. */
export const invoiceSettingsSchema = z.object({
  registeredName: invoiceText(180),
  tin: z
    .string()
    .trim()
    .refine((value) => !value || /^\d{9}$/.test(value.replace(/[\s-]/g, '')), {
      message: 'Enter the 9-digit TIN without the branch code',
    }),
  vatRegistered: z.boolean(),
  branches: z
    .array(
      z.object({
        id: uuidSchema,
        tinBranchCode: z
          .string()
          .trim()
          .regex(/^(\d{3,5})?$/, 'The branch code has 3 to 5 digits'),
      }),
    )
    .max(200),
  registers: z
    .array(
      z.object({
        id: uuidSchema,
        min: invoiceText(60),
        serialNumber: invoiceText(60),
        ptuNumber: invoiceText(60),
        ptuIssuedOn: z.iso.date().or(z.literal('')),
      }),
    )
    .max(500),
});
export type InvoiceSettingsInput = z.infer<typeof invoiceSettingsSchema>;

export const organizationProfileSchema = z.object({
  name: z.string().trim().min(2).max(180),
  currency: z.string().trim().length(3).toUpperCase(),
  timezone: z.string().trim().min(3).max(80),
  businessProfile: businessProfileSchema.optional(),
  logoPath: z.string().trim().max(500).nullable(),
});

export const roleCodeSchema = z.enum(ROLE_CODES);
export const permissionSchema = z.enum(PERMISSIONS);
export const moduleCodeSchema = z.enum(MODULE_CODES);

export const createStockTransferSchema = z
  .object({
    fromBranchId: uuidSchema,
    toBranchId: uuidSchema,
    notes: z.string().trim().max(1000).optional(),
    items: z
      .array(
        z.object({
          productId: uuidSchema,
          quantity: z.number().positive('Quantity must be greater than zero'),
          pool: z.enum(['shared', 'sealed', 'opened']).default('shared'),
        }),
      )
      .min(1, 'At least one item is required'),
  })
  .refine((val) => val.fromBranchId !== val.toBranchId, {
    path: ['toBranchId'],
    message: 'Destination branch must be different from source branch',
  });

export type CreateStockTransferInput = z.infer<typeof createStockTransferSchema>;

export const promotionTypeSchema = z.enum([
  'combo_bundle',
  'buy_x_get_y',
  'tiered_quantity',
  'percentage_discount',
  'fixed_discount',
]);

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

export const createPromotionSchema = z
  .object({
    branchId: uuidSchema,
    name: z.string().trim().min(2).max(180),
    code: z.preprocess(emptyToUndefined, z.string().trim().max(50).optional()),
    description: z.preprocess(emptyToUndefined, z.string().trim().max(1000).optional()),
    type: promotionTypeSchema,
    comboPrice: z.preprocess(emptyToUndefined, moneyStringSchema.optional()),
    discountPercentage: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^(\d{1,2}(\.\d{1,2})?|100(\.0{1,2})?)$/)
        .optional(),
    ),
    discountAmount: z.preprocess(emptyToUndefined, moneyStringSchema.optional()),
    minOrderQuantity: z.number().int().min(1).optional(),
    startDate: z.preprocess(emptyToUndefined, z.string().optional()),
    endDate: z.preprocess(emptyToUndefined, z.string().optional()),
    isActive: z.boolean().default(true),
    items: z
      .array(
        z.object({
          productId: uuidSchema,
          role: z
            .enum(['trigger_item', 'discounted_item', 'combo_component'])
            .default('combo_component'),
          requiredQuantity: z.number().int().min(1).default(1),
        }),
      )
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type === 'combo_bundle' && !value.comboPrice) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comboPrice'],
        message: 'Combo bundle requires a combo price',
      });
    }
    if (value.type === 'percentage_discount' && !value.discountPercentage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discountPercentage'],
        message: 'Percentage discount requires a discount percentage',
      });
    }
    if (value.type === 'fixed_discount' && !value.discountAmount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discountAmount'],
        message: 'Fixed discount requires a discount amount',
      });
    }
    if (
      (value.type === 'combo_bundle' || value.type === 'buy_x_get_y') &&
      (!value.items || value.items.length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['items'],
        message: 'Add at least one product component',
      });
    }
  });

export const updatePromotionSchema = createPromotionSchema;
export type CreatePromotionInput = z.infer<typeof createPromotionSchema>;
export type UpdatePromotionInput = z.infer<typeof updatePromotionSchema>;

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>;
export type BranchInput = z.infer<typeof branchSchema>;
export type CategoryInput = z.infer<typeof categorySchema>;
export type BrandInput = z.infer<typeof brandSchema>;
export type ProductUnitInput = z.infer<typeof productUnitSchema>;
export type ProductInput = z.infer<typeof productSchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type ProductVariantInput = z.infer<typeof productVariantSchema>;
export type StockAdjustmentInput = z.infer<typeof stockAdjustmentSchema>;
export type ProductionBatchInput = z.infer<typeof productionBatchSchema>;
export type SupplierInput = z.infer<typeof supplierSchema>;
export type PurchaseOrderInput = z.infer<typeof purchaseOrderSchema>;
export type ReceivePurchaseOrderInput = z.infer<typeof receivePurchaseOrderSchema>;
export type PurchaseReturnInput = z.infer<typeof purchaseReturnSchema>;
export type SupplierInvoiceInput = z.infer<typeof supplierInvoiceSchema>;
export type SupplierPaymentInput = z.infer<typeof supplierPaymentSchema>;
export type SupplierPaymentSource = z.infer<typeof supplierPaymentSourceSchema>;
export type SupplierRefundInput = z.infer<typeof supplierRefundSchema>;
export type OpenShiftInput = z.infer<typeof openShiftSchema>;
export type CashMovementInput = z.infer<typeof cashMovementSchema>;
export type CloseShiftInput = z.infer<typeof closeShiftSchema>;
export type CheckoutInput = z.infer<typeof checkoutSchema>;
export type HoldSaleInput = z.infer<typeof holdSaleSchema>;
export type ReturnInput = z.infer<typeof returnSchema>;
export type CustomerInput = z.infer<typeof customerSchema>;
export const posBarcodeItemSchema = z.object({
  productId: uuidSchema,
  productName: z.string(),
  sellingUnitId: uuidSchema.nullable(),
  productVariantId: uuidSchema.nullable(),
  sellingUnitCode: productUnitCodeSchema,
  sellingUnitName: z.string(),
  baseUnitsPerSellingUnit: z.number().positive(),
  unitPrice: moneyStringSchema,
  currency: z.string(),
  barcode: z.string(),
  currentStock: z.string(),
  isInventoryTracked: z.boolean(),
  taxRate: z.string().optional(),
  isTaxInclusive: z.boolean().optional(),
  isZeroRated: z.boolean().optional(),
  isActive: z.boolean(),
  isSellable: z.boolean(),
});

export type POSBarcodeItem = z.infer<typeof posBarcodeItemSchema>;

export type OrganizationSettingsInput = z.infer<typeof organizationSettingsSchema>;
export type OrganizationProfileInput = z.infer<typeof organizationProfileSchema>;
