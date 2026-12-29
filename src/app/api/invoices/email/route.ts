import { authenticateRequest } from "@/lib/server-supabase";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (auth instanceof Response) return auth;
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.INVOICE_FROM_EMAIL;
  if (!apiKey || !from) return Response.json({ error: "Email is not configured. Set RESEND_API_KEY and INVOICE_FROM_EMAIL in the server environment." }, { status: 503 });

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 3_800_000) return Response.json({ error: "Email attachment is too large for this deployment." }, { status: 413 });
  let body: { invoiceNumber?: unknown; to?: unknown; subject?: unknown; message?: unknown; pdfBase64?: unknown };
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON body." }, { status: 400 }); }
  if (typeof body.invoiceNumber !== "string" || typeof body.to !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.to) || typeof body.subject !== "string" || !body.subject.trim() || body.subject.length > 180 || typeof body.message !== "string" || body.message.length > 10_000 || typeof body.pdfBase64 !== "string" || body.pdfBase64.length > 3_400_000) {
    return Response.json({ error: "Recipient, subject, message or PDF is invalid." }, { status: 400 });
  }
  const { data: invoice, error: invoiceError } = await auth.client.from("aakar_invoices").select("invoice_number").eq("invoice_number", body.invoiceNumber).maybeSingle();
  if (invoiceError || !invoice) return Response.json({ error: "Save this invoice to the cloud before emailing it." }, { status: 409 });
  const pdf = Buffer.from(body.pdfBase64, "base64");
  if (pdf.length < 5 || pdf.subarray(0, 5).toString() !== "%PDF-") return Response.json({ error: "The attachment is not a valid PDF." }, { status: 400 });
  const { data: slot, error: limitError } = await auth.client.rpc("claim_aakar_invoice_email_slot");
  if (limitError) return Response.json({ error: "Email rate limiting is not configured yet. Apply the Supabase migration." }, { status: 503 });
  if (!slot) return Response.json({ error: "Please wait one minute before sending another invoice email." }, { status: 429 });

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [body.to],
      subject: body.subject.trim(),
      text: body.message,
      attachments: [{ filename: `${body.invoiceNumber}.pdf`, content: body.pdfBase64 }],
    }),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({})) as { message?: string };
    return Response.json({ error: detail.message || "Resend rejected the email. Check the verified sender and provider limits." }, { status: 502 });
  }
  const result = await response.json() as { id?: string };
  return Response.json({ accepted: true, id: result.id }, { status: 202 });
}
