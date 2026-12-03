'use client'
import React from 'react'
import { MEETING_TRANSCRIPT_MAX, formatDuePill, dueFlagText } from '../../lib/meeting-parse'

export default function MeetingsTab({
  s,
  meetings,
  showNewMeeting, setShowNewMeeting,
  meetingForm, setMeetingForm,
  meetingTranscript, setMeetingTranscript,
  parsedMeeting, setParsedMeeting,
  parsingMeeting,
  savingMeeting,
  expandedMeetingId, setExpandedMeetingId,
  meetingMsg,
  parseMeetingTranscript,
  saveMeeting,
  toggleActionItem,
  deleteMeeting,
  addContactFromMeeting,
}) {
  const fmtDate = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <div>
          <p style={s.cardTitle}>Meeting Minutes</p>
          <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', margin: 0 }}>Paste Plaud transcripts to extract action items, decisions, and contacts.</p>
        </div>
        {!showNewMeeting && (
          <button style={s.btnSmallOrange} onClick={() => { setShowNewMeeting(true); setParsedMeeting(null); setMeetingTranscript('') }}>+ New Meeting</button>
        )}
      </div>

      {meetingMsg && (
        <div style={{ padding: '10px 14px', borderRadius: '8px', marginBottom: '1rem', fontSize: '14px', background: meetingMsg.ok ? 'var(--nv-green-bg)' : 'var(--nv-red-bg)', color: meetingMsg.ok ? 'var(--nv-green)' : 'var(--nv-red)', border: meetingMsg.ok ? '1px solid var(--nv-green-border)' : '1px solid var(--nv-red-border)' }}>
          {meetingMsg.text}
        </div>
      )}

      {showNewMeeting && (
        <div style={s.card}>
          <p style={{ ...s.cardTitle, marginBottom: '1rem' }}>New Meeting</p>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '1rem' }}>
            <div>
              <label style={s.label}>Date</label>
              <input type="date" style={s.input} value={meetingForm.meeting_date}
                onChange={e => setMeetingForm(f => ({ ...f, meeting_date: e.target.value }))} />
            </div>
            <div>
              <label style={s.label}>Meeting Title</label>
              <input type="text" style={s.input} placeholder="e.g. Owner Design Meeting" value={meetingForm.title}
                onChange={e => setMeetingForm(f => ({ ...f, title: e.target.value }))} />
            </div>
            <div>
              <label style={s.label}>Attendees</label>
              <input type="text" style={s.input} placeholder="Names, comma-separated" value={meetingForm.attendees}
                onChange={e => setMeetingForm(f => ({ ...f, attendees: e.target.value }))} />
            </div>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={s.label}>Plaud Transcript / Meeting Notes</label>
            <textarea style={{ ...s.textarea, minHeight: '200px', fontFamily: 'monospace', fontSize: '14px' }}
              placeholder="Paste your Plaud meeting minutes or notes here..."
              value={meetingTranscript}
              onChange={e => setMeetingTranscript(e.target.value)} />
            <p style={{ fontSize: '13px', color: meetingTranscript.length > MEETING_TRANSCRIPT_MAX ? 'var(--nv-red)' : 'var(--nv-text-secondary)', margin: '4px 0 0' }}>
              {meetingTranscript.length.toLocaleString()} / {MEETING_TRANSCRIPT_MAX.toLocaleString()} characters
              {meetingTranscript.length > MEETING_TRANSCRIPT_MAX && ' — too long for AI parsing; split it into parts'}
            </p>
          </div>

          <div style={{ display: 'flex', gap: '8px', marginBottom: parsedMeeting ? '1.5rem' : 0 }}>
            {meetingTranscript.trim().length >= 20 && !parsedMeeting && (
              <button style={s.btn} onClick={parseMeetingTranscript} disabled={parsingMeeting}>
                {parsingMeeting ? 'Parsing…' : '✦ Parse with AI'}
              </button>
            )}
            <button style={s.btnGray} onClick={() => { setShowNewMeeting(false); setParsedMeeting(null); setMeetingTranscript('') }}>Cancel</button>
          </div>

          {parsedMeeting && (
            <div style={{ borderTop: '1px solid var(--nv-border)', paddingTop: '1.5rem' }}>
              <p style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-orange-text)', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '1.25rem' }}>
                ✦ AI Extraction — Review Before Saving
              </p>

              {parsedMeeting.topics && parsedMeeting.topics.length > 0 && (
                <div style={{ marginBottom: '1.25rem' }}>
                  <p style={s.label}>Topics Discussed</p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {parsedMeeting.topics.map((t, i) => (
                      <span key={i} style={{ padding: '3px 10px', borderRadius: '99px', background: '#faf5ff', color: '#7e22ce', border: '1px solid #e9d5ff', fontSize: '14px' }}>{t}</span>
                    ))}
                  </div>
                </div>
              )}

              {parsedMeeting.action_items && parsedMeeting.action_items.length > 0 && (
                <div style={{ marginBottom: '1.25rem' }}>
                  <p style={s.label}>Action Items ({parsedMeeting.action_items.length})</p>
                  {parsedMeeting.action_items.map((a, i) => (
                    <div key={i} style={{ ...s.inlineForm, marginBottom: '8px' }}>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
                        <div style={{ flex: 1 }}>
                          <input type="text" style={{ ...s.input, marginBottom: '6px' }} value={a.description}
                            onChange={e => setParsedMeeting(p => ({ ...p, action_items: p.action_items.map((x, j) => j === i ? { ...x, description: e.target.value } : x) }))} />
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <input type="text" style={{ ...s.input, flex: 1 }} placeholder="Assigned to" value={a.assigned_to || ''}
                              onChange={e => setParsedMeeting(p => ({ ...p, action_items: p.action_items.map((x, j) => j === i ? { ...x, assigned_to: e.target.value } : x) }))} />
                            <input type="date" style={{ ...s.input, width: '150px' }} value={a.due_date || ''}
                              onChange={e => setParsedMeeting(p => ({ ...p, action_items: p.action_items.map((x, j) => j === i ? { ...x, due_date: e.target.value, due_date_flag: null } : x) }))} />
                          </div>
                          {a.due_date_flag && <p style={{ margin: '4px 0 0', fontSize: '14px', color: 'var(--nv-yellow)' }}>⚠ {dueFlagText(a)}</p>}
                        </div>
                        <button style={s.btnSmallRed} onClick={() => setParsedMeeting(p => ({ ...p, action_items: p.action_items.filter((_, j) => j !== i) }))}>&#x2715;</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {parsedMeeting.decisions && parsedMeeting.decisions.length > 0 && (
                <div style={{ marginBottom: '1.25rem' }}>
                  <p style={s.label}>Decisions Made ({parsedMeeting.decisions.length})</p>
                  {parsedMeeting.decisions.map((d, i) => (
                    <div key={i} style={{ ...s.inlineForm, marginBottom: '8px', display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input type="text" style={{ ...s.input, flex: 1 }} value={d.description}
                        onChange={e => setParsedMeeting(p => ({ ...p, decisions: p.decisions.map((x, j) => j === i ? { ...x, description: e.target.value } : x) }))} />
                      <button style={s.btnSmallRed} onClick={() => setParsedMeeting(p => ({ ...p, decisions: p.decisions.filter((_, j) => j !== i) }))}>&#x2715;</button>
                    </div>
                  ))}
                </div>
              )}

              {parsedMeeting.contacts && parsedMeeting.contacts.length > 0 && (
                <div style={{ marginBottom: '1.25rem' }}>
                  <p style={s.label}>Contacts Mentioned</p>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    {parsedMeeting.contacts.map((c, i) => (
                      <div key={i} style={{ ...s.inlineForm, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <p style={{ margin: '0 0 2px', fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>{c.name}</p>
                          {c.company && <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-tertiary)' }}>{c.company}</p>}
                          {c.role && <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-blue)' }}>{c.role}</p>}
                        </div>
                        <button style={s.btnSmallOrange}
                          onClick={() => addContactFromMeeting({ name: c.name, company: c.company || '', role: c.role || '', phone: c.phone || '', email: c.email || '', notes: '' })}>
                          + Add
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button style={s.btn} onClick={saveMeeting} disabled={savingMeeting}>
                {savingMeeting ? 'Saving…' : 'Save Meeting'}
              </button>
            </div>
          )}

          {!parsedMeeting && meetingTranscript.trim().length === 0 && (
            <div style={{ marginTop: '1rem' }}>
              <button style={s.btn} onClick={saveMeeting} disabled={savingMeeting}>
                {savingMeeting ? 'Saving…' : 'Save Meeting (no transcript)'}
              </button>
            </div>
          )}
        </div>
      )}

      {meetings.length > 0 && (
        <div>
          {meetings.map(m => {
            const openItems = m.meeting_action_items ? m.meeting_action_items.filter(a => a.status === 'open') : []
            const isExpanded = expandedMeetingId === m.id
            return (
              <div className="nv-row" key={m.id} style={s.contractRow}>
                <div style={{ ...s.contractRowHeader, cursor: 'pointer' }} onClick={() => setExpandedMeetingId(isExpanded ? null : m.id)}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <span style={{ fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{m.title || 'Meeting'}</span>
                    <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{fmtDate(m.meeting_date)}</span>
                    {openItems.length > 0 && (
                      <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '13px', fontWeight: '700', background: '#fff7ed', color: 'var(--nv-orange-text)', border: '1px solid #fdba74' }}>{openItems.length} open</span>
                    )}
                    {m.meeting_action_items && m.meeting_action_items.length > 0 && openItems.length === 0 && (
                      <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '13px', fontWeight: '700', background: 'var(--nv-green-bg)', color: 'var(--nv-green)', border: '1px solid var(--nv-green-border)' }}>all done</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {m.attendees && <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{m.attendees}</span>}
                    <span style={{ color: 'var(--nv-text-secondary)', fontSize: '18px' }}>{isExpanded ? '▲' : '▼'}</span>
                  </div>
                </div>

                {isExpanded && (
                  <div style={s.contractRowExpanded}>
                    {m.meeting_action_items && m.meeting_action_items.length > 0 && (
                      <div style={{ marginBottom: '1.25rem' }}>
                        <p style={s.label}>Action Items</p>
                        {m.meeting_action_items.map(a => (
                          <div key={a.id} style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '10px 0', borderBottom: '1px solid var(--nv-border-dim)' }}>
                            <button
                              onClick={() => toggleActionItem(a.id, a.status)}
                              style={{ width: '20px', height: '20px', borderRadius: '4px', border: '2px solid', flexShrink: 0, marginTop: '2px', cursor: 'pointer', background: a.status === 'done' ? 'var(--nv-green-border)' : 'transparent', borderColor: a.status === 'done' ? 'var(--nv-green)' : 'var(--nv-border-strong)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--nv-green)', fontSize: '14px', fontWeight: '700' }}>
                              {a.status === 'done' ? '✓' : ''}
                            </button>
                            <div style={{ flex: 1 }}>
                              <p style={{ margin: '0 0 3px', fontSize: '14px', color: a.status === 'done' ? 'var(--nv-text-secondary)' : 'var(--nv-text-primary)', textDecoration: a.status === 'done' ? 'line-through' : 'none' }}>{a.description}</p>
                              <div style={{ display: 'flex', gap: '12px' }}>
                                {a.assigned_to && <span style={{ fontSize: '14px', color: 'var(--nv-blue)' }}>→ {a.assigned_to}</span>}
                                {a.due_date && <span style={{ fontSize: '14px', color: 'var(--nv-text-tertiary)' }}>Due {formatDuePill(a.due_date)}</span>}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {m.meeting_decisions && m.meeting_decisions.length > 0 && (
                      <div style={{ marginBottom: '1.25rem' }}>
                        <p style={s.label}>Decisions</p>
                        {m.meeting_decisions.map(d => (
                          <div key={d.id} style={{ display: 'flex', gap: '10px', padding: '8px 0', borderBottom: '1px solid var(--nv-border-dim)', alignItems: 'flex-start' }}>
                            <span style={{ color: 'var(--nv-orange-text)', fontSize: '14px', flexShrink: 0 }}>&#x25c6;</span>
                            <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-tertiary)', lineHeight: '1.5' }}>{d.description}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {m.raw_transcript && (
                      <details style={{ marginBottom: '1rem' }}>
                        <summary style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', cursor: 'pointer', userSelect: 'none' }}>View original transcript</summary>
                        <pre style={{ marginTop: '8px', padding: '12px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-dim)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: '1.6', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: '300px', overflowY: 'auto' }}>{m.raw_transcript}</pre>
                      </details>
                    )}

                    <button style={s.btnSmallRed} onClick={() => deleteMeeting(m.id)}>Delete Meeting</button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {meetings.length === 0 && !showNewMeeting && (
        <div style={{ ...s.card, textAlign: 'center', padding: '3rem' }}>
          <p style={{ color: 'var(--nv-text-secondary)', margin: '0 0 1rem' }}>No meetings logged yet.</p>
          <button style={s.btnSmallOrange} onClick={() => setShowNewMeeting(true)}>+ Log First Meeting</button>
        </div>
      )}
    </>
  )
}
