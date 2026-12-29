import { authenticateRequest } from "@/lib/server-supabase";

export const runtime = "nodejs";
const TABLE = "aakar_invoices";

export async function GET(request: Request) {
  const auth = await authenticateRequest(request);
  if (auth instanceof Response) return auth;
  const { data, error } = await auth.client.from(TABLE).select("invoice_number, invoice_data, updated_at").order("updated_at", { ascending: false });
  if (error) return Response.json({ error: "Cloud invoice sync is unavailable. Apply the provided Supabase migration." }, { status: 503 });
  return Response.json({ invoices: data.map((row) => row.invoice_data) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (auth instanceof Response) return auth;
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 1_500_000) return Response.json({ error: "Invoice payload is too large." }, { status: 413 });

  let invoice: Record<string, unknown>;
  try { invoice = await request.json(); } catch { return Response.json({ error: "Invalid JSON body." }, { status: 400 }); }
  if (!invoice || typeof invoice !== "object" || typeof invoice.invoiceNumber !== "string" || !invoice.invoiceNumber.trim() || !Array.isArray(invoice.items) || invoice.items.length > 500) {
    return Response.json({ error: "Invoice data is invalid." }, { status: 400 });
  }

  const { error } = await auth.client.from(TABLE).upsert({
    user_id: auth.user.id,
    invoice_number: invoice.invoiceNumber,
    invoice_data: invoice,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,invoice_number" });
  if (error) return Response.json({ error: "Could not save invoice to Supabase." }, { status: 503 });
  return Response.json({ ok: true });
}
