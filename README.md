# RAAD Cockpit

A private admin panel for RAAD Vans: every lead ever, a Pipeline board, won/lost with reasons, email from the panel,
price requests to partners, and PDF quotes. Plain HTML/JS front end plus two small serverless functions. No build step,
no npm packages.

## What it does

- **Leads** arrive from the website form (`/api/enquiry`) or are added by hand. Nothing is ever deleted.
- **New** leads are ones nobody has picked up. **Start working**, change stage, or send an email and they move into the **Pipeline**.
- **Pipeline** board: New, Enquiry, Sourcing, Quoted, Negotiating, Finance, Ordered, In transit, Handover.
- **Won / lost** with a reason (the lost reasons list is editable in Settings). The dashboard shows win rate and why you lose.
- **Email** from sales@raadvans.com through Resend, from templates with merge fields, logged on the lead's timeline.
- **Partner price requests**: pick a template and partners, each partner gets their own email (customer details are never
  included). Log their prices on the lead; the lowest is highlighted.
- **Quotes**: build lines, VAT and notes, a PDF is created, stored privately, and can be emailed as an attachment.

## First-run set-up (about 30 minutes)

### 1. Supabase (database and login)
1. Create a project at supabase.com. Choose an EU region.
2. SQL Editor > New query > paste `supabase/schema.sql` > Run.
3. Authentication > Users > Add user (your email and a strong password). Then Authentication > Sign In / Providers:
   switch **off** "Allow new users to sign up".
4. In the SQL Editor run: `insert into admins (email) values ('your-login-email');`
5. Project Settings > API: copy the **Project URL**, the **anon** key and the **service_role** key.
   The service_role key is a secret: it goes only into Vercel environment variables, never into a file or a chat.

### 2. Resend (email)
1. Create an account at resend.com and add the domain `raadvans.com`. Add the DNS records it shows (SPF, DKIM).
   Wait for it to say Verified, otherwise emails go to spam or are refused.
2. Create an API key.

### 3. Vercel
1. Put this folder in its own GitHub repo (private), for example `raad-admin`.
2. Vercel > Add New Project > import it. No framework, no build command. The `vercel.json` sets the output folder.
3. Settings > Environment Variables:

| Name | Value |
|---|---|
| `SUPABASE_URL` | Project URL |
| `SUPABASE_ANON_KEY` | anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key (secret) |
| `RESEND_API_KEY` | Resend key (secret) |
| `MAIL_FROM` | `RAAD Vans <sales@raadvans.com>` |
| `MAIL_REPLY_TO` | the inbox you read, so replies reach you |
| `NOTIFY_EMAIL` | where new-enquiry alerts go |
| `ADMIN_URL` | the panel's address, for the link in alerts |
| `ALLOWED_ORIGINS` | `https://www.raadvans.com,https://raadvans.com` |

4. Edit `public/config.js` and put the **Project URL** and **anon** key in it (these two are public by design). Commit and deploy.
5. Add a domain such as `admin.raadvans.com` to the project.

### 4. Connect the website form
`/api/enquiry` accepts the same fields the current form sends. When you are ready, change `FORM_URL` in the website's
`site.js` from the Formspree address to `https://admin.raadvans.com/api/enquiry`. Keep Formspree running until you have
sent a test enquiry through and seen it appear and the alert email arrive.

## Notes
- Replies to emails go to your normal inbox. They are not pulled back into the panel; add a note on the lead when it matters.
- Privacy: the panel stores customers' personal data in Supabase and sends email through Resend. Name both in the privacy policy.
- Everything runs on free tiers at low volume.
- Not built yet (next phases): orders and delivery tracking, finance referrals to the lender, invoices, supplier price history.

## Inbound email (replies appear on the lead)

1. Run `supabase/migration_inbound.sql` once in the Supabase SQL editor.
2. Resend: Domains > add `reply.raadvans.com`, enable **Receiving**, add the MX record it shows to GoDaddy (host `reply`). Do not touch the MX records on the root domain.
3. Resend: Webhooks > Add > URL `https://admin.raadvans.com/api/inbound`, event `email.received`. Copy the signing secret.
4. Vercel env vars: `REPLY_DOMAIN` = `reply.raadvans.com`, `RESEND_WEBHOOK_SECRET` = the signing secret (secret). Redeploy.

Every email sent from a lead then carries `lead-<id>@reply.raadvans.com` as its reply address. Replies are filed on that lead's timeline, flagged "reply", and a copy is forwarded to `MAIL_REPLY_TO`. Emails that match no lead go to **Unmatched**.

## Market prices (from the price watch)

The price watch (sax-creator/raad-pricewatch) sends a market snapshot to `/api/market` after each run. Cockpit shows it on every lead (**Market price** card, matched on the "vehicle interested in" text) and on the **Market** page.

1. Run `supabase/migration_market.sql` in the Supabase SQL editor.
2. In the Vercel project add `MARKET_TOKEN` (a long random string, mark as sensitive) and redeploy.
3. In the raad-pricewatch GitHub repo add Actions secrets `COCKPIT_MARKET_URL` = `https://admin.raadvans.com/api/market` and `COCKPIT_MARKET_TOKEN` = the same string.
4. Run the "Price watch" workflow once (task `scrape`) to send the first snapshot.
