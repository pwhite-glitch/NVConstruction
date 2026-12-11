'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import { isPartner } from '../../lib/partners'
import BotAccessPanel from '../admin/BotAccessPanel'

// Prompt 145: hidden page for Bot API keys. Nothing in the portal links here.
// Gate is the partner id list only (lib/partners.js), never a role: anyone else signed in
// sees a plain 404 and the panel (and /api/admin/bot-keys) is never touched. The API
// checks the same list on the server and answers 404 too.

const st = {
  loading: { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--nv-page)', color: 'var(--nv-text-secondary)', fontFamily: 'var(--nv-font)', fontSize: '14px' },
  notFound: { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--nv-page)', color: 'var(--nv-text-primary)', fontFamily: 'var(--nv-font)' },
  code: { margin: '0 20px 0 0', padding: '0 23px 0 0', fontSize: '24px', fontWeight: '500', lineHeight: '49px', borderRight: '1px solid var(--nv-border)' },
  msg: { margin: 0, fontSize: '14px', fontWeight: '400', lineHeight: '49px' },
  page: { minHeight: '100vh', background: 'var(--nv-page)', fontFamily: 'var(--nv-font)' },
  wrap: { maxWidth: '960px', margin: '0 auto', padding: '24px 20px 48px' },
  top: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', marginBottom: '24px' },
  logo: { height: '40px', width: 'auto', display: 'block' },
  back: { color: 'var(--nv-orange-text)', fontSize: '14px', fontWeight: '600', textDecoration: 'none' },
}

function NotFoundView() {
  return (
    <div style={st.notFound}>
      <h1 style={st.code}>404</h1>
      <h2 style={st.msg}>This page could not be found.</h2>
    </div>
  )
}

export default function HiddenBotAccessPage() {
  const router = useRouter()
  const [userId, setUserId] = useState(undefined) // undefined while checking, then the signed-in id

  useEffect(() => {
    let alive = true
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!alive) return
      if (!session) { router.push('/login'); return }
      setUserId(session.user.id)
    })
    return () => { alive = false }
  }, [router])

  if (userId === undefined) return <div style={st.loading}>Loading...</div>
  if (!isPartner(userId)) return <NotFoundView />
  return (
    <div style={st.page}>
      <div style={st.wrap}>
        <div style={st.top}>
          <img src="/logo.png" alt="NV Construction" style={st.logo} />
          <a href="/" style={st.back}>Back to portal</a>
        </div>
        <BotAccessPanel />
      </div>
    </div>
  )
}
