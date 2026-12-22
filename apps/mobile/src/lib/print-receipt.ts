import { Platform, Share } from 'react-native';
import { getHardwareDriver, HardwareUnavailableError } from '@/hardware/registry';
import {
  applyReceiptPrinterSettings,
  getReceiptPrinterSettings,
} from '@/hardware/receipt-printer-settings';
import { appAlert } from '@/providers/ios-alert';
import { recordActivity } from './activity';
import { invoiceText, stampReprint, type InvoiceContent } from './invoice';

type DocumentKind = 'sale' | 'return' | 'register_reading';

/** Documents already printed or sent since the app opened: the next copy is a reprint. */
const issued = new Set<string>();

function asCopy(input: { id: string; invoice: InvoiceContent; reprint?: boolean }) {
  const isReprint = Boolean(input.reprint) || issued.has(input.id);
  return { isReprint, invoice: isReprint ? stampReprint(input.invoice) : input.invoice };
}

export async function printInvoice(input: {
  id: string;
  kind: DocumentKind;
  /** True when the document was opened from a list, so it was issued before. */
  reprint?: boolean;
  invoice: InvoiceContent;
  total: string;
  change?: string;
  organizationId?: string;
  branchId?: string;
  printerEnabled: boolean;
}): Promise<void> {
  if (!input.printerEnabled) {
    throw new HardwareUnavailableError(
      'receipt_printer',
      'Enable the receipt-printer module in Hardware devices before printing.',
    );
  }
  const printer = getHardwareDriver('receipt_printer');
  const status = await printer.status();
  if (status.state !== 'ready') {
    throw new HardwareUnavailableError('receipt_printer', status.detail);
  }
  // Read device storage at print time so a cached query cannot use an old printer.
  const settings = await getReceiptPrinterSettings(input.organizationId, input.branchId);
  const { isReprint, invoice } = asCopy(input);
  await printer.print({
    saleId: input.id,
    receiptNumber: input.invoice.number,
    ...applyReceiptPrinterSettings(settings),
    invoice,
    businessName: input.invoice.businessName,
    total: input.total,
    changeDue: input.change ?? '0.00',
  });
  issued.add(input.id);
  if (isReprint) {
    recordActivity({
      branchId: input.branchId,
      action: 'document.reprinted',
      entity: input.kind,
      entityId: input.id,
      detail: input.invoice.number,
    });
  }
}

export async function shareInvoice(input: {
  id: string;
  kind: DocumentKind;
  invoice: InvoiceContent;
  reprint?: boolean;
  branchId?: string;
}): Promise<void> {
  const { invoice } = asCopy(input);
  const message = invoiceText(invoice);
  try {
    if (Platform.OS !== 'web') {
      await Share.share({ message });
    } else if (typeof navigator.share === 'function') {
      await navigator.share({ title: `${invoice.title} ${invoice.number}`, text: message });
    } else {
      await navigator.clipboard.writeText(message);
      appAlert('Receipt copied', 'Paste it into a text message, Messenger or email.');
    }
    issued.add(input.id);
    recordActivity({
      branchId: input.branchId,
      action: 'document.sent',
      entity: input.kind,
      entityId: input.id,
      detail: invoice.number,
    });
  } catch (error) {
    // Closing the share sheet also rejects; that is not a failure.
    if (error instanceof Error && error.name === 'AbortError') return;
    appAlert('Could not share the receipt', 'Try again, or print it instead.');
  }
}
