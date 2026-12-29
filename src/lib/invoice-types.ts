export type GstMode = "intra" | "inter";
export type RoundOff = "yes" | "no";

export interface Seller {
  name?: string;
  logoUrl?: string;
  address: string;
  state?: string;
  gstin: string;
  email: string;
  phone: string;
  bank: string;
}

export interface Customer {
  name: string;
  address: string;
  state?: string;
  gstin: string;
  email: string;
  phone?: string;
  shippingAddress?: string;
}

export interface InvoiceItem {
  id: string;
  service: string;
  description?: string;
  hsn: string;
  quantity: number;
  rate: number;
  discountPercent: number;
  unit?: string;
  gstRate?: number;
}

export interface GSTDetails {
  rate: number;
  mode: GstMode;
}

export interface InvoiceTotals {
  subtotal: number;
  discount: number;
  taxable: number;
  gstAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  roundOffAmount: number;
  grandTotal: number;
}

export interface InvoiceTemplatePreferences {
  documentTitle: string;
  themeColor: string;
  logoDataUrl: string | null;
}

// Retains the existing localStorage invoice field names for compatibility.
export interface Invoice {
  invoiceNumber: string;
  invoiceDate: string;
  dueDate?: string;
  company: Seller;
  client: Customer;
  gstRate: number;
  gstMode: GstMode;
  roundOff: RoundOff;
  notes: string;
  items: InvoiceItem[];
  documentTitle?: string;
  themeColor?: string;
  logoDataUrl?: string | null;
  totals?: InvoiceTotals;
}

export interface ComputedInvoiceItem extends InvoiceItem {
  number: number;
  gross: number;
  discount: number;
  taxable: number;
  gstAmount: number;
  total: number;
}
