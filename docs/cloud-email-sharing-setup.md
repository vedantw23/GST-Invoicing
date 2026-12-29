# Cloud invoices, email, and secure sharing

## What this adds

- Invoices continue to save immediately in the existing per-user browser storage. When a signed-in user opens the app, their cloud invoices are merged with local invoices; locally stored copies take precedence for matching invoice numbers, and local invoices are then upserted to the cloud.
- Cloud invoice and share-link rows are protected by Supabase RLS. API routes use the signed-in user's access token with the public/anon key; there is no service-role key in the browser or this application.
- Email uses the actual generated PDF and Resend. The API route requires an owned cloud invoice, verifies a PDF signature, and applies one-send-per-minute-per-account rate limiting through the SQL function.
- WhatsApp uses native file sharing when the browser supports it. Otherwise the PDF is downloaded and WhatsApp opens with message text; the user must attach the downloaded PDF manually.
- Share links contain a random 256-bit token. Only its SHA-256 hash is stored. A public, read-only page can resolve an active link through a narrowly scoped Supabase RPC. Owners can revoke the active link; expiry is optional.

## Supabase migration

Apply [`supabase/migrations/202606250001_aakar_invoice_cloud_and_shares.sql`](../supabase/migrations/202606250001_aakar_invoice_cloud_and_shares.sql) once in the SQL Editor for the correct Supabase project. It only creates new tables, policies, indexes, and functions; it does not update or delete existing tables or browser data.

After applying it, verify that the two invoice tables have RLS enabled. Do not add a service-role key to Vercel or the client. Existing invoices are migrated on the next signed-in app load; localStorage remains intact even if migration or network access fails.

## Environment variables

Keep these existing client variables in `.env.local` and set them in Vercel for the environments you deploy:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_OR_PUBLISHABLE_KEY
```

Add these **server-only** variables locally and in Vercel Project Settings → Environment Variables. Never prefix the Resend key with `NEXT_PUBLIC_` and never commit it:

```dotenv
RESEND_API_KEY=re_...
INVOICE_FROM_EMAIL=Aakar Invoices <invoices@your-verified-domain.example>
```

The sender must be verified in Resend. Add the DNS records Resend requests (typically SPF and DKIM; follow the current Resend dashboard instructions). For local development, restart `npm run dev` after changing `.env.local`. In Vercel, apply the variables to Production and Preview as desired, then redeploy.

## Deploy

1. Apply the SQL migration in the intended Supabase project.
2. Add/check the two existing Supabase public variables in Vercel.
3. Verify a sender domain in Resend; add `RESEND_API_KEY` and `INVOICE_FROM_EMAIL` to Vercel.
4. Deploy the current Git commit to Vercel.
5. Sign in, save an invoice, refresh, and confirm cloud sync status. Test one email to an address you control, create a share link, open it in a private browser window, and revoke it.
6. Confirm that signing into a second account does not expose the first account's rows.

## Operational notes

- Resend's `202` acceptance means the provider accepted the request, not that the recipient's mailbox delivered it. Check Resend delivery events/logs for final status.
- The email sender can be configured to a verified business sender. Do not use an unverified arbitrary From address.
- Share URLs grant read access to invoice details to anyone who has the URL. Treat them like bearer credentials. Revocation/expiry makes the SQL RPC return no invoice.
- This project uses client-side localStorage for company profile, catalogue, and draft data. This change syncs saved invoices, not the catalogue, draft, or profile.
- The migration and live provider flows require configuration in the user's Supabase/Resend/Vercel accounts and were not applied or exercised from this workspace.
