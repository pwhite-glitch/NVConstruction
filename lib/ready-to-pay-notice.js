// The admin "Check ready to pay" email for a sub billing, or the short "owner pays, no check
// needed" FYI when the owner writes that check (prompt 156; moved from app/api/billing-entry).
// Server-only. Used by billing-entry and by the partner-bot tables API, which send it when a
// billing becomes approved + ready to pay. The caller decides WHEN; this decides which email.
//
// Recipients: AP_EMAILS, else the admin profiles (lib/ap-recipients.js).
// Prompt 123: an owner-pays billing (lib/payment-route.js ownerPaysBilling) is not NV's check
// to cut, so it never gets the check email. Prompt 126: it gets the FYI instead (no link).
import { Resend } from 'resend'
import { escapeHtml } from './email'
import { apRecipients, sendApEmail, adminReadyToPayUrl } from './ap-recipients'
import { ownerPaysBilling } from './payment-route'

const fmt = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Never throws. { ownerPays, error, fyiError }: error is about the check email, fyiError about
// the FYI. `resend` is optional; without it a client is created here, only when needed, so a
// missing RESEND_API_KEY is a reported failure and not an import crash.
// `nvCutsCheck` is the caller's saved value, used only when the billing reads back without one.
export async function sendReadyToPayNotice({ db, resend, billingId, nvCutsCheck }) {
  let ownerPays = false
  let error = null
  let fyiError = null
  try {
    const { data: sub, error: subErr } = await db
      .from('billing_submissions')
      .select('company_name, amount_billed, retainage_held, nv_cuts_check, jobs(job_number, project_name, payment_type)')
      .eq('id', billingId)
      .single()
    if (subErr || !sub) {
      error = 'Could not read the billing for the Ready to pay email' + (subErr?.message ? `: ${subErr.message}` : '.')
    } else {
      ownerPays = ownerPaysBilling(sub.jobs, { nv_cuts_check: sub.nv_cuts_check ?? nvCutsCheck })
      const gross = parseFloat(sub.amount_billed || 0)
      const ret = parseFloat(sub.retainage_held || 0)
      const net = gross - ret
      const company = escapeHtml(sub.company_name || '')
      const jobNo = escapeHtml(sub.jobs?.job_number || '')
      const rec = await apRecipients(db)
      const send = async email => rec.error || await sendApEmail(resend || new Resend(process.env.RESEND_API_KEY), { to: rec.emails, ...email })
      // The odd indentation inside the two templates is part of the emails as sent.
      if (ownerPays) {
        fyiError = await send({
          subject: `FYI — owner pays, no check needed — ${sub.company_name || ''} · #${sub.jobs?.job_number || ''}`,
          html: `<div style="font-family:sans-serif;background:#0a0a0a;color:#f1f1f1;padding:32px;max-width:520px;margin:0 auto;border-radius:12px;">
              <p style="color:#60a5fa;font-size:16px;font-weight:700;margin:0 0 12px">FYI — owner pays, no check needed</p>
              <p style="color:#aaa;margin:0 0 4px"><strong style="color:#f1f1f1">${company}</strong> — Job <strong style="color:#f1f1f1">#${jobNo} ${escapeHtml(sub.jobs?.project_name || '')}</strong></p>
              <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
                <tr><td style="color:#f1f1f1;font-weight:700;padding:6px 0">Net amount</td><td style="text-align:right;color:#f1f1f1;font-weight:800;font-size:18px;font-family:monospace">${fmt(net)}</td></tr>
              </table>
              <p style="color:#aaa;margin:0;font-size:14px">Braum's/owner pays this vendor directly; marked ready to pay for tracking only, do not cut a check</p>
            </div>`,
        })
      } else {
        error = await send({
          subject: `Check ready to pay — ${sub.company_name || ''} · #${sub.jobs?.job_number || ''}`,
          html: `<div style="font-family:sans-serif;background:#0a0a0a;color:#f1f1f1;padding:32px;max-width:520px;margin:0 auto;border-radius:12px;">
              <p style="color:#4ade80;font-size:16px;font-weight:700;margin:0 0 12px">✓ Check ready to pay</p>
              <p style="color:#aaa;margin:0 0 4px"><strong style="color:#f1f1f1">${company}</strong> — Job <strong style="color:#f1f1f1">#${jobNo} ${escapeHtml(sub.jobs?.project_name || '')}</strong></p>
              <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
                <tr><td style="color:#888;padding:4px 0">Gross billed</td><td style="text-align:right;color:#f1f1f1;font-family:monospace">${fmt(gross)}</td></tr>
                ${ret > 0 ? `<tr><td style="color:#888;padding:4px 0">Retainage held</td><td style="text-align:right;color:#e8590c;font-family:monospace">− ${fmt(ret)}</td></tr>` : ''}
                <tr style="border-top:1px solid #2a2a2a"><td style="color:#f1f1f1;font-weight:700;padding:6px 0">Net check amount</td><td style="text-align:right;color:#4ade80;font-weight:800;font-size:18px;font-family:monospace">${fmt(net)}</td></tr>
              </table>
              <a href="${escapeHtml(adminReadyToPayUrl())}" style="display:inline-block;background:#e8590c;color:white;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:700;font-size:13px">Open Portal →</a>
            </div>`,
        })
      }
    }
  } catch (e) {
    if (ownerPays) fyiError = e?.message || 'Could not send the owner-pays FYI email.'
    else error = e?.message || 'Could not send the Ready to pay email.'
  }
  if (error) console.error('[billing-entry] ready-to-pay email', error)
  if (fyiError) console.error('[billing-entry] owner-pays FYI email', fyiError)
  return { ownerPays, error, fyiError }
}
