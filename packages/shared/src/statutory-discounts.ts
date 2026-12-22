/**
 * Discounts the law gives to holders of a government ID. The cashier chooses the items that
 * are for the holder; companions' items are charged in full.
 */
export const STATUTORY_DISCOUNT_KINDS = [
  'senior',
  'pwd',
  'solo_parent',
  'athlete',
  'senior_basic',
] as const;

export type StatutoryDiscountKind = (typeof STATUTORY_DISCOUNT_KINDS)[number];

export interface StatutoryDiscountRule {
  /** Name on screen and on the invoice. */
  label: string;
  /** The discount line on a receipt. */
  discountLine: string;
  /** Short name after a discounted item on a receipt. */
  mark: string;
  idLabel: string;
  percent: string;
  /** True when no VAT is charged on the holder's items, before the discount. */
  vatExempt: boolean;
  /** Most discount one holder can get in a week (Monday to Sunday), when the law caps it. */
  weeklyCap?: string;
  /** One line on the payment screen about who qualifies and what. */
  hint: string;
}

export const STATUTORY_DISCOUNTS: Record<StatutoryDiscountKind, StatutoryDiscountRule> = {
  senior: {
    label: 'Senior citizen',
    discountLine: 'Less 20% senior discount',
    mark: 'Senior',
    idLabel: 'OSCA ID no.',
    percent: '20',
    vatExempt: true,
    hint: 'No VAT, then 20% off (RA 9994).',
  },
  pwd: {
    label: 'PWD',
    discountLine: 'Less 20% PWD discount',
    mark: 'PWD',
    idLabel: 'PWD ID no.',
    percent: '20',
    vatExempt: true,
    hint: 'No VAT, then 20% off (RA 10754).',
  },
  solo_parent: {
    label: 'Solo parent',
    discountLine: 'Less 10% solo parent discount',
    mark: 'Solo parent',
    idLabel: 'Solo parent ID no.',
    percent: '10',
    vatExempt: true,
    hint: "No VAT, then 10% off. Only for the child's milk, food, supplements, medicine and diapers (RA 11861).",
  },
  athlete: {
    label: 'National athlete or coach',
    discountLine: 'Less 20% NAAC discount',
    mark: 'NAAC',
    idLabel: 'PNSTM ID no.',
    percent: '20',
    vatExempt: false,
    hint: '20% off sports gear, uniforms, medicine, meals, lodging and travel (RA 10699).',
  },
  senior_basic: {
    label: 'Senior 5% on basic goods',
    discountLine: 'Less 5% senior discount (basic goods)',
    mark: 'Senior 5%',
    idLabel: 'OSCA ID no.',
    percent: '5',
    vatExempt: false,
    weeklyCap: '125.00',
    hint: 'Only for basic necessities and prime goods. At most ₱125 off per senior per week (DTI-DA JAO 24-02).',
  },
};

export function isStatutoryDiscount(
  type: string | null | undefined,
): type is StatutoryDiscountKind {
  return (STATUTORY_DISCOUNT_KINDS as readonly string[]).includes(type ?? '');
}
