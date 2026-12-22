/** Accredited POS supplier details printed at the bottom of every invoice. */
export interface InvoiceSupplier {
  name: string;
  address: string;
  tin: string;
  accreditationNumber: string;
  accreditationIssued: string;
  accreditationValidUntil: string;
}

export interface InvoiceSource {
  registered_name?: string | null;
  business_name?: string | null;
  tin?: string | null;
  vat_registered?: boolean | null;
  tin_branch_code?: string | null;
  branch_address?: string | null;
  bir_min?: string | null;
  bir_serial_number?: string | null;
  bir_ptu_number?: string | null;
  bir_ptu_issued_on?: string | null;
}

export interface InvoiceBuyer {
  name: string;
  address: string | null;
  tin: string | null;
}

export interface InvoiceDetails {
  registeredName: string | null;
  businessName: string | null;
  vatRegistered: boolean;
  tin: string | null;
  address: string | null;
  min: string | null;
  serialNumber: string | null;
  ptuNumber: string | null;
  ptuIssuedOn: string | null;
  supplier: InvoiceSupplier | null;
  buyer: InvoiceBuyer | null;
}

/** 123456789 and 00000 become 123-456-789-00000. */
export function formatTin(tin?: string | null, branchCode?: string | null): string | null {
  const digits = tin?.replace(/\D/g, '');
  if (!digits) return null;
  return [...(digits.match(/.{1,3}/g) ?? []), branchCode?.trim()].filter(Boolean).join('-');
}

/** What buildInvoiceDetails reads, from branches b, registers r and organization_settings os. */
export const INVOICE_SOURCE_COLUMNS = `os.business_name,
  os.invoice_registered_name as registered_name, os.invoice_tin as tin, os.vat_registered,
  b.tin_branch_code, b.address as branch_address, r.bir_min, r.bir_serial_number,
  r.bir_ptu_number, r.bir_ptu_issued_on::text as bir_ptu_issued_on`;

/** Only a register with a TIN, a machine number and a permit may issue invoices. */
export function issuesInvoices(details: InvoiceDetails): boolean {
  return Boolean(details.tin && details.min && details.ptuNumber);
}

const blank = (value?: string | null) => value?.trim() || null;

/** The details to store with a sale, so a later reprint shows what was true at the time. */
export function buildInvoiceDetails(
  source: InvoiceSource,
  buyer: InvoiceBuyer | null,
  supplier?: InvoiceSupplier,
): InvoiceDetails {
  return {
    registeredName: blank(source.registered_name) ?? blank(source.business_name),
    businessName: blank(source.business_name),
    vatRegistered: source.vat_registered !== false,
    tin: formatTin(source.tin, source.tin_branch_code),
    address: blank(source.branch_address),
    min: blank(source.bir_min),
    serialNumber: blank(source.bir_serial_number),
    ptuNumber: blank(source.bir_ptu_number),
    ptuIssuedOn: blank(source.bir_ptu_issued_on),
    supplier: supplier?.name && supplier.accreditationNumber ? supplier : null,
    buyer,
  };
}
