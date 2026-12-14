import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { requirePM } from '../../../lib/server-auth'
import { findAuthUserByEmail } from '../../../lib/auth-users'
import { isPrincipal, ownerChangeError } from '../../../lib/roles'
import { getSiteUrl } from '../../../lib/site-url'
import { issuePasswordLink } from '../../../lib/password-link-tokens'

const logoSrc = () => `${getSiteUrl()}/logo.png`

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)
const resend = new Resend(process.env.RESEND_API_KEY)

const ROLE_LABELS = {
  pm:          'Project Manager',
  apm:         'Assistant Project Manager',
  super:       'Superintendent',
  admin:       'Office Admin',
  metal_rep:   'Metal Buildings Rep',
  roofing_rep: 'Commercial Roofing Rep',
}

// NV Team admin is Owner-only (principal), like the hidden screen.
const OWNER_ONLY = () => Response.json({ error: 'Only Owners can manage the NV team.' }, { status: 403 })
const guardResponse = err => Response.json({ error: err.error }, { status: err.status })

export async function POST(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error
  if (!isPrincipal(auth.role)) return OWNER_ONLY()
  const { email, full_name, role, phone } = await request.json()
  if (!email || !role) {
    return Response.json({ error: 'Email and role are required.' }, { status: 400 })
  }
  if (!ROLE_LABELS[role]) {
    return Response.json({ error: `Role must be one of: ${Object.keys(ROLE_LABELS).join(', ')}` }, { status: 400 })
  }

  const siteUrl = getSiteUrl()
  const logo = logoSrc()

  let userId = null
  let inviteUrl = null
  let portalLink = false

  const { data, error } = await adminSupabase.auth.admin.generateLink({
    type: 'invite',
    email,
    options: {
      redirectTo: `${siteUrl}/set-password`,
      data: { full_name, role },
    },
  })

  if (error) {
    // User already exists — look them up and generate a recovery link instead
    if (error.message?.includes('already been registered') || error.message?.includes('already exists')) {
      let existing
      try {
        existing = await findAuthUserByEmail(adminSupabase, email)
      } catch (e) {
        return Response.json({ error: e.message }, { status: 500 })
      }
      if (!existing) return Response.json({ error: error.message }, { status: 400 })
      userId = existing.id
      // Re-inviting an existing Owner would change their role: never the last Owner.
      const ownerErr = await ownerChangeError(adminSupabase, auth, userId, role)
      if (ownerErr) return guardResponse(ownerErr)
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

  // The signup trigger always creates the profile as 'subcontractor' (migration 029);
  // the staff role is set here, so a failure must not be ignored.
  const { error: profileErr } = await adminSupabase.from('profiles').upsert({
    id: userId,
    full_name: full_name || null,
    role,
    phone: phone || null,
  }, { onConflict: 'id' })
  if (profileErr) {
    return Response.json({ error: `Account created but the role could not be set: ${profileErr.message}` }, { status: 500 })
  }
  const roleLabel = ROLE_LABELS[role] || role
  const firstName = full_name ? full_name.split(' ')[0] : 'there'

  const { error: emailError } = await resend.emails.send({
    from: process.env.EMAIL_FROM || 'NV Construction <onboarding@resend.dev>',
    to: email,
    subject: "You've been invited to NV Construction",
    html: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0a0a0a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0a0a0a;padding:40px 20px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#141414;border:1px solid #222;border-radius:16px;overflow:hidden;">

        <!-- Header -->
        <tr>
          <td style="background:#141414;border-bottom:1px solid #222;padding:28px 40px;text-align:center;">
            ${logo ? `<img src="${logo}" alt="NV Construction" width="60" height="60" style="object-fit:contain;margin-bottom:12px;display:block;margin-left:auto;margin-right:auto;" />` : ''}
            <p style="margin:0;font-size:11px;font-weight:600;letter-spacing:4px;color:#555;text-transform:uppercase;">NV Construction</p>
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="padding:40px;">
            <h1 style="margin:0 0 8px;font-size:22px;font-weight:800;color:#f1f1f1;">Hey ${firstName}, you're invited</h1>
            <p style="margin:0 0 24px;font-size:14px;color:#888;line-height:1.6;">
              You've been added to the NV Construction project management platform as a <strong style="color:#e8590c;">${roleLabel}</strong>. Click below to set your password and get started.
            </p>

            <!-- Button -->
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

            <table width="100%" cellpadding="0" cellspacing="0" style="background:#0f0f0f;border:1px solid #1e1e1e;border-radius:8px;padding:0;">
              <tr>
                <td style="padding:16px 20px;">
                  <p style="margin:0 0 4px;font-size:11px;font-weight:700;letter-spacing:2px;color:#555;text-transform:uppercase;">Your access</p>
                  <p style="margin:0;font-size:14px;color:#f1f1f1;">${roleLabel} · ${email}</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="border-top:1px solid #1e1e1e;padding:20px 40px;text-align:center;">
            <p style="margin:0;font-size:12px;color:#444;">This invite was sent by NV Construction management. If you weren't expecting this, you can ignore it.</p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`,
  })

  // The link is a login credential: only ever handed back to an Owner.
  return Response.json({ ok: true, emailError: emailError?.message || null, ...(isPrincipal(auth.role) ? { inviteUrl } : {}) })
}

export async function PATCH(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error
  if (!isPrincipal(auth.role)) return OWNER_ONLY()
  try {
  const { user_id, email, full_name, role } = await request.json()
  if (!user_id || !email) return Response.json({ error: 'user_id and email required' }, { status: 400 })
  // Changing an Owner's login email: Owner callers only (checked above); role is unchanged.
  const { data: target, error: targetErr } = await adminSupabase.from('profiles').select('role').eq('id', user_id).maybeSingle()
  if (targetErr) return Response.json({ error: targetErr.message }, { status: 500 })
  if (target?.role === 'principal' && !isPrincipal(auth.role)) return OWNER_ONLY()

  const { error } = await adminSupabase.auth.admin.updateUserById(user_id, { email })
  if (error) return Response.json({ error: error.message }, { status: 400 })

  const siteUrl = getSiteUrl()
  const logo = logoSrc()
  const roleLabel = ROLE_LABELS[role] || role
  const firstName = full_name ? full_name.split(' ')[0] : 'there'

  // prompt151: portal link good for 30 days; old Supabase recovery link if it can't be issued.
  let resetUrl = null
  const issued = await issuePasswordLink(adminSupabase, { userId: user_id, purpose: 'reset', createdBy: auth.userId })
  if (issued.ok) {
    resetUrl = issued.url
  } else {
    const { data: linkData } = await adminSupabase.auth.admin.generateLink({
      type: 'recovery',
      email,
      options: { redirectTo: `${siteUrl}/set-password` },
    })
    resetUrl = linkData?.properties?.action_link
  }

  let emailError = null
  try {
    const { error: sendErr } = await resend.emails.send({
    from: process.env.EMAIL_FROM || 'NV Construction <onboarding@resend.dev>',
    to: email,
    subject: 'Your NV Construction login email has been updated',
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
            <h1 style="margin:0 0 8px;font-size:22px;font-weight:800;color:#f1f1f1;">Hey ${firstName}, your email was updated</h1>
            <p style="margin:0 0 24px;font-size:14px;color:#888;line-height:1.6;">Your login email has been changed to <strong style="color:#f1f1f1;">${email}</strong>. Click below to set a new password and continue as <strong style="color:#e8590c;">${roleLabel}</strong>.</p>
            <table cellpadding="0" cellspacing="0" style="margin:0 0 32px;">
              <tr>
                <td style="background:#e8590c;border-radius:8px;">
                  <a href="${resetUrl}" style="display:inline-block;padding:14px 32px;font-size:14px;font-weight:700;color:#fff;text-decoration:none;letter-spacing:1px;text-transform:uppercase;">Set New Password</a>
                </td>
              </tr>
            </table>
            <p style="margin:0 0 8px;font-size:13px;color:#555;">Or copy this link:</p>
            <p style="margin:0;font-size:12px;color:#444;word-break:break-all;">${resetUrl}</p>
          </td>
        </tr>
        <tr>
          <td style="border-top:1px solid #1e1e1e;padding:20px 40px;text-align:center;">
            <p style="margin:0;font-size:12px;color:#444;">If you didn't expect this change, contact your project manager immediately.</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
    })
    if (sendErr) emailError = sendErr.message
  } catch (e) {
    emailError = e.message
  }

  return Response.json({ ok: true, emailError: emailError || null, ...(isPrincipal(auth.role) ? { resetUrl } : {}) })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}

export async function DELETE(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error
  if (!isPrincipal(auth.role)) return OWNER_ONLY()
  try {
    const { user_id } = await request.json()
    if (!user_id) return Response.json({ error: 'user_id required' }, { status: 400 })
    if (user_id === auth.userId) return Response.json({ error: "You can't remove your own account." }, { status: 409 })
    const ownerErr = await ownerChangeError(adminSupabase, auth, user_id, null)
    if (ownerErr) return guardResponse(ownerErr)

    // Remove job assignments
    await adminSupabase.from('pm_job_assignments').delete().eq('user_id', user_id)
    // Null out all FK references so historical records are preserved
    await adminSupabase.from('direct_costs').update({ submitted_by: null }).eq('submitted_by', user_id)
    await adminSupabase.from('job_photos').update({ super_id: null }).eq('super_id', user_id)
    await adminSupabase.from('job_documents').update({ uploaded_by: null }).eq('uploaded_by', user_id)
    await adminSupabase.from('daily_reports').update({ super_id: null }).eq('super_id', user_id)
    await adminSupabase.from('rfis').update({ super_id: null }).eq('super_id', user_id)
    await adminSupabase.from('deliveries').update({ super_id: null }).eq('super_id', user_id)
    await adminSupabase.from('milestones').update({ created_by: null }).eq('created_by', user_id)
    await adminSupabase.from('punch_list').update({ created_by: null }).eq('created_by', user_id)
    // Unassign tools and vehicles — these FK to profiles.id and block profile deletion
    await adminSupabase.from('tools').update({ assigned_to: null }).eq('assigned_to', user_id)
    await adminSupabase.from('vehicles').update({ assigned_to: null }).eq('assigned_to', user_id)
    const { error: profileErr } = await adminSupabase.from('profiles').delete().eq('id', user_id)
    if (profileErr) return Response.json({ error: 'Could not delete profile: ' + profileErr.message }, { status: 500 })

    const { error } = await adminSupabase.auth.admin.deleteUser(user_id)
    if (error) return Response.json({ error: error.message }, { status: 400 })

    return Response.json({ ok: true })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}
