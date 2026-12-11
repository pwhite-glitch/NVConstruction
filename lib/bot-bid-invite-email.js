import { Resend } from 'resend'
import { emailWrap, escapeHtml } from './email'
import { getSiteUrl } from './site-url'
import { groupByTrade } from './bid-leveling'
import { EMAIL_RE } from './daily-report-export'

// Prompt 143b: the ONE email the Bot API can send — an "Invitation to Bid" to one sub, and
// only when POST /api/bot/v1/bid-invitations is called with send_email: true, after the
// invitation row was saved. Sent from the server with Resend (no browser, no /api route).
// Every value placed in the HTML is escaped. Never throws: → { ok: true } | { ok: false, error }.

const FROM = () => process.env.EMAIL_FROM || 'NV Construction <onboarding@resend.dev>'

function dueText(due) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof due === 'string' ? due.trim() : '')
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

export function bidInvitationSubject(pkg) {
  return `Invitation to Bid — ${String(pkg?.title ?? '').replace(/[\r\n]+/g, ' ').trim()}`.slice(0, 300)
}

export function bidInvitationHtml({ pkg, scopeItems = [] }) {
  const title = escapeHtml(pkg?.title || 'Bid Package')
  const due = dueText(pkg?.due_date)
  const link = escapeHtml(`${getSiteUrl()}/submit`)
  const groups = groupByTrade((scopeItems || []).filter(it => it && it.description))
  const scopeHtml = groups.length ? `
    <div style="margin:20px 0">
      <p style="font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#e8590c;margin:0 0 10px">Scope Items — Confirm Coverage in Your Bid</p>
      ${groups.map(([trade, items]) => `
        <p style="font-size:10px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#888;margin:12px 0 4px;border-bottom:1px solid #222;padding-bottom:4px">${escapeHtml(trade)}</p>
        ${items.map((it, i) => `<p style="font-size:13px;color:#ccc;margin:4px 0;padding-left:12px">${i + 1}. ${escapeHtml(it.description)}</p>`).join('')}
      `).join('')}
    </div>` : ''
  return emailWrap(`
    <p style="font-size:11px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:#e8590c;margin:0 0 8px">Invitation to Bid</p>
    <h2 style="color:#f1f1f1;margin:0 0 6px;font-size:20px">${title}</h2>
    ${pkg?.project_address ? `<p style="color:#555;font-size:12px;margin:0 0 16px">${escapeHtml(pkg.project_address)}</p>` : ''}
    ${due ? `<div style="background:#1a0800;border:1px solid #3a1a00;border-left:3px solid #e8590c;border-radius:4px;padding:14px 18px;margin:16px 0">
      <p style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#e8590c;margin:0 0 4px">Bids Due</p>
      <p style="font-size:18px;font-weight:900;color:#fff;margin:0">${escapeHtml(due)}</p>
    </div>` : ''}
    ${pkg?.scope_of_work ? `<div style="background:#111;border:1px solid #222;border-radius:6px;padding:14px 16px;margin:16px 0">
      <p style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#888;margin:0 0 6px">Scope Narrative</p>
      <p style="color:#aaa;font-size:13px;line-height:1.7;margin:0;white-space:pre-wrap">${escapeHtml(pkg.scope_of_work)}</p>
    </div>` : ''}
    ${scopeHtml}
    ${pkg?.insurance_req ? `<div style="background:#111;border:1px solid #222;border-radius:6px;padding:14px 16px;margin:16px 0">
      <p style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#888;margin:0 0 6px">Insurance &amp; Bonding Requirements</p>
      <p style="color:#aaa;font-size:13px;line-height:1.7;margin:0;white-space:pre-wrap">${escapeHtml(pkg.insurance_req)}</p>
    </div>` : ''}
    <p style="color:#888;font-size:13px;margin:20px 0 8px;line-height:1.6">Log in to the NV Construction sub portal to view plans and submit your bid. All questions and clarifications must be submitted through the portal.</p>
    <a href="${link}" style="display:inline-block;padding:12px 28px;background:#e8590c;color:#fff;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px;letter-spacing:1px">Submit Bid in Portal →</a>
    <p style="color:#444;font-size:11px;margin-top:20px;line-height:1.7">This invitation is confidential and intended solely for invited bidders. NV Construction reserves the right to reject any or all bids.</p>
  `)
}

// One recipient. `resend` (optional) is an injected client for tests.
export async function sendBotBidInvitation({ to, pkg, scopeItems = [], resend } = {}) {
  try {
    const recipient = typeof to === 'string' ? to.trim().toLowerCase() : ''
    if (!recipient || recipient.length > 254 || !EMAIL_RE.test(recipient)) return { ok: false, error: 'Invalid recipient address' }
    if (!pkg || !pkg.title) return { ok: false, error: 'Bid package is missing' }
    const client = resend || new Resend(process.env.RESEND_API_KEY)
    const result = await client.emails.send({
      from: FROM(),
      to: [recipient],
      subject: bidInvitationSubject(pkg),
      html: bidInvitationHtml({ pkg, scopeItems }),
    })
    if (result?.error) return { ok: false, error: result.error.message || String(result.error) }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e?.message || 'Email could not be sent' }
  }
}
