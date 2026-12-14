import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { requirePM } from '../../../lib/server-auth'
import { findAuthUserByEmail } from '../../../lib/auth-users'
import { loadExistingProfile, existingInviteTargetError, blankCompanyFill } from '../../../lib/invite-guards'
import { getSiteUrl } from '../../../lib/site-url'
import { issuePasswordLink } from '../../../lib/password-link-tokens'

const logoSrc = () => `${getSiteUrl()}/logo.png`

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)
const resend = new Resend(process.env.RESEND_API_KEY)

export async function POST(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error
  try {
    const { directory_id, email: rawEmail, company_id, company_name: reqCompanyName, full_name: reqFullName, role: reqRole } = await request.json()
    if (!directory_id && !rawEmail) return Response.json({ error: 'directory_id or email required' }, { status: 400 })

    let dir = { email: null, company_name: null, contact_name: null }
    if (directory_id) {
      const { data } = await adminSupabase.from('sub_directory').select('email, company_name, contact_name').eq('id', directory_id).single()
      if (data) dir = data
    } else {
      const normalEmail = rawEmail.toLowerCase().trim()
      const { data: existing } = await adminSupabase.from('sub_directory').select('email, company_name, contact_name').eq('email', normalEmail).maybeSingle()
      dir = existing || { email: normalEmail, company_name: null, contact_name: null }
    }

    if (!dir?.email) return Response.json({ error: 'No email on file for this subcontractor' }, { status: 400 })

    const siteUrl = getSiteUrl()
    const logo = logoSrc()
    const firstName = dir.contact_name?.split(' ')[0] || 'there'

    let userId = null
    let inviteUrl = null
    let action = 'invited'
    let existingProfile = null
    let portalLink = false

    const { data, error } = await adminSupabase.auth.admin.generateLink({
      type: 'invite',
      email: dir.email,
      options: {
        redirectTo: `${siteUrl}/set-password`,
        data: { full_name: dir.contact_name || '', role: 'subcontractor', company_name: dir.company_name || '' },
      },
    })

    if (error) {
      if (error.message?.includes('already been registered') || error.message?.includes('already exists') || error.status === 422) {
        // User already has an account — send a password reset link instead
        const existing = await findAuthUserByEmail(adminSupabase, dir.email)
        if (!existing) return Response.json({ error: error.message }, { status: 400 })
        userId = existing.id
        // Reset PW / Resend: never touch an office or Owner account, and never
        // rewrite an existing sub's role or name (see below).
        const loaded = await loadExistingProfile(adminSupabase, userId, dir.email)
        if (loaded.error) return Response.json({ error: loaded.error.message }, { status: 500 })
        existingProfile = loaded.profile
        const targetErr = await existingInviteTargetError(adminSupabase, auth, userId, existingProfile)
        if (targetErr) return Response.json({ error: targetErr.error }, { status: targetErr.status })
        // prompt151: portal link good for 30 days; old Supabase recovery link if it can't be issued.
        const issued = await issuePasswordLink(adminSupabase, { userId, purpose: 'reset', createdBy: auth.userId })
        if (issued.ok) {
          inviteUrl = issued.url
          portalLink = true
        } else {
          const { data: linkData, error: linkErr } = await adminSupabase.auth.admin.generateLink({
            type: 'recovery',
            email: dir.email,
            options: { redirectTo: `${siteUrl}/set-password` },
          })
          inviteUrl = linkData?.properties?.action_link
          if (linkErr || !inviteUrl) {
            return Response.json({ error: `Account exists but a password-reset link could not be generated: ${linkErr?.message || 'no link returned'}` }, { status: 500 })
          }
        }
        action = 'reset'
      } else {
        return Response.json({ error: error.message }, { status: 400 })
      }
    } else {
      userId = data.user.id
      inviteUrl = data.properties?.action_link
      const issued = await issuePasswordLink(adminSupabase, { userId, purpose: 'invite', createdBy: auth.userId })
      if (issued.ok) {
        inviteUrl = issued.url
        portalLink = true
      }
    }

    let profileWarning = null
    if (userId) {
      const validSubRoles = ['subcontractor', 'sub_estimator', 'sub_pm', 'sub_admin']
      const desiredRole = validSubRoles.includes(reqRole) ? reqRole : 'subcontractor'
      const resolvedCompanyName = dir.company_name || reqCompanyName || null

      // Auto-resolve company_id from companies table if not explicitly provided
      let resolvedCompanyId = company_id || null
      if (!resolvedCompanyId && resolvedCompanyName) {
        const { data: co } = await adminSupabase
          .from('companies')
          .select('id')
          .ilike('name', resolvedCompanyName.trim())
          .limit(1)
          .maybeSingle()
        if (co?.id) resolvedCompanyId = co.id
      }

      if (existingProfile) {
        // Existing account: role, full_name and invite_email stay as they are.
        // Only fill company fields that are blank today.
        const fill = blankCompanyFill(existingProfile, { companyId: resolvedCompanyId, companyName: resolvedCompanyName })
        if (Object.keys(fill).length) {
          const { error: fillErr } = await adminSupabase.from('profiles').update(fill).eq('id', existingProfile.id)
          if (fillErr) profileWarning = fillErr.message
        }
      } else {
        // Brand-new invite (or an auth user with no profile row yet).
        const profileData = {
          id: userId,
          full_name: dir.contact_name || reqFullName || 'Invited User',
          role: desiredRole,
          company_name: resolvedCompanyName,
          invite_email: dir.email,
        }
        if (resolvedCompanyId) profileData.company_id = resolvedCompanyId
        let { error: profileErr } = await adminSupabase.from('profiles').upsert(profileData, { onConflict: 'id', ignoreDuplicates: false })
        // If the DB check constraint doesn't include sub_* roles yet, fall back to 'subcontractor'
        if (profileErr?.message?.includes('role_check') && desiredRole !== 'subcontractor') {
          profileData.role = 'subcontractor'
          const retry = await adminSupabase.from('profiles').upsert(profileData, { onConflict: 'id', ignoreDuplicates: false })
          profileErr = retry.error
        }
        if (profileErr) profileWarning = profileErr.message
      }
    }

    const subject = action === 'reset'
      ? `Access your NV Construction subcontractor portal — ${dir.company_name}`
      : `You've been invited to the NV Construction subcontractor portal`

    const bodyText = action === 'reset'
      ? `Your account already exists. Click below to set your password and access the portal.`
      : `You've been added to our subcontractor portal. Click below to set your password and get started.`

    const { error: emailErr } = await resend.emails.send({
      from: process.env.EMAIL_FROM || 'NV Construction <onboarding@resend.dev>',
      reply_to: process.env.PM_EMAIL || 'management@nvim.co',
      to: dir.email,
      subject,
      html: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0a0a0a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0a0a0a;padding:40px 20px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#141414;border:1px solid #222;border-radius:16px;overflow:hidden;">
        <tr>
          <td style="background:#141414;border-bottom:1px solid #222;padding:28px 40px;text-align:center;">
            ${logo ? `<img src="${logo}" alt="NV Construction" width="60" height="60" style="object-fit:contain;margin-bottom:12px;display:block;margin-left:auto;margin-right:auto;" />` : ''}
            <p style="margin:0;font-size:11px;font-weight:600;letter-spacing:4px;color:#555;text-transform:uppercase;">NV Construction</p>
          </td>
        </tr>
        <tr>
          <td style="padding:40px;">
            <h1 style="margin:0 0 8px;font-size:22px;font-weight:800;color:#f1f1f1;">Hey ${firstName},</h1>
            <p style="margin:0 0 24px;font-size:14px;color:#888;line-height:1.6;">${bodyText}</p>
            <p style="margin:0 0 24px;font-size:14px;color:#888;line-height:1.6;">Through the portal you can submit billing, upload W-9 and COI documents, and respond to bid invitations.</p>
            <table cellpadding="0" cellspacing="0" style="margin:0 0 32px;">
              <tr>
                <td style="background:#e8590c;border-radius:8px;">
                  <a href="${inviteUrl}" style="display:inline-block;padding:14px 32px;font-size:14px;font-weight:700;color:#fff;text-decoration:none;letter-spacing:1px;text-transform:uppercase;">Set My Password</a>
                </td>
              </tr>
            </table>
            <p style="margin:0 0 8px;font-size:13px;color:#555;">Or copy this link into your browser:</p>
            <p style="margin:0 0 ${portalLink ? '8px' : '32px'};font-size:12px;color:#444;word-break:break-all;">${inviteUrl}</p>
            ${portalLink ? '<p style="margin:0 0 32px;font-size:12px;color:#555;">This link stays good for 30 days.</p>' : ''}
            <table width="100%" cellpadding="0" cellspacing="0" style="background:#0f0f0f;border:1px solid #1e1e1e;border-radius:8px;">
              <tr>
                <td style="padding:16px 20px;">
                  <p style="margin:0 0 4px;font-size:11px;font-weight:700;letter-spacing:2px;color:#555;text-transform:uppercase;">Your account</p>
                  <p style="margin:0;font-size:14px;color:#f1f1f1;">${dir.company_name} · ${dir.email}</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="border-top:1px solid #1e1e1e;padding:20px 40px;text-align:center;">
            <p style="margin:0;font-size:12px;color:#444;">Sent by NV Construction. Questions? Reply to this email.</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
    })

    if (emailErr) return Response.json({ error: emailErr.message }, { status: 500 })
    return Response.json({ ok: true, action, profile_warning: profileWarning || undefined })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}
