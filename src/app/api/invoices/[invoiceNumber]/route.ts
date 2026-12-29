import { authenticateRequest } from "@/lib/server-supabase";

export async function DELETE(request: Request, { params }: { params: Promise<{ invoiceNumber: string }> }) {
  const auth = await authenticateRequest(request);
  if (auth instanceof Response) return auth;
  const { invoiceNumber } = await params;
  const { error } = await auth.client.from("aakar_invoices").delete().eq("invoice_number", invoiceNumber);
  if (error) return Response.json({ error: "Could not delete cloud invoice." }, { status: 503 });
  return Response.json({ ok: true });
}
