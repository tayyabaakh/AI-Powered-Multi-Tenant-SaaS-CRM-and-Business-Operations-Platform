const formats = new Map<string, Intl.NumberFormat>();

/** Shows an exact amount such as `1250.50` in its currency, without cents if there are none. */
export function formatMoney(value: string, currency: string): string {
  let format = formats.get(currency);
  if (!format) {
    format = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      trailingZeroDisplay: 'stripIfInteger',
    } as Intl.NumberFormatOptions);
    formats.set(currency, format);
  }
  // Passed as text, which TypeScript does not know yet: large amounts are not rounded that way.
  return format.format(value as unknown as number);
}
