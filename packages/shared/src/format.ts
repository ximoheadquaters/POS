export function displayMoney(value: string | number | null | undefined, currency = 'PHP'): string {
  if (value == null || value === '') {
    return `${currency === 'PHP' ? '₱' : `${currency} `}0.00`;
  }
  const num = Number(value);
  if (isNaN(num)) return `${currency === 'PHP' ? '₱' : `${currency} `}0.00`;
  const isNegative = num < 0;
  const fixed = Math.abs(num).toFixed(2);
  const [whole, fraction] = fixed.split('.');
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const symbol = currency === 'PHP' ? '₱' : `${currency} `;
  return `${isNegative ? '-' : ''}${symbol}${grouped}.${fraction}`;
}

/** Uses the device's time zone unless one is given. The server must give the shop's. */
export function formatDate(isoString: string, timeZone?: string): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return isoString;
  return (
    date
      .toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        ...(timeZone ? { timeZone } : {}),
      })
      // Some systems put a special narrow space before AM and PM, which printers cannot print.
      .replace(/\u202f/g, ' ')
  );
}

export const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Cash',
  ewallet: 'GCash',
  card: 'Card',
};

export function paymentLabel(method: string): string {
  return PAYMENT_LABELS[method] ?? method;
}
