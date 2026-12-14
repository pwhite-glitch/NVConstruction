import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { requireAuth, isPM } from '../../../lib/server-auth'
import { findAuthUserByEmail } from '../../../lib/auth-users'
import { loadExistingProfile, existingInviteTargetError } from '../../../lib/invite-guards'
import { getSiteUrl } from '../../../lib/site-url'
import { issuePasswordLink } from '../../../lib/password-link-tokens'

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)
const resend = new Resend(process.env.RESEND_API_KEY)

export async function POST(request) {
  // Derive inviter identity from session — never trust inviter_id from body
  const auth = await requireAuth(request)
  if (auth.error) return auth.error

  try {
    const { company_id, email: rawEmail, full_name, role } = await request.json()
    if (!company_id || !rawEmail) {
      return Response.json({ error: 'company_id and email are required' }, { status: 400 })
    }

    // Fetch inviter profile to check their company and name
    const { data: inviterProfile } = await adminSupabase
      .from('profiles')
      .select('company_id, company_name, full_name, role')
      .eq('id', auth.userId)
      .single()

    // PM can invite to any company; sub-admins/sub-pms can only invite to their own company
    const canInvite = isPM(auth.role) ||
      (['sub_admin', 'sub_pm'].includes(auth.role) && inviterProfile?.company_id === company_id)
    if (!canInvite) {
      return Response.json({ error: 'You can only invite users to your own company.' }, { status: 403 })
    }

    const email = rawEmail.toLowerCase().trim()
    const siteUrl = getSiteUrl()

    const { data: company } = await adminSupabase.from('companies').select('name').eq('id', company_id).single()
    const companyName = company?.name || inviterProfile?.company_name || ''

    let inviteUrl = null
    let userId = null
    let portalLink = false

    const { data: inviteData, error: inviteErr } = await adminSupabase.auth.admin.generateLink({
      type: 'invite',
      email,
      options: {
        redirectTo: `${siteUrl}/set-password`,
        data: { full_name: full_name || '', role: role || 'subcontractor', company_name: companyName },
      },
    })

    if (inviteErr) {
      // Account already exists: Resend only sends a recovery link. It never
      // changes role, name, or company, and never touches a non-sub account.
      const existing = await findAuthUserByEmail(adminSupabase, email)
      if (!existing) return Response.json({ error: inviteErr.message }, { status: 400 })
      userId = existing.id
      const loaded = await loadExistingProfile(adminSupabase, userId, email)
      if (loaded.error) return Response.json({ error: loaded.error.message }, { status: 500 })
      const targetErr = await existingInviteTargetError(adminSupabase, auth, userId, loaded.profile)
      if (targetErr) return Response.json({ error: targetErr.error }, { status: targetErr.status })
      if (!loaded.profile) {
        return Response.json({ error: 'That email has an account with no profile. Ask the NV office to set it up.' }, { status: 409 })
      }
      // A sub admin/PM may only resend to people already in their own company.
      if (!isPM(auth.role) && loaded.profile.company_id !== inviterProfile?.company_id) {
        return Response.json({ error: 'That email already belongs to a user outside your company.' }, { status: 403 })
      }
      // prompt151: portal link good for 30 days; old Supabase recovery link if it can't be issued.
      const issued = await issuePasswordLink(adminSupabase, { userId, purpose: 'reset', createdBy: auth.userId })
      if (issued.ok) {
        inviteUrl = issued.url
        portalLink = true
      } else {
        const { data: linkData, error: linkErr } = await adminSupabase.auth.admin.generateLink({
          type: 'recovery',
          email,
          options: { redirectTo: `${siteUrl}/set-password` },
        })
        inviteUrl = linkData?.properties?.action_link
        if (linkErr || !inviteUrl) {
          return Response.json({ error: `Account exists but a password-reset link could not be generated: ${linkErr?.message || 'no link returned'}` }, { status: 500 })
        }
      }
    } else {
      userId = inviteData.user.id
      inviteUrl = inviteData.properties?.action_link
      const issued = await issuePasswordLink(adminSupabase, { userId, purpose: 'invite', createdBy: auth.userId })
      if (issued.ok) {
        inviteUrl = issued.url
        portalLink = true
      }
      // Brand-new account: the only place role / name / company are set.
      const validSubRoles = ['subcontractor', 'sub_estimator', 'sub_pm', 'sub_admin']
      const { error: profileErr } = await adminSupabase.from('profiles').upsert({
        id: userId,
        full_name: full_name || null,
        role: validSubRoles.includes(role) ? role : 'subcontractor',
        company_name: companyName,
        company_id,
        invite_email: email,
      }, { onConflict: 'id', ignoreDuplicates: false })
      if (profileErr) return Response.json({ error: `Account created but the profile could not be saved: ${profileErr.message}` }, { status: 500 })
    }

    const inviterName = inviterProfile?.full_name || 'Your project manager'
    const firstName = full_name?.split(' ')[0] || 'there'
    const logo = `${siteUrl}/logo.png`

    await resend.emails.send({
      from: process.env.EMAIL_FROM || 'NV Construction <onboarding@resend.dev>',
      reply_to: process.env.PM_EMAIL || 'management@nvim.co',
      to: email,
      subject: `You've been invited to join ${companyName} on the NV Construction portal`,
      html: `
<!DOCTYPE html><html><head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#0a0a0a;font-family:-apple-system,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0a0a0a;padding:40px 20px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#141414;border:1px solid #222;border-radius:16px;overflow:hidden;">
        <tr><td style="border-bottom:1px solid #222;padding:28px 40px;text-align:center;">
          <img src="${logo}" alt="NV Construction" width="60" height="60" style="object-fit:contain;margin-bottom:12px;display:block;margin-left:auto;margin-right:auto;" />
          <p style="margin:0;font-size:11px;font-weight:600;letter-spacing:4px;color:#555;text-transform:uppercase;">NV Construction</p>
        </td></tr>
        <tr><td style="padding:40px;">
          <h1 style="margin:0 0 8px;font-size:22px;font-weight:800;color:#f1f1f1;">Hey ${firstName},</h1>
          <p style="margin:0 0 24px;font-size:14px;color:#888;line-height:1.6;">${inviterName} has invited you to join <strong style="color:#f1f1f1;">${companyName}</strong> on the NV Construction portal.</p>
          <table cellpadding="0" cellspacing="0" style="margin:0 0 32px;">
            <tr><td style="background:#e8590c;border-radius:8px;">
              <a href="${inviteUrl}" style="display:inline-block;padding:14px 32px;font-size:14px;font-weight:700;color:#fff;text-decoration:none;">Accept Invitation</a>
            </td></tr>
          </table>
          ${portalLink ? '<p style="margin:0;font-size:12px;color:#555;">This link stays good for 30 days.</p>' : ''}
        </td></tr>
        <tr><td style="border-top:1px solid #1e1e1e;padding:20px 40px;text-align:center;">
          <p style="margin:0;font-size:12px;color:#444;">Sent by NV Construction.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`,
    })

    return Response.json({ ok: true })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}
