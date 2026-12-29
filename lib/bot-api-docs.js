// Prompt 146a: the Bot API docs, served at GET /api/bot/v1/docs and shown on /bot-access.
// Must stay identical to docs/bot-api.md (tests/prompt146a-bot-bridge.test.js checks).

export const BOT_API_DOCS_MD = `# Bot API

A small, scoped server API for the portal bots ("Portal Bot (Peyton)", "(Nishil)", "(Vivek)"). Each bot has its own key. Every change is recorded in history under the bot's name with the note "via Bot API".

- **Base URL:** \`https://portal.nv.construction/api/bot/v1\`
- **Auth:** \`Authorization: Bearer nvb_<key>\`. Partners generate, rotate, turn off and revoke keys on the hidden page **/bot-access** (partners only). A key is shown once, when it's created.
- **Format:** JSON in, JSON out. Errors are \`{ "error": "..." }\` with a 4xx/5xx status.
- **Permissions:** on the portal routes (\`/api/*\`, see [Portal routes](#portal-routes-api)), a partner's bot acts as an **Owner** (\`principal\`) and every write is logged under the bot's name. The \`/api/bot/v1\` routes below still run as an office user (role \`pm\`), with database row-level security on every read and write, except [tables](#direct-table-access-apibotv1tables) and [files](#files-apibotv1files), which are for partner bots only.
- **Live docs:** \`GET https://portal.nv.construction/api/bot/v1/docs\` with the same key returns this page as Markdown.
- **Rate limit:** 120 requests per minute per key. Over the limit you get \`429\` with a \`Retry-After\` header.
- **Pagination:** list endpoints take \`limit\` (default 50, max 200) and \`offset\`, and return \`next_offset\` (\`null\` on the last page).

| Status | Meaning |
|---|---|
| 400 | Invalid input, or a field that isn't allowed |
| 401 | Missing, wrong, disabled or revoked key |
| 403 | Action not available through the Bot API |
| 404 | Unknown endpoint or record |
| 413 | Attachment too large |
| 429 | Rate limited |
| 503 | Server not configured (\`SUPABASE_JWT_SECRET\`) |

## Refused

These are not built. Any of them returns \`403\`:

- Any \`DELETE\` except \`DELETE /bid-scope-items/{id}\` (and \`PUT\` everywhere; \`PATCH\` except on the endpoints listed below)
- Approvals, and status changes to approved / executed / awarded / won
- Adding billings to draws
- Anything that sends email, notifications or e-signature requests, including notify-sub and Send to subs (except \`POST /bid-invitations\` with \`"send_email": true\`)

These refusals apply to the \`/api/bot/v1\` endpoints listed below only. A partner's bot can do these through the matching portal routes (\`/api/*\`) with the same key: see [Portal routes](#portal-routes-api). A partner's bot can also read and write most tables directly: see [Direct table access](#direct-table-access-apibotv1tables).

---

## GET /

Lists the endpoints this bot can call.

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" https://portal.nv.construction/api/bot/v1
\`\`\`
\`\`\`json
{
  "bot": { "id": "5b1e…", "name": "Portal Bot (Peyton)" },
  "base_url": "/api/bot/v1",
  "endpoints": [{ "method": "GET", "path": "/api/bot/v1/jobs", "description": "Jobs. ?q=search &limit= &offset=" }],
  "refused": ["Any DELETE", "…"]
}
\`\`\`

## GET /jobs

Optional \`q\` searches the job number and project name. Newest jobs first.

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" "https://portal.nv.construction/api/bot/v1/jobs?q=7545&limit=20"
\`\`\`
\`\`\`json
{ "data": [{ "id": "8c2f…", "job_number": "7545", "project_name": "Harbor Retail", "status": "active" }], "next_offset": null }
\`\`\`

## GET /jobs/{id}

One job, with its budget lines.

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" https://portal.nv.construction/api/bot/v1/jobs/8c2f…
\`\`\`
\`\`\`json
{ "data": { "id": "8c2f…", "job_number": "7545", "project_name": "Harbor Retail",
  "budget_lines": [{ "id": "b1…", "cost_code": "04-200", "description": "Masonry", "budget_amount": 30000, "owner_amount": 33000 }] } }
\`\`\`

## GET /budgets?job_id=

Budget lines for a job, with totals.

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" "https://portal.nv.construction/api/bot/v1/budgets?job_id=8c2f…"
\`\`\`
\`\`\`json
{ "data": [{ "id": "b1…", "cost_code": "04-200", "description": "Masonry", "budget_amount": 30000 }],
  "totals": { "budget_amount": 30000, "owner_amount": 33000 } }
\`\`\`

## GET /contracts?job_id=

Subcontracts on the job, each with its schedule of values (\`sov_lines\`).

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" "https://portal.nv.construction/api/bot/v1/contracts?job_id=8c2f…"
\`\`\`
\`\`\`json
{ "data": [{ "id": "c1…", "vendor_name": "J&J Masonry", "contract_value": 25350, "status": "active", "retainage_pct": 10,
  "sov_lines": [{ "id": "l1…", "description": "Block walls", "amount": 25350, "budget_item_id": "b1…" }] }] }
\`\`\`

## GET /change-orders?job_id=

Sub change orders (\`sub_change_orders\`, each with its subcontract) and prime (owner) change orders (\`prime_change_orders\`).

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" "https://portal.nv.construction/api/bot/v1/change-orders?job_id=8c2f…"
\`\`\`
\`\`\`json
{ "sub_change_orders": [{ "id": "co1…", "description": "Extra lintel", "amount": 1200, "status": "pending",
    "subcontracts": { "id": "c1…", "job_id": "8c2f…", "vendor_name": "J&J Masonry" } }],
  "prime_change_orders": [] }
\`\`\`

## GET /billings?job_id=

Billings on a job, newest first. Takes \`limit\` and \`offset\`.

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" "https://portal.nv.construction/api/bot/v1/billings?job_id=8c2f…&limit=50"
\`\`\`
\`\`\`json
{ "data": [{ "id": "bs1…", "company_name": "J&J Masonry", "amount_billed": 12000, "status": "pending", "draw_request_id": null }],
  "next_offset": null }
\`\`\`

## POST /subcontracts

Creates a subcontract. \`status\` is \`draft\` (the default, hidden from the sub) or \`active\`. Nothing is emailed or sent for signature.

| Field | Required | Notes |
|---|---|---|
| \`job_id\` | yes | |
| \`company_id\` or \`vendor_name\` | one of them | \`vendor_name\` defaults to the company's name |
| \`contract_value\` | yes | number ≥ 0 |
| \`status\` | | \`draft\` or \`active\` only |
| \`retainage_pct\` | | 0–100, default 10 |
| \`budget_item_id\` | | one budget line on this job |
| \`budget_allocations\` | | \`[{ "budget_item_id", "amount" }]\` to split across budget lines on this job |
| \`sub_id\`, \`description\`, \`onedrive_url\`, \`start_date\`, \`special_terms\` | | |

Any other field returns \`400\`.

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/subcontracts \\
  -d '{"job_id":"8c2f…","company_id":"co9…","contract_value":25350,"status":"draft",
       "budget_allocations":[{"budget_item_id":"b1…","amount":25350}]}'
\`\`\`
\`\`\`json
{ "ok": true, "id": "c1…", "status": "draft" }
\`\`\`

## POST /job-companies

Puts a company on a job. This does the same as the Companies tab's "add company": billing stays off unless the company already has billing on for this job, and no email is sent. Calling it again is safe.

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/job-companies -d '{"job_id":"8c2f…","company_id":"co9…"}'
\`\`\`
\`\`\`json
{ "ok": true, "id": "ja1…", "billing_enabled": false }
\`\`\`
If the company is already on the job: \`{ "ok": true, "already_assigned": true }\`.

## POST /billings

Creates a billing with status \`pending\`. It can't be put on a draw: any field with "draw" in its name (\`draw_request_id\`, …) returns \`400\`. \`status\` other than \`pending\` also returns \`400\`.

Allowed fields: \`job_id\` (required), \`amount_billed\` (required), \`sub_id\`, \`company_name\`, \`contact_name\`, \`contact_info\`, \`retainage_pct\`, \`retainage_held\`, \`pct_complete\`, \`work_description\`, \`invoice_number\`, \`invoice_date\`, \`notes\`, \`billing_period\`.

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/billings \\
  -d '{"job_id":"8c2f…","company_name":"J&J Masonry","amount_billed":12000,"retainage_held":1200,
       "invoice_number":"INV-1042","invoice_date":"2026-10-20","billing_period":"2026-10-01"}'
\`\`\`
\`\`\`json
{ "ok": true, "id": "bs1…" }
\`\`\`

## POST /attachments

Uploads a job document. It is stored in the same place as the job page's Documents section (\`job-documents\` bucket, \`job_documents\` table). \`category\` is one of \`plans\`, \`geotech\`, \`permits\`, \`specs\` or \`other\` (the default).

There are two ways to upload.

### Signed upload (recommended, any size)

The file bytes go **straight to Supabase Storage**, not through the portal. There is no portal size cap. The Storage project's own limits still apply, and so do your network and client memory. The upload is a single PUT and is not resumable.

**Step 1.** Ask for an upload URL. Send JSON with the file's name, MIME type and exact size in bytes:

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/attachments \\
  -d '{"action":"upload-url","job_id":"8c2f…","category":"plans","file_name":"Plans Rev 3.pdf","content_type":"application/pdf","size":48213377}'
\`\`\`
\`\`\`json
{ "bucket": "job-documents", "path": "8c2f…/plans/1761840000000-<uuid>-Plans_Rev_3.pdf",
  "signedUrl": "https://…/storage/v1/object/upload/sign/job-documents/…?token=…",
  "uploadReceipt": "v1.…", "expires_at": 1761847200000 }
\`\`\`

The server builds the path. You can't choose the path or the bucket. The signed URL is created with the bot's own access (row-level security applies). The URL and the receipt are valid for 2 hours and work only for this bot key, job, category and path. Treat both as secrets and don't log them.

**Step 2.** PUT the raw file bytes to \`signedUrl\`, with the same \`Content-Type\` you declared. Do **not** send the bot key on this request.

\`\`\`bash
curl -X PUT -H "Content-Type: application/pdf" --data-binary @"Plans Rev 3.pdf" "$SIGNED_URL"
\`\`\`

**Step 3.** Record the document. Send the path and receipt from step 1:

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/attachments \\
  -d '{"action":"record-upload","job_id":"8c2f…","category":"plans","attachment":{"path":"8c2f…/plans/…","uploadReceipt":"v1.…"}}'
\`\`\`
\`\`\`json
{ "ok": true, "id": "d1…", "storage_path": "8c2f…/plans/1761840000000-<uuid>-Plans_Rev_3.pdf" }
\`\`\`

The server checks the receipt (bot, key, job, category, exact path and expiry), checks that you can still see the job, and confirms that the object exists in Storage with the declared size. It then inserts the row and writes one audit entry. If the receipt has expired or the object is missing, you get a JSON error with a \`code\` (\`upload_expired\`, \`upload_missing\`, \`upload_mismatch\`, \`upload_invalid\`). Start again from step 1.

Base64 file content and file URLs are not accepted anywhere.

### Legacy inline upload (small files only)

Send \`multipart/form-data\` with the fields \`file\`, \`job_id\` and \`category\`. The bytes pass through the portal, so this path is limited to **4 MB** (\`LEGACY_INLINE_ATTACHMENT_BYTES\`). A larger file gets \`413\` with a JSON error that points to the signed upload. A request larger than the hosting platform's 4.5 MB request limit is rejected **before** it reaches the portal. That rejection may not be JSON, and the portal can't change it. Use the signed upload for anything that might be large.

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" \\
  -F job_id=8c2f… -F category=plans -F file=@"Plans Rev 3.pdf" \\
  https://portal.nv.construction/api/bot/v1/attachments
\`\`\`
\`\`\`json
{ "ok": true, "id": "d1…", "storage_path": "8c2f…/plans/1761840000000-Plans Rev 3.pdf" }
\`\`\`

## GET /attachments (download a file)

Downloads a stored invoice, receipt or purchase order file. Any bot key with an office role (\`pm\`, \`principal\` or \`apm\`) can use it; it is not limited to partner bots. The response is JSON with a short-lived signed URL, not the file bytes, so large PDFs are fetched straight from Storage.

- **Request:** \`GET /attachments?bucket=&path=\`
- **Buckets:** \`purchase-order-docs\` or \`receipts\` only. Any other bucket returns \`400\`.
- **Paths** look like \`<job id>/<uuid>_<file name>\` (\`receipts\` and \`purchase-order-docs\`) or \`co-attachments/<job id>_<time>_<name>\` (\`receipts\`).
- **Access** is limited to files on jobs the bot can see. A file on a job the bot can't see gets the same \`404\` as a missing file.
- **History:** every download is logged in history under the bot's name before the URL is created.

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" \\
  "https://portal.nv.construction/api/bot/v1/attachments?bucket=purchase-order-docs&path=8c2f…/3f9a…_Invoice_1042.pdf"
\`\`\`
\`\`\`json
{ "bucket": "purchase-order-docs", "path": "8c2f…/3f9a…_Invoice_1042.pdf",
  "signed_url": "https://…/storage/v1/object/sign/purchase-order-docs/…?token=…",
  "expires_in": 300, "expires_at": "2026-12-14T18:05:00.000Z" }
\`\`\`

The URL works for **300 seconds** without the bot key. Treat it as a secret and don't log it. Ask again for a fresh URL after it expires.

**Where to get the path:** partner bots read it from \`GET /tables/po_invoices\` (\`file_url\`), \`/tables/direct_costs\` (\`receipt_url\`), \`/tables/general_conditions\` (\`doc_url\`) or \`/tables/purchase_orders\` (\`attachment_url\`). Other bots have no Bot API read that returns a path, so they must be given the path.

**Errors:**

- \`400\`: bad \`bucket\`, or a bad \`path\` (empty, too long, starting with \`/\`, containing \`..\`, \`.\`, an empty segment, a backslash, a control character, or an encoded \`.\`, \`/\`, \`\\\` or null byte)
- \`401\`: missing, wrong, disabled or revoked key
- \`403\`: the bot's role can't use this endpoint (\`role_denied\`)
- \`404\`: \`{ "error": "File not found" }\`: no such file, or the job isn't visible to the bot
- \`429\`: rate limited
- \`503\`: the audit log could not be written; no URL was created

## Estimator and bids

Estimates (with their line items) and bid packages (with their scope items, invitations and quotes). Every read and write goes through the bot's own access, so row-level security applies. Each create, changed field and delete is written to history under the bot's name with "via Bot API".

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | \`/estimates?q=&status=&limit=&offset=\` | pm, principal, apm bots | \`q\` searches project name and estimate number |
| POST | \`/estimates\` | partner bots only | no line items here |
| GET | \`/estimates/{id}\` | pm, principal, apm bots | with \`line_items\` and \`totals\` |
| PATCH | \`/estimates/{id}\` | partner bots only | \`expected_updated_at\` required |
| GET | \`/estimates/{id}/line-items?limit=&offset=\` | pm, principal, apm bots | |
| POST | \`/estimates/{id}/line-items\` | partner bots only | \`{ expected_updated_at, items: [1–200] }\` |
| PATCH | \`/estimates/{id}/line-items/{lineId}\` | partner bots only | the estimate's \`expected_updated_at\` required |
| GET | \`/bid-packages?job_id=&status=&limit=&offset=\` | bid readers | newest first |
| POST | \`/bid-packages\` | bid writers | status is always \`open\` |
| GET | \`/bid-packages/{id}\` | bid readers | with \`counts\` of scope items, invitations, quotes |
| PATCH | \`/bid-packages/{id}\` | bid writers | \`status\` \`open\` or \`closed\` only |
| GET | \`/bid-scope-items?bid_package_id=&limit=&offset=\` | bid readers | |
| POST | \`/bid-scope-items\` | bid writers | one item, or \`items: [1–200]\` |
| PATCH | \`/bid-scope-items/{id}\` | bid writers | |
| DELETE | \`/bid-scope-items/{id}\` | bid writers | the only DELETE in the Bot API |
| GET | \`/bid-invitations?bid_package_id=&limit=&offset=\` | bid readers | |
| POST | \`/bid-invitations\` | bid writers | emails **only** with \`"send_email": true\` |
| PATCH | \`/bid-invitations/{id}\` | bid writers | never emails |
| GET | \`/bid-submissions?bid_package_id=&limit=&offset=\` | bid readers | quotes |
| POST | \`/bid-submissions\` | bid writers | \`amount\`, or \`subtotal\` + \`tax\` |
| PATCH | \`/bid-submissions/{id}\` | bid writers | \`status\` \`pending\` or \`rejected\` only |

### Estimates: partner bots only

- **Who can write.** Only the partners' own bots, Portal Bot (Peyton), (Nishil) and (Vivek), may create or change estimates and line items. Any other bot gets \`403\` with \`"code": "owner_only"\`. Reads work for every bot with role pm, principal or apm. If the server can't confirm which partner a bot belongs to, it returns \`503\` \`owner_lookup_failed\`; try again later.
- **Stale writes.** Every estimate or line-item change must send the estimate's \`updated_at\` as \`expected_updated_at\`. Read it from \`GET /estimates/{id}\` or from the last write's response. If someone changed the estimate since, you get \`409 { "error": "stale", "current_updated_at": "…" }\`: re-read and try again.
- **Locked estimates.** An estimate that is \`won\` or \`accepted\`, or has been converted to a job, is read-only: \`409\` \`estimate_locked\`. \`status\` can only be set to \`lead\`, \`estimating\`, \`bid_out\` or \`negotiating\`. Won, accepted, lost and declined are set in the portal.

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/estimates \\
  -d '{"project_name":"Elm St TI","owner_name":"Pat Lee","taxable":true,"tax_rate":8.25,"status":"estimating"}'
\`\`\`
\`\`\`json
{ "ok": true, "id": "e1…", "estimate_number": "EST-2026-042", "updated_at": "2026-12-11T15:00:00.000Z" }
\`\`\`

\`\`\`bash
curl -X PATCH -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/estimates/e1… \\
  -d '{"expected_updated_at":"2026-12-11T15:00:00.000Z","markup_pct":12,"status":"bid_out"}'
\`\`\`
\`\`\`json
{ "ok": true, "updated_at": "2026-12-11T15:05:00.000Z" }
\`\`\`

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/estimates/e1…/line-items \\
  -d '{"expected_updated_at":"2026-12-11T15:05:00.000Z","items":[{"description":"Framing","amount":12000},{"description":"Electrical","amount":8500,"scope":"Div 26"}]}'
\`\`\`
\`\`\`json
{ "ok": true, "ids": ["l1…", "l2…"], "updated_at": "2026-12-11T15:06:00.000Z" }
\`\`\`

### Bids: rules

- **Who can use bids.** These are the same rules as the portal. Bots with role pm, principal or admin can read and change every bid package. An apm bot can read and change only the packages whose APM Access lists it; a package it creates puts it on that list. A super bot can read but not change anything. Any other role gets \`403\`. There is no partner-only rule for bids.
- **Not found vs no access.** A package you ask for by id that you can't read returns \`403\`. A scope item, invitation or quote whose package you can't read returns \`404\`, the same as a missing record.
- **Parents can't change.** \`job_id\`, \`bid_package_id\`, \`allowed_users\` and \`created_by\` can't be changed with PATCH. Sending any of them returns \`400\` "Fields not allowed: …". The same happens for any other field that isn't listed, including \`scope_review\` on scope items. A new package's \`job_id\` must be a job this bot can see, or you get \`404\` "Job not found".
- **Locked packages.** When a package is \`awarded\`, \`won\` or \`lost\`, every change to it, its scope items, invitations and quotes returns \`409\` \`package_locked\`. A package's \`status\` can only be set to \`open\` or \`closed\`.
- **Quotes: amount vs subtotal + tax.** Send the quote amount in exactly one of two forms:
  - \`amount\`: the total, tax included; or
  - \`subtotal\` and optionally \`tax\` (default 0). The stored amount is subtotal + tax, and the notes get a first line like \`Subtotal $10,000.00 + tax $825.00 = $10,825.00\`. A later PATCH with subtotal/tax replaces that line rather than adding a second one.

  Sending \`amount\` together with \`subtotal\` or \`tax\` returns \`400\`, and so does a negative or non-numeric value. Bid Leveling's "vs bid" compares against the stored amount, which includes tax.
- **Duplicate quotes.** If the package already has a quote that isn't rejected from the same \`sub_email\` or \`company_name\` (ignoring case and spaces), you get \`409\` with \`needs_confirm: true\` and \`duplicate\`. Send \`"confirm_duplicate": true\` only if it really is a separate quote.
- **Quote status.** A quote can only be set to \`pending\` or \`rejected\`. Awarding returns \`403\`; award in the portal.
- **Email.** \`send_email\` is off by default. Only \`POST /bid-invitations\` with \`"send_email": true\` sends anything: one "Invitation to Bid" email to that invitation's address, after the invitation is saved. If the invitation already exists you get \`409\` and no email is sent. If the email fails, the invitation is kept and the response says \`"email_sent": false\` with \`email_error\`. \`send_email\` must be JSON \`true\` or \`false\`; \`"true"\` or \`1\` returns \`400\`. No other bid endpoint sends email.
- **Deleting scope items.** \`DELETE /bid-scope-items/{id}\` returns \`409\` \`has_leveling\` if the item has Bid Leveling entries. Remove those items in the portal.

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/bid-packages \\
  -d '{"title":"Roofing","job_id":"8c2f…","due_date":"2027-01-15","scope_of_work":"Tear off and re-roof building A"}'
\`\`\`
\`\`\`json
{ "ok": true, "id": "bp1…" }
\`\`\`

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/bid-scope-items \\
  -d '{"bid_package_id":"bp1…","items":[{"description":"Tear off","trade":"Roofing","budget_amount":12000},{"description":"Flashing"}]}'
\`\`\`
\`\`\`json
{ "ok": true, "ids": ["s1…", "s2…"] }
\`\`\`

Record an invitation (no email):

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/bid-invitations \\
  -d '{"bid_package_id":"bp1…","sub_email":"estimating@acmeroofing.com"}'
\`\`\`
\`\`\`json
{ "ok": true, "id": "i1…", "email_sent": false }
\`\`\`

**SENDS A REAL EMAIL** to the sub:

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/bid-invitations \\
  -d '{"bid_package_id":"bp1…","sub_email":"estimating@acmeroofing.com","send_email":true}'
\`\`\`
\`\`\`json
{ "ok": true, "id": "i1…", "email_sent": true }
\`\`\`

Record a quote from subtotal + tax:

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/bid-submissions \\
  -d '{"bid_package_id":"bp1…","company_name":"Acme Roofing","sub_email":"estimating@acmeroofing.com","subtotal":10000,"tax":825,"notes":"Excludes permits"}'
\`\`\`
\`\`\`json
{ "ok": true, "id": "q1…", "amount": 10825, "subtotal": 10000, "tax": 825 }
\`\`\`

\`\`\`bash
curl -X PATCH -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/bid-submissions/q1… \\
  -d '{"subtotal":9800,"tax":808.50,"status":"pending"}'
\`\`\`
\`\`\`json
{ "ok": true, "amount": 10608.5 }
\`\`\`

\`\`\`bash
curl -X DELETE -H "Authorization: Bearer $NVB_KEY" https://portal.nv.construction/api/bot/v1/bid-scope-items/s2…
\`\`\`
\`\`\`json
{ "ok": true }
\`\`\`

---

## Portal routes (/api/*)

A partner's bot (Portal Bot (Peyton), (Nishil) or (Vivek)) can call the same \`/api\` routes the portal itself uses, so it can do anything an Owner can do in the portal.

- **Host:** the same base host, \`https://portal.nv.construction\`. Paths start at \`/api/...\`, not \`/api/bot/v1\`.
- **Auth:** the same key, \`Authorization: Bearer nvb_<key>\`. Rate limit, disabled and revoked keys work exactly as on \`/api/bot/v1\`.
- **Acts as Owner.** The bot is treated as role \`principal\` (Owner) on these routes, whatever its profile role. Routes take the same bodies and query strings as they do from the portal's own pages.
- **Audit.** Every request other than \`GET\`/\`HEAD\`, plus \`GET /api/rfi-notify\` (it sends a test email), writes one history entry under the bot's name (\`bot_api_request\`, the method and the path, note "via Bot API (portal route)") **before** the route runs. Entries on routes marked **yes** under *Sends* carry the note "via Bot API (portal route), send route". If that entry can't be written you get \`503\` "Could not write the audit log; nothing was done." Routes that already record their own history also record it under the bot's name. Headers, bodies and keys are never logged.
- **Sending is immediate.** Routes marked **yes** under *Sends* below send real email, notifications or e-signature requests as soon as you call them, with no extra header and no confirmation step, so only call them when you really mean to send. The old \`X-Bot-Allow-Send\` header is no longer needed; if you send it, it is ignored.
- **Password links.** Invite and password-reset emails now carry a portal link (…/set-password?token=…) that works once and stays valid for 30 days; a newer link for the same person replaces the older one.
- **Only partner bots.** Any other bot's key gets \`403\` with \`"code": "not_partner_bot"\`. If the server can't confirm which partner the bot belongs to, you get \`503\`; try again later.
- **Never for bots:** \`/api/admin/bot-keys\` returns \`404\` to any bot key. Keys are managed only by a partner, signed in, on **/bot-access**.
- **Not bot routes:** cron routes (they need the cron secret), webhooks, and public token routes (signing links, password reset, password-link set-password) don't take a bot key. They aren't listed below.

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" "https://portal.nv.construction/api/my-work"
\`\`\`

Sending (**SENDS A REAL EMAIL**):

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/notify-sub -d '{ ... same body as the portal sends ... }'
\`\`\`

| Status | Meaning on portal routes |
|---|---|
| 401 | Missing, wrong, disabled or revoked key |
| 403 | \`not_partner_bot\`, or the route's own permission check |
| 404 | \`/api/admin/bot-keys\`, or the route's own "not found" |
| 429 | Rate limited |
| 503 | Key, owner or audit-log check failed; nothing was done |

| Route | Methods | Auth | Sends |
|---|---|---|---|
| \`/api/aia-draw\` | POST | requireAuth |  |
| \`/api/aia-payments\` | GET/POST/PATCH | requireAuth |  |
| \`/api/aia-status\` | POST | requirePM |  |
| \`/api/ask-ai\` | POST | requireAuth |  |
| \`/api/bd\` | GET/POST/PATCH/DELETE | requirePM |  |
| \`/api/bid-invitations\` | POST | requirePM |  |
| \`/api/bid-leveling\` | GET/PUT | requirePM |  |
| \`/api/bid-packages\` | GET/POST/PATCH/DELETE | requirePM |  |
| \`/api/bid-plan\` | POST | requireAuth |  |
| \`/api/bid-submissions\` | POST/PATCH | requirePM |  |
| \`/api/billing-entry\` | POST/PATCH/DELETE | requirePM | yes |
| \`/api/budget-items\` | POST/PUT/DELETE | requirePM |  |
| \`/api/cash-outlook\` | GET | requireAuth |  |
| \`/api/change-log\` | GET | requirePM |  |
| \`/api/co-response\` | POST | requireAuth | yes |
| \`/api/companies\` | GET/POST/PATCH | requirePM |  |
| \`/api/company-equipment\` | GET/POST/DELETE | requirePM |  |
| \`/api/company-job-access\` | POST | requirePM |  |
| \`/api/company-members\` | GET | requirePM |  |
| \`/api/company-people\` | GET/POST/PATCH/DELETE | requirePM |  |
| \`/api/companycam/background-imports\` | GET | requireAuth |  |
| \`/api/companycam/import\` | GET/POST | requireAuth |  |
| \`/api/companycam/link\` | POST | requireAuth |  |
| \`/api/companycam/register-webhook\` | POST | requireAuth |  |
| \`/api/companycam/unmatched\` | GET/POST | requireAuth |  |
| \`/api/daily-reports\` | POST/PATCH/DELETE | requirePM |  |
| \`/api/daily-reports/export\` | GET/POST | requirePM | yes |
| \`/api/daily-reports/finalize\` | POST | requirePM |  |
| \`/api/daily-reports/job-photos\` | GET | requirePM |  |
| \`/api/daily-reports/reopen\` | POST | requirePM |  |
| \`/api/daily-reports/versions\` | GET | requirePM |  |
| \`/api/dc-review\` | POST | requireAuth | yes |
| \`/api/delete-sub\` | POST | requirePM |  |
| \`/api/direct-costs\` | GET/POST/PUT/DELETE | requirePM |  |
| \`/api/doc-request\` | POST | requirePM | yes |
| \`/api/draw-requests\` | GET/POST/PATCH/DELETE | requirePM |  |
| \`/api/drawings\` | POST | requireAuth |  |
| \`/api/employee-allocations\` | GET/POST/PUT/DELETE | requirePM |  |
| \`/api/employees\` | GET/POST/PUT/PATCH/DELETE | requirePM |  |
| \`/api/estimates\` | POST | requireAuth |  |
| \`/api/estimates/export\` | POST | requireAuth |  |
| \`/api/estimates/proposal-defaults\` | GET/PUT | requireAuth |  |
| \`/api/estimates/to-job\` | POST | requireAuth |  |
| \`/api/expected-payment-date\` | PATCH | requireAuth |  |
| \`/api/file-upload\` | POST | requireAuth |  |
| \`/api/fix-profile\` | POST | requirePM |  |
| \`/api/general-conditions\` | GET/POST/PUT/DELETE | requirePM |  |
| \`/api/invite-sub\` | POST | requirePM | yes |
| \`/api/invite-team\` | POST/PATCH/DELETE | requirePM | yes |
| \`/api/invite-team-member\` | POST | requireAuth | yes |
| \`/api/itb-export\` | POST | requireAuth |  |
| \`/api/job-assignments\` | POST/PATCH/DELETE | requirePM |  |
| \`/api/job-docs\` | GET/POST/DELETE | requirePM |  |
| \`/api/job-profit\` | POST | requirePM |  |
| \`/api/job-save\` | POST | requireAuth |  |
| \`/api/jobs/archive\` | POST | requirePM |  |
| \`/api/jobs/delete\` | POST | requirePM |  |
| \`/api/jobs/details\` | POST | requireAuth |  |
| \`/api/jobs/numbers\` | GET | requireAuth |  |
| \`/api/lien-waiver\` | POST | requirePM | yes |
| \`/api/lien-waiver-sign\` | POST | requireAuth | yes |
| \`/api/log-change\` | POST | requireAuth |  |
| \`/api/lookahead-activities\` | GET/POST/PUT/DELETE | requirePM |  |
| \`/api/lookahead-weather\` | GET | requirePM |  |
| \`/api/lookaheads\` | GET/POST/PUT | requirePM | yes |
| \`/api/lookaheads/send\` | GET/POST | requirePM | yes |
| \`/api/maintenance-reports\` | GET/POST/DELETE | requireAuth |  |
| \`/api/maintenance-reports/send\` | POST | requireAuth | yes |
| \`/api/manage-sub-user\` | PATCH/DELETE | requirePM |  |
| \`/api/meetings\` | GET/POST/PATCH/DELETE | requirePM |  |
| \`/api/merge-companies\` | POST | requirePM |  |
| \`/api/merge-sub-directory\` | POST | requirePM |  |
| \`/api/messages\` | GET/POST | requireAuth | yes |
| \`/api/my-work\` | GET | requireAuth |  |
| \`/api/notifications\` | GET/PATCH | requireAuth |  |
| \`/api/notify-sub\` | POST | requirePM | yes |
| \`/api/order-templates\` | GET/POST/PATCH/DELETE | requirePM |  |
| \`/api/orders\` | GET/POST/PATCH/DELETE | requirePM |  |
| \`/api/owner-pay-apps\` | GET | requireAuth |  |
| \`/api/owner-photos\` | GET | requireAuth |  |
| \`/api/owner-reimb-export\` | POST | requireAuth |  |
| \`/api/owner-reimb-invoices\` | GET/POST | requireAuth |  |
| \`/api/owner-reimb-invoices/[id]\` | PUT | requireAuth |  |
| \`/api/owner-reimb-payments\` | GET/POST/DELETE | requireAuth |  |
| \`/api/owner-res-draws\` | GET | requireAuth |  |
| \`/api/parse-estimate\` | POST | requirePM |  |
| \`/api/parse-meeting\` | POST | requirePM |  |
| \`/api/photo-visibility\` | POST | requireAuth |  |
| \`/api/pm-job-assignments\` | POST/DELETE | requirePM |  |
| \`/api/po-invoices\` | GET/POST/PATCH/DELETE | requirePM | yes |
| \`/api/prelim-notices\` | GET/POST/PATCH/DELETE | requirePM |  |
| \`/api/preview-session\` | GET/POST/DELETE | requireAuth |  |
| \`/api/preview-tests\` | GET | requireAuth |  |
| \`/api/prime-change-orders/review\` | POST | requireAuth |  |
| \`/api/punch-list\` | GET/POST/PATCH/DELETE | requirePM | yes |
| \`/api/purchase-orders\` | GET/POST/PUT/DELETE | requirePM |  |
| \`/api/register-company\` | POST | requireAuth | yes |
| \`/api/repair-company-links\` | GET/POST | requireRole |  |
| \`/api/res-inspections\` | GET/POST/PATCH/DELETE | requireAuth |  |
| \`/api/res-owner-draws\` | GET/POST/PATCH/DELETE | requireAuth |  |
| \`/api/retainage-release\` | GET/POST/DELETE | requirePM | yes |
| \`/api/rfi-actions\` | GET/POST | requirePM | yes |
| \`/api/rfi-comments\` | GET/POST/DELETE | requirePM | yes |
| \`/api/rfi-notify\` | GET/POST | requirePM | yes |
| \`/api/rfis\` | GET/POST | requireAuth | yes |
| \`/api/rfis/staff\` | POST | requirePM | yes |
| \`/api/role-permissions\` | GET/POST/PATCH | requirePM |  |
| \`/api/sales-leaderboard\` | GET | requireAuth |  |
| \`/api/sales-order-docs\` | GET/POST | requireAuth |  |
| \`/api/sales-order-tasks\` | GET/POST | requireAuth |  |
| \`/api/sales-order-updates\` | GET/POST | requireAuth |  |
| \`/api/sales-orders\` | GET/POST | requireAuth | yes |
| \`/api/schedule-files\` | GET/POST | requirePM |  |
| \`/api/send-email\` | POST | requireAuth | yes |
| \`/api/signing-requests\` | GET/POST/PATCH | requirePM | yes |
| \`/api/sov-co-backfill\` | POST | requireAuth |  |
| \`/api/sub-co-request\` | GET/POST | requireAuth | yes |
| \`/api/sub-contracts\` | GET | requireAuth |  |
| \`/api/sub-docs\` | POST | requirePM |  |
| \`/api/sub-initiate-sign\` | POST | requireAuth | yes |
| \`/api/sub-portal\` | GET | requireAuth |  |
| \`/api/sub-portal/billing\` | POST | requireAuth | yes |
| \`/api/sub-portal/sov\` | GET/POST | requireAuth |  |
| \`/api/sub-ratings\` | GET/POST | requirePM |  |
| \`/api/sub-team\` | GET | requireAuth |  |
| \`/api/subcontract-contract\` | GET/POST | requirePM |  |
| \`/api/subcontract-exhibits\` | GET/POST | requirePM |  |
| \`/api/subcontract-sov\` | POST/PATCH/DELETE | requirePM |  |
| \`/api/subcontracts\` | GET/POST/PUT/DELETE | requirePM |  |
| \`/api/subcontracts/attach-bid\` | GET/POST | requirePM |  |
| \`/api/subcontracts/signed-upload\` | POST | requirePM |  |
| \`/api/subcontracts/signwell\` | GET/POST | requirePM | yes |
| \`/api/submit-quote\` | GET/POST | requireAuth |  |
| \`/api/submittals\` | GET/POST/PATCH/DELETE | requirePM | yes |
| \`/api/team-members\` | GET | requirePM |  |
| \`/api/tool-logs\` | GET/POST | requirePM | yes |
| \`/api/tools\` | GET/POST/PUT/DELETE | requirePM |  |
| \`/api/vehicle-logs\` | GET/POST/DELETE | requirePM |  |
| \`/api/vehicles\` | GET/POST/PUT/DELETE | requirePM |  |
| \`/api/warranty-orders\` | GET/POST/PATCH/DELETE | requirePM | yes |
| \`/api/warranty-settings\` | GET/POST | requirePM |  |

\`Auth\` is the check the route runs: requireAuth (any signed-in user), requirePM (office roles) or requireRole (a listed role). A partner's bot passes all three as Owner. Each route still applies its own job and permission rules for an Owner.

\`/api/delete-photo\` (POST \`{ path, jobId, fromReport?, reportId? }\`) also accepts a partner's bot key and runs as Owner, with the same rules as in the portal.

### One-call subcontract e-signature (SignWell)

\`POST /api/signing-requests\` with \`{ job_id, subcontract_id, signer_name, signer_email }\` and no \`document_html\` or \`document_attachment\` builds the standard NV Construction subcontract on the server and sends it for signature through SignWell. The contract is built from the subcontract, the job, the sub's Directory entry, the job contacts and the saved generator fields, with the same template and prefill rules as **Edit & Print Contract** on the job page. The exhibits that are on file are attached (Exhibit A bid proposal, Exhibit B job billing schedule, extras C, D, ...); they are optional and missing ones are skipped. A copy of exactly what was sent is saved on the subcontract. A \`draft\` subcontract is activated automatically (status \`active\`, recorded as activated by the caller) once SignWell accepts the send. If anything fails before that, it stays a draft. No extra header is needed.

**SENDS A REAL SIGNATURE REQUEST** to the signer. While SignWell is in test mode the request is a test one (\`data.test_mode\` in the response).

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/signing-requests \\
  -d '{ "job_id": "<job uuid>", "subcontract_id": "<subcontract uuid>", "signer_name": "Jane Doe", "signer_email": "jane@example.com" }'
\`\`\`

Optional body fields:

- \`document_title\`: the document name in SignWell. Default \`Subcontract — <vendor> — Job #<job number>\`, the same name the job page uses.
- \`exhibits\`: \`{ "proposal": false, "billing": false, "extras": false }\`, each \`false\` leaves that exhibit (or all extras) out. Default: all on.
- \`state_of_organization\`: the state the sub is organized in, printed in the contract as "a <entity type> of the State of <state>" (full name or 2-letter code, e.g. "Oklahoma" or "OK"). Default: this subcontract's saved value, else the sub's Directory value, else Texas. One send only; it is not stored. 400 if it is not a state name or code.

Response (\`200\`): \`provider\` "signwell", \`data\` \`{ subcontract_id, signwell_document_id, signwell_status, test_mode }\`, \`saved_contract\`, \`voided\` (older built-in signing links cancelled), \`exhibits_included\`, \`exhibits_included_letters\`, \`generated\` true, \`document_title\`, \`subcontract_number\`, \`warnings\` (for example no subcontractor or owner address on file; these never block the send), \`auto_activated\` (true when a draft was activated by this send), and \`activation_error\` / \`assignment_error\` only when activation or adding the sub to the job failed after the send went out.

Refusals (nothing is sent):

| Status | Meaning |
|---|---|
| 400 | Missing fields, bad ids, bad \`signer_email\`, or the subcontract is on a different job |
| 403 | Not office staff |
| 404 | Subcontract or job not found |
| 409 | Already signed; already out for signature (\`signwell_open\`); \`signwell_not_enabled\` |
| 413 / 502 | Exhibits too large, or an exhibit on file could not be read |
| 422 | \`scope_required\` (no scope of work or description) or \`contract_value_required\` |
| 503 | The audit log could not be written |

**Audit.** Two history entries under the bot's name: the usual \`bot_api_request\` entry before the route runs, and one subcontract entry (field \`signwell_send_attempt\`, the signer's email) right before the send. If that second entry can't be written you get \`503\` and nothing is sent. When a draft is activated, a third entry (field \`status\`, draft → active) is written after the send.

Browser behavior is unchanged: sending \`document_html\` or \`document_attachment\` works as before, and calls without \`subcontract_id\` still require one of them.

---

## Direct table access (/api/bot/v1/tables)

Reads and writes rows of the portal's tables directly. **Partner bots only:** these routes need a partner's bot key (Portal Bot (Peyton), (Nishil) or (Vivek)). No key or a signed-in browser session gets \`401\` "A partner Bot API key is required"; any other bot gets \`403\` \`not_partner_bot\`. These routes use the server's own database access, so row-level security does not apply: the allow and deny lists below decide what is reachable. They never send notifications or e-signature requests. The only email is the admin "Check ready to pay" notice (or the owner-pays FYI), sent when a billing_submissions row becomes approved and ready to pay: a bot approves a pending billing that is ready to pay, marks an approved billing ready to pay, or inserts one that is already both.

| Method | Path | Notes |
|---|---|---|
| GET | \`/tables/{table}\` | list rows; filters, \`select\`, \`order\`, \`limit\`, \`offset\` |
| POST | \`/tables/{table}\` | insert one row (a JSON object) or 1–200 rows (an array); \`201 { "data": [rows] }\` |
| GET | \`/tables/{table}/{id}\` | one row; \`404\` when missing |
| PATCH | \`/tables/{table}/{id}\` | a JSON object of the columns to change; \`id\` can't be changed |
| DELETE | \`/tables/{table}/{id}\` | deletes one row |

\`{id}\` must be a UUID or a positive whole number (else \`400\`). A table with no \`id\` column returns the database's error as \`400\`. Other methods return \`405\` with an \`Allow\` header.

### Listing and filters

- **Filters:** \`column=op.value\`, repeatable. \`op\` is one of \`eq\`, \`neq\`, \`gt\`, \`gte\`, \`lt\`, \`lte\`, \`in\`, \`is\`, \`ilike\`.
  - \`in.(a,b,c)\` matches any of the listed values.
  - \`is.null\`, \`is.true\` or \`is.false\`.
  - \`ilike.%text%\` is a case-insensitive match (\`%\` is the wildcard), up to 200 characters.
- **\`select\`:** a comma list of column names (default all columns).
- **\`order\`:** \`column.asc\` or \`column.desc\`, up to 3 as a comma list.
- **\`limit\`:** default 100, max 1000 (larger values are capped). **\`offset\`:** default 0.
- Column names must be lowercase letters, digits and underscores, starting with a letter or underscore. Anything else returns \`400\`. \`select\`, \`order\`, \`limit\` and \`offset\` are never filters.
- The response is \`{ "data": [rows], "count": <rows returned>, "limit", "offset" }\`. A database error returns its message with \`400\` or \`500\`.

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" \\
  "https://portal.nv.construction/api/bot/v1/tables/purchase_orders?job_id=eq.8c2f…&order=created_at.desc&limit=50"
\`\`\`
\`\`\`json
{ "data": [{ "id": "p1…", "job_id": "8c2f…", "created_at": "2026-12-01T15:00:00.000Z" }], "count": 1, "limit": 50, "offset": 0 }
\`\`\`

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" \\
  "https://portal.nv.construction/api/bot/v1/tables/companies?select=id,name&name=ilike.%25masonry%25"
curl -H "Authorization: Bearer $NVB_KEY" \\
  "https://portal.nv.construction/api/bot/v1/tables/job_contacts?job_id=in.(8c2f…,9d3a…)&phone=is.null"
\`\`\`

\`\`\`bash
curl -X POST -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/tables/job_contacts \\
  -d '[{"job_id":"8c2f…","name":"Pat Lee","role":"Architect"},{"job_id":"8c2f…","name":"Sam Ortiz","role":"Owner rep"}]'
\`\`\`
\`\`\`json
{ "data": [{ "id": "jc1…", "job_id": "8c2f…", "name": "Pat Lee" }, { "id": "jc2…", "job_id": "8c2f…", "name": "Sam Ortiz" }] }
\`\`\`

\`\`\`bash
curl -X PATCH -H "Authorization: Bearer $NVB_KEY" -H "Content-Type: application/json" \\
  https://portal.nv.construction/api/bot/v1/tables/job_contacts/jc1… -d '{"role":"Lead architect"}'
\`\`\`
\`\`\`json
{ "data": { "id": "jc1…", "job_id": "8c2f…", "name": "Pat Lee", "role": "Lead architect" } }
\`\`\`

\`\`\`bash
curl -X DELETE -H "Authorization: Bearer $NVB_KEY" https://portal.nv.construction/api/bot/v1/tables/job_contacts/jc2…
\`\`\`
\`\`\`json
{ "ok": true }
\`\`\`

### Setting a company state of organization

\`PATCH /api/bot/v1/tables/sub_directory/{id}\` with \`{ "state_of_organization": "Oklahoma" }\` sets the Directory company's state. Find the row with \`GET /tables/sub_directory?company_name=ilike.%25central%25fire%25&select=id,company_name,state_of_organization\`. Contracts for that sub then print it. Blank/NULL = Texas. Until migration 098 is applied the column does not exist and the write returns the database error.

### Audit (history) before every write

Every write is recorded in history (\`change_log\`) under the bot's name with the note "via Bot API (tables)", the table as the entity type, and the row's \`job_id\` when it has one. Values are stored as JSON, trimmed to 8000 characters (longer values end in \`...[truncated]\`).

- **POST:** the rows are inserted, then one \`insert\` entry is written per row with the new row. If any entry can't be written, the rows just inserted are deleted again and you get \`503\` "Could not write the audit log; the insert was rolled back."
- **PATCH:** the old values of the changed columns and the new values are written as an \`update\` entry **before** the update. If the entry can't be written you get \`503\` "Could not write the audit log; nothing was changed." and nothing is updated.
- **DELETE:** the **whole old row** is written as a \`delete\` entry **before** the delete, so it can be restored from history. If the entry can't be written you get \`503\` and nothing is deleted.
- Every non-GET request also writes the usual \`bot_api_request\` entry first, as on the portal routes.

### Allowed tables

Any other name returns \`404\` "Unknown table".

\`aia_application_lines\`, \`aia_applications\`, \`aia_payment_entries\`, \`bd_goals\`, \`bd_opportunities\`, \`bid_invitations\`, \`bid_leveling_entries\`, \`bid_packages\`, \`bid_plans\`, \`bid_rfis\`, \`bid_scope_items\`, \`bid_submissions\`, \`billing_sov_lines\`, \`billing_submissions\`, \`budget_items\`, \`change_log\`, \`change_orders\`, \`companies\`, \`company_contacts\`, \`company_equipment\`, \`companycam_photo_inbox\`, \`daily_report_versions\`, \`daily_reports\`, \`deliveries\`, \`direct_costs\`, \`draw_requests\`, \`drawings\`, \`employee_job_allocations\`, \`employees\`, \`estimate_alternates\`, \`estimate_docs\`, \`estimate_line_items\`, \`estimate_proposal_defaults\`, \`estimates\`, \`general_conditions\`, \`job_assignments\`, \`job_contacts\`, \`job_docs\`, \`job_documents\`, \`job_messages\`, \`job_orders\`, \`job_photos\`, \`job_schedule_files\`, \`job_template_assignments\`, \`jobs\`, \`lookahead_activities\`, \`lookaheads\`, \`maintenance_reports\`, \`mb_order_private\`, \`mb_order_workflow\`, \`mb_suppliers\`, \`meeting_action_items\`, \`meeting_decisions\`, \`meetings\`, \`milestones\`, \`notifications\`, \`nv_subcontracts\`, \`order_template_items\`, \`order_templates\`, \`owner_reimb_invoice_lines\`, \`owner_reimb_invoices\`, \`owner_reimb_payments\`, \`pm_job_assignments\`, \`po_invoices\`, \`prelim_notices\`, \`prime_change_orders\`, \`profiles\`, \`punch_list\`, \`punch_list_items\`, \`purchase_order_items\`, \`purchase_orders\`, \`res_inspections\`, \`res_lien_waivers\`, \`res_owner_draws\`, \`res_punch_list\`, \`retainage_releases\`, \`rfi_comments\`, \`rfis\`, \`role_permissions\`, \`sales_attribution\`, \`sales_email_log\`, \`sales_order_docs\`, \`sales_order_history\`, \`sales_order_payments\`, \`sales_order_readiness_checks\`, \`sales_order_tasks\`, \`sales_order_updates\`, \`sales_orders\`, \`sales_readiness_templates\`, \`sales_stage_gate_log\`, \`sales_supplier_orders\`, \`sub_directory\`, \`sub_ratings\`, \`subcontract_sov_lines\`, \`subcontract_summary\` (a view: read only), \`subcontracts\`, \`submittals\`, \`tool_logs\`, \`tools\`, \`vehicle_logs\`, \`vehicles\`, \`warranty_orders\`, \`warranty_settings\`.

### Denied tables

- **No access at all** (\`403\` \`table_denied\` on every method): \`bot_api_keys\`, \`preview_sessions\`, \`signing_requests\`, \`sales_signature_requests\`, \`customer_portal_access\`, \`company_payment_settings\`. These hold key hashes, signing or portal tokens, or bank details.
- **Read only** (\`403\` \`table_denied\` on POST, PATCH and DELETE; GET works): \`profiles\`, \`role_permissions\`, \`change_log\`.

Writing a table directly skips the portal's own rules and side effects (totals, notifications, signing). Prefer the matching portal route when there is one; use tables for what no route covers.

## Files (/api/bot/v1/files)

Read-only access to stored files. **Partner bots only**, as for tables. No upload, delete or move here (upload job documents with \`POST /attachments\`). Other bots can download invoice and receipt files with GET /attachments.

- **Buckets:** \`daily-report-photos\`, \`receipts\`, \`job-documents\`, \`estimate-docs\`, \`prime-contracts\`, \`drawings\`, \`documents\`, \`bid-plans\`, \`bid-docs\`, \`warranty-photos\`, \`purchase-order-docs\`, \`billing-docs\`. Any other bucket returns \`400\` with the list in \`buckets\`.
- **Download:** \`GET /files?bucket=&path=\` returns \`{ "signed_url", "expires_in": 300 }\`. The URL works for **300 seconds** without the bot key. Treat it as a secret and don't log it.
- **List:** \`GET /files?bucket=&prefix=\` (the prefix may be empty for the bucket root) returns \`{ "data": [{ "name", "id", "updated_at", "created_at", "metadata" }], "limit", "offset" }\`, sorted by name. \`limit\` max 200 (the default), \`offset\` default 0. Folders come back with a null \`id\`.
- A \`path\` or \`prefix\` containing \`..\`, a backslash or a control character, or starting with \`/\`, returns \`400\`. Other methods return \`405\`.

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" \\
  "https://portal.nv.construction/api/bot/v1/files?bucket=job-documents&prefix=8c2f…/plans"
\`\`\`
\`\`\`json
{ "data": [{ "name": "1761840000000-Plans_Rev_3.pdf", "id": "f1…", "updated_at": "…", "created_at": "…", "metadata": { "size": 48213377 } }], "limit": 200, "offset": 0 }
\`\`\`

\`\`\`bash
curl -H "Authorization: Bearer $NVB_KEY" \\
  "https://portal.nv.construction/api/bot/v1/files?bucket=job-documents&path=8c2f…/plans/1761840000000-Plans_Rev_3.pdf"
\`\`\`
\`\`\`json
{ "signed_url": "https://…/storage/v1/object/sign/job-documents/…?token=…", "expires_in": 300 }
\`\`\`

---

## Setup (once)

1. Apply \`migrations/036_bot_api_keys.sql\`. Run \`scripts/bot-api-audit.sql\` blocks 1–3 first.
2. Set \`SUPABASE_JWT_SECRET\` on the server. This is the project's **legacy JWT secret**, from Supabase → Project Settings → JWT Keys (older dashboards: API → JWT Settings).
3. Open \`/bot-access\` (partners only: Peyton, Nishil, Vivek; it isn't linked from any menu; the old /admin?tab=bots link redirects there) and click **Generate my key**. The first click creates your own bot user. \`scripts/create-bot-users.js\` still works as a manual fallback.
4. Copy the key (it is shown once), paste it into your bot's settings as \`NVB_KEY\`, and test with \`GET /api/bot/v1\`.

### How a request is authorised

The server hashes the key (sha256) and looks the hash up in \`bot_api_keys\`; the raw key is never stored. This lookup and the \`last_used_at\` stamp are the only steps that use the service role. The server then signs a 5-minute Supabase access token for the bot user (HS256, signed with \`SUPABASE_JWT_SECRET\`). All reads and writes go through a client that uses that token, so row-level security applies as it would for a signed-in user.

Bot users can't sign in to the portal. The auth server bans password sign-in for them and /login signs them out. On the normal \`/api\` routes, only a partner's bot key (\`Authorization: Bearer nvb_...\`) is accepted; other bots' keys and any bot's browser session get \`403\`.
`
