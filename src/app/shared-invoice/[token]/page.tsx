import { notFound } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { calculateInvoiceItems, calculateInvoiceTotals, numberToIndianWords } from "@/lib/invoice-calculations";
import type { Invoice } from "@/lib/invoice-types";
import { hashShareToken } from "@/lib/server-supabase";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shared invoice", robots: { index: false, follow: false } };

export default async function SharedInvoicePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) notFound();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) notFound();
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await supabase.rpc("get_aakar_shared_invoice", { p_token_hash: await hashShareToken(token) });
  if (error || !data || typeof data !== "object") notFound();
  const invoice = data as Invoice;
  const computed = calculateInvoiceItems(invoice.items ?? [], invoice.gstRate ?? 18);
  const totals = invoice.totals ?? calculateInvoiceTotals(computed, invoice.gstMode ?? "intra", invoice.roundOff ?? "yes");
  const accent = /^#[\da-f]{6}$/i.test(invoice.themeColor ?? "") ? invoice.themeColor! : "#16845b";

  return (
    <main className="mx-auto my-6 w-[min(960px,calc(100%-24px))] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm sm:my-10">
      <header className="flex flex-wrap items-start justify-between gap-5 border-b-4 p-5 sm:p-8" style={{ borderColor: accent }}>
        <div className="flex items-start gap-4">
          {invoice.logoDataUrl && <img src={invoice.logoDataUrl} alt="Business logo" className="max-h-20 max-w-32 object-contain" />}
          <div><h1 className="text-2xl font-semibold" style={{ color: accent }}>{invoice.documentTitle || "Invoice"}</h1><p className="mt-1 text-sm text-slate-600">{invoice.company?.name || ""}</p></div>
        </div>
        <div className="text-sm sm:text-right"><p className="font-semibold">{invoice.invoiceNumber}</p><p className="text-slate-600">Date: {invoice.invoiceDate}</p>{invoice.dueDate && <p className="text-slate-600">Due: {invoice.dueDate}</p>}</div>
      </header>
      <section className="grid gap-6 p-5 text-sm sm:grid-cols-2 sm:p-8">
        <div><h2 className="mb-2 font-semibold">From</h2><p className="font-medium">{invoice.company?.name}</p><p className="whitespace-pre-line text-slate-600">{invoice.company?.address}</p><p>GSTIN: {invoice.company?.gstin || "-"}</p><p>{invoice.company?.email} {invoice.company?.phone && `· ${invoice.company.phone}`}</p></div>
        <div><h2 className="mb-2 font-semibold">Bill To</h2><p className="font-medium">{invoice.client?.name}</p><p className="whitespace-pre-line text-slate-600">{invoice.client?.address}</p><p>GSTIN: {invoice.client?.gstin || "-"}</p><p>{invoice.client?.email} {invoice.client?.phone && `· ${invoice.client.phone}`}</p>{invoice.client?.shippingAddress && <p className="mt-1 whitespace-pre-line">Shipping: {invoice.client.shippingAddress}</p>}</div>
      </section>
      <div className="overflow-x-auto px-5 sm:px-8"><table className="w-full min-w-[640px] border-collapse text-left text-sm"><thead style={{ backgroundColor: accent, color: "#fff" }}><tr>{["Item / Description", "HSN/SAC", "Qty", "Rate", "Taxable", "GST", "Amount"].map((label) => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{computed.map((item) => <tr key={item.id} className="border-b border-slate-200"><td className="p-3">{item.service}{item.description && <p className="text-xs text-slate-500">{item.description}</p>}</td><td className="p-3">{item.hsn || "-"}</td><td className="p-3">{item.quantity} {item.unit}</td><td className="p-3">₹{item.rate.toFixed(2)}</td><td className="p-3">₹{item.taxable.toFixed(2)}</td><td className="p-3">{item.gstRate ?? invoice.gstRate}%</td><td className="p-3">₹{item.total.toFixed(2)}</td></tr>)}</tbody></table></div>
      <section className="grid gap-6 p-5 sm:grid-cols-[1fr_320px] sm:p-8">
        <div className="text-sm"><h2 className="font-semibold">Notes / Terms</h2><p className="mt-1 whitespace-pre-line text-slate-600">{invoice.notes || "-"}</p><h2 className="mt-5 font-semibold">Amount in Words</h2><p className="mt-1 text-slate-700">{numberToIndianWords(totals.grandTotal)}</p></div>
        <dl className="space-y-2 text-sm"><Total label="Subtotal" value={totals.subtotal} /><Total label="Discount" value={totals.discount} /><Total label="Taxable Value" value={totals.taxable} />{invoice.gstMode === "inter" ? <Total label="IGST" value={totals.igst} /> : <><Total label="CGST" value={totals.cgst} /><Total label="SGST" value={totals.sgst} /></>}<Total label="Round Off" value={totals.roundOffAmount} /><div className="flex justify-between rounded px-3 py-3 font-bold" style={{ backgroundColor: accent, color: "#fff" }}><dt>Grand Total</dt><dd>₹{totals.grandTotal.toFixed(2)}</dd></div></dl>
      </section>
      <p className="border-t border-slate-200 px-5 py-3 text-center text-xs text-slate-500 sm:px-8">Read-only invoice shared by its owner.</p>
    </main>
  );
}

function Total({ label, value }: { label: string; value: number }) {
  return <div className="flex justify-between border-b border-slate-100 pb-2"><dt>{label}</dt><dd className="font-medium">₹{Number(value || 0).toFixed(2)}</dd></div>;
}
