import { randomBytes } from "node:crypto";
import { authenticateRequest, hashShareToken } from "@/lib/server-supabase";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (auth instanceof Response) return auth;
  let body: { invoiceNumber?: unknown; expiresInDays?: unknown };
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON body." }, { status: 400 }); }
  if (typeof body.invoiceNumber !== "string" || !body.invoiceNumber.trim()) return Response.json({ error: "Invoice number is required." }, { status: 400 });
  const days = body.expiresInDays === "never" ? null : Number(body.expiresInDays ?? 30);
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) return Response.json({ error: "Expiration must be between 1 and 365 days, or never." }, { status: 400 });

  const { data: invoice, error: invoiceError } = await auth.client.from("aakar_invoices").select("invoice_number").eq("invoice_number", body.invoiceNumber).maybeSingle();
  if (invoiceError || !invoice) return Response.json({ error: "Save this invoice to the cloud before creating a share link." }, { status: 409 });

  const token = randomBytes(32).toString("base64url");
  const tokenHash = await hashShareToken(token);
  const { error: revokeError } = await auth.client.from("aakar_invoice_share_links").update({ revoked_at: new Date().toISOString() }).eq("invoice_number", body.invoiceNumber).is("revoked_at", null);
  if (revokeError) return Response.json({ error: "Could not replace the current share link." }, { status: 503 });
  const expiresAt = days === null ? null : new Date(Date.now() + days * 86_400_000).toISOString();
  const { error } = await auth.client.from("aakar_invoice_share_links").insert({ user_id: auth.user.id, invoice_number: body.invoiceNumber, token_hash: tokenHash, expires_at: expiresAt });
  if (error) return Response.json({ error: "Could not create share link." }, { status: 503 });
  return Response.json({ url: new URL(`/shared-invoice/${token}`, request.url).toString(), expiresAt });
}
