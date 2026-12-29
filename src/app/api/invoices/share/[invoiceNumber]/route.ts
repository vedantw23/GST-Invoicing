import { authenticateRequest } from "@/lib/server-supabase";

export async function DELETE(request: Request, { params }: { params: Promise<{ invoiceNumber: string }> }) {
  const auth = await authenticateRequest(request);
  if (auth instanceof Response) return auth;
  const { invoiceNumber } = await params;
  const { error } = await auth.client.from("aakar_invoice_share_links").update({ revoked_at: new Date().toISOString() }).eq("invoice_number", invoiceNumber).is("revoked_at", null);
  if (error) return Response.json({ error: "Could not revoke share link." }, { status: 503 });
  return Response.json({ ok: true });
}
