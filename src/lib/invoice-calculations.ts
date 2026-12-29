import type { ComputedInvoiceItem, GstMode, InvoiceItem, InvoiceTotals, RoundOff } from "@/lib/invoice-types";

export function calculateInvoiceItems(items: InvoiceItem[], gstRate: number): ComputedInvoiceItem[] {
  return items.map((item, index) => {
    const gross = item.quantity * item.rate;
    const discount = gross * (item.discountPercent / 100);
    const taxable = Math.max(gross - discount, 0);
    const effectiveGstRate = item.gstRate ?? gstRate;
    const gstAmount = taxable * (effectiveGstRate / 100);

    return {
      ...item,
      number: index + 1,
      gross,
      discount,
      taxable,
      gstAmount,
      gstRate: effectiveGstRate,
      total: taxable + gstAmount,
    };
  });
}

export function calculateInvoiceTotals(
  items: ComputedInvoiceItem[],
  gstMode: GstMode,
  roundOff: RoundOff,
): InvoiceTotals {
  const subtotal = items.reduce((sum, item) => sum + item.gross, 0);
  const discount = items.reduce((sum, item) => sum + item.discount, 0);
  const taxable = items.reduce((sum, item) => sum + item.taxable, 0);
  const gstAmount = items.reduce((sum, item) => sum + item.gstAmount, 0);
  const cgst = gstMode === "intra" ? gstAmount / 2 : 0;
  const sgst = gstMode === "intra" ? gstAmount / 2 : 0;
  const igst = gstMode === "inter" ? gstAmount : 0;
  const beforeRoundOff = taxable + gstAmount;
  const grandTotal = roundOff === "yes" ? Math.round(beforeRoundOff) : beforeRoundOff;

  return {
    subtotal,
    discount,
    taxable,
    gstAmount,
    cgst,
    sgst,
    igst,
    roundOffAmount: grandTotal - beforeRoundOff,
    grandTotal,
  };
}

export function numberToIndianWords(value: number): string {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

  function belowHundred(number: number) {
    if (number < 20) return ones[number];
    return `${tens[Math.floor(number / 10)]} ${ones[number % 10]}`.trim();
  }

  function belowThousand(number: number) {
    const hundred = Math.floor(number / 100);
    const rest = number % 100;
    return `${hundred ? `${ones[hundred]} Hundred` : ""} ${rest ? belowHundred(rest) : ""}`.trim();
  }

  let amount = Math.round(value);
  if (!amount) return "Rupees Zero Only";

  const crore = Math.floor(amount / 10000000);
  amount %= 10000000;
  const lakh = Math.floor(amount / 100000);
  amount %= 100000;
  const thousand = Math.floor(amount / 1000);
  amount %= 1000;
  const parts: string[] = [];
  if (crore) parts.push(`${belowThousand(crore)} Crore`);
  if (lakh) parts.push(`${belowThousand(lakh)} Lakh`);
  if (thousand) parts.push(`${belowThousand(thousand)} Thousand`);
  if (amount) parts.push(belowThousand(amount));

  return `Rupees ${parts.join(" ")} Only`;
}
