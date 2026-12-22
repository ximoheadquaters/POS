import { Platform, Text, View } from 'react-native';
import type { InvoiceContent } from '@/lib/invoice';

const mono = { fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) };

function Line({
  label,
  amount,
  strong = false,
}: {
  label: string;
  amount: string;
  strong?: boolean;
}) {
  const look = strong
    ? 'text-[13px] font-semibold text-slate-900'
    : 'text-xs leading-[18px] text-slate-700';
  return (
    <View className="flex-row justify-between gap-3">
      <Text style={mono} className={`shrink ${look}`}>
        {label}
      </Text>
      <Text
        style={mono}
        className={`text-right ${amount.length > 20 ? 'shrink' : 'shrink-0'} ${look}`}
      >
        {amount}
      </Text>
    </View>
  );
}

const Divider = () => <View className="my-2 border-t border-dashed border-[#C9D2C8]" />;

const Centered = ({ value }: { value: string }) => (
  <Text className="text-center text-xs leading-[18px] text-slate-700">{value}</Text>
);

/** On-screen copy of what the printer prints. */
export function InvoicePaper({ invoice }: { invoice: InvoiceContent }) {
  const rows = (lines: InvoiceContent['items']) =>
    lines.map((line, index) => <Line key={index} label={line.label} amount={line.amount} />);
  return (
    <View
      accessibilityLabel="Receipt preview"
      className="rounded-2xl border border-slate-200 bg-white px-[18px] py-4"
    >
      <Text className="text-center text-sm font-extrabold text-slate-900">
        {invoice.businessName}
      </Text>
      {invoice.heading.map((value, index) => (
        <Centered key={index} value={value} />
      ))}
      <Divider />
      <Text className="text-center text-[13px] font-bold text-slate-900">{invoice.title}</Text>
      <Line label={invoice.number} amount={invoice.date} />
      <Line label="Cashier" amount={invoice.cashier} />
      <Divider />
      {rows(invoice.items)}
      <Divider />
      {rows(invoice.totals)}
      <Line label={invoice.totalLabel} amount={invoice.total} strong />
      {rows(invoice.payments)}
      {invoice.vat.length ? <Divider /> : null}
      {rows(invoice.vat)}
      {invoice.people.length ? <Divider /> : null}
      {invoice.people.map((line, index) => (
        <Line key={index} label={line.label} amount={line.amount || '______________'} />
      ))}
      {invoice.footer.length ? <Divider /> : null}
      {invoice.footer.map((value, index) => (
        <Centered key={index} value={value} />
      ))}
    </View>
  );
}
