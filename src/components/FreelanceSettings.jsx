import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import SegmentedControl from './SegmentedControl'
import Picker from './Picker'
import { getThemePref, setThemePref } from '../utils/theme'
import { changeOwnPassword } from '../utils/freelance'
import { isPushAvailable, isPushEnabled, enablePushNotifications, disablePushNotifications } from '../utils/pushNotifications'

// Impostazioni del Freelance: nome, lingua, aspetto dell'app, notifiche e password. Nome e lingua si salvano sul proprio
// profilo (le regole lasciano a ognuno aggiornare il proprio, senza toccare ruolo e squadra); il tema resta sul
// dispositivo; la password passa da Firebase Auth e chiede quella attuale.
const LANGUAGES = [['it', 'languageItalian'], ['en', 'languageEnglish'], ['pt', 'languagePortuguese'], ['ar', 'languageArabic'], ['de', 'languageGerman']]
const groupLabel = { margin: '0 0 8px 2px', fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--c-ink3)' }
const card = { background: 'var(--c-surface)', border: '1px solid var(--c-line)', borderRadius: 16, padding: 14 }
const fieldLabel = { display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--c-ink2)', marginBottom: 6 }
const message = ok => ({ margin: '10px 0 0', fontSize: 13, fontWeight: 700, lineHeight: 1.45, color: ok ? 'var(--c-green, #16a34a)' : '#dc2626' })

function Group({ title, children }) {
  return (
    <section style={{ marginBottom: 20 }}>
      <h2 style={groupLabel}>{title}</h2>
      <div style={card}>{children}</div>
    </section>
  )
}

export default function FreelanceSettings({ onNameSaved }) {
  const { t } = useTranslation()
  const { profile, user, updateProfileData } = useAuth()

  const [name, setName] = useState(profile?.name || '')
  const [nameState, setNameState] = useState('') // '' | 'saving' | 'ok' | 'error'
  const nameChanged = name.trim() !== '' && name.trim() !== (profile?.name || '')
  const saveName = async e => {
    e.preventDefault()
    if (!nameChanged) return
    setNameState('saving')
    try {
      await updateProfileData({ name: name.trim() })
      onNameSaved?.(name.trim())
      setNameState('ok')
    } catch { setNameState('error') }
  }

  const [langError, setLangError] = useState(false)
  const selectLanguage = async language => {
    setLangError(false)
    try { await updateProfileData({ language }) } catch { setLangError(true) }
  }

  const [theme, setTheme] = useState(getThemePref)

  // Notifiche: null finché non si sa se il dispositivo le supporta (su iPhone serve l'app aggiunta alla Home)
  const [pushSupported, setPushSupported] = useState(null)
  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushBusy, setPushBusy] = useState(false)
  const [pushError, setPushError] = useState('')
  useEffect(() => {
    let live = true
    isPushAvailable().then(v => { if (live) setPushSupported(v) })
    setPushEnabled(isPushEnabled())
    return () => { live = false }
  }, [])
  const togglePush = async () => {
    setPushError(''); setPushBusy(true)
    try {
      if (pushEnabled) { await disablePushNotifications(); setPushEnabled(false) }
      else if (await enablePushNotifications()) setPushEnabled(true)
      else setPushError(t('profile.pushPermissionDenied'))
    } catch { setPushError(t('profile.pushGenericError')) } finally { setPushBusy(false) }
  }

  const [pwd, setPwd] = useState({ current: '', next: '', confirm: '' })
  const [pwdBusy, setPwdBusy] = useState(false)
  const [pwdResult, setPwdResult] = useState(null) // { ok, text }
  const setField = key => e => { setPwd(p => ({ ...p, [key]: e.target.value })); setPwdResult(null) }
  const changePassword = async e => {
    e.preventDefault()
    if (!pwd.current) return setPwdResult({ ok: false, text: t('profile.errorCurrentPassword') })
    if (pwd.next.length < 6) return setPwdResult({ ok: false, text: t('profile.errorPasswordLength') })
    if (pwd.next !== pwd.confirm) return setPwdResult({ ok: false, text: t('profile.errorPasswordMismatch') })
    setPwdBusy(true)
    const r = await changeOwnPassword(pwd.current, pwd.next)
    setPwdBusy(false)
    if (!r.ok) return setPwdResult({ ok: false, text: t(r.code === 'wrong-password' ? 'profile.errorWrongPassword' : 'profile.errorGeneric') })
    setPwd({ current: '', next: '', confirm: '' })
    setPwdResult({ ok: true, text: t('profile.passwordChanged') })
  }

  return (
    <div>
      <Group title={t('freelance.settingsProfile')}>
        <form onSubmit={saveName}>
          <label htmlFor="fl-name" style={fieldLabel}>{t('freelance.settingsName')}</label>
          <input id="fl-name" value={name} maxLength={80} autoComplete="name" onChange={e => { setName(e.target.value); setNameState('') }} style={{ width: '100%' }} />
          <button type="submit" className="btn btn-primary btn-full" disabled={!nameChanged || nameState === 'saving'} style={{ marginTop: 10, minHeight: 46, opacity: !nameChanged || nameState === 'saving' ? 0.45 : 1 }}>
            {t('freelance.settingsSave')}
          </button>
          {nameState === 'ok' && <p role="status" style={message(true)}>✓ {t('freelance.settingsSaved')}</p>}
          {nameState === 'error' && <p role="alert" style={message(false)}>{t('freelance.settingsSaveError')}</p>}
        </form>
        {user?.email && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--c-line)' }}>
            <span style={fieldLabel}>{t('freelance.settingsEmail')}</span>
            <span style={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{user.email}</span>
          </div>
        )}
      </Group>

      <Group title={t('profile.sectionLanguage')}>
        <Picker options={LANGUAGES.map(([value, key]) => ({ value, label: t(`profile.${key}`) }))} value={profile?.language || 'it'} onChange={selectLanguage} ariaLabel={t('profile.sectionLanguage')} />
        {langError && <p role="alert" style={message(false)}>{t('freelance.settingsSaveError')}</p>}
      </Group>

      <Group title={t('profile.sectionAppearance')}>
        <SegmentedControl options={[{ value: 'light', label: t('profile.themeLight') }, { value: 'dark', label: t('profile.themeDark') }, { value: 'auto', label: t('profile.themeAuto') }]}
          value={theme} onChange={v => { setTheme(v); setThemePref(v) }} />
      </Group>

      <Group title={t('profile.sectionNotifications')}>
        {pushSupported === false ? (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--c-ink2)', lineHeight: 1.5 }}>{t('profile.pushUnavailableHint')}</p>
        ) : (
          <>
            <button type="button" role="switch" aria-checked={pushEnabled} onClick={togglePush} disabled={pushBusy || pushSupported === null} className="btn-no-anim"
              style={{ width: '100%', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, background: 'transparent', color: 'var(--c-ink)', textAlign: 'start', padding: 0, opacity: pushBusy ? 0.6 : 1 }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>{t('profile.pushToggleLabel')}</span>
              <span aria-hidden="true" style={{ flexShrink: 0, width: 46, height: 28, borderRadius: 14, padding: 3, display: 'flex', justifyContent: pushEnabled ? 'flex-end' : 'flex-start', background: pushEnabled ? '#16a34a' : 'var(--c-fill2)', transition: 'background .2s' }}>
                <span style={{ width: 22, height: 22, borderRadius: 11, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.3)' }} />
              </span>
            </button>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--c-ink2)', lineHeight: 1.45 }}>{t('freelance.settingsPushHint')}</p>
            {pushError && <p role="alert" style={message(false)}>{pushError}</p>}
          </>
        )}
      </Group>

      <Group title={t('profile.sectionSecurity')}>
        <form onSubmit={changePassword}>
          {/* Aiuta il portachiavi a capire di quale accesso si sta cambiando la password */}
          <input type="email" autoComplete="username" value={user?.email || ''} readOnly hidden />
          {[['current', 'profile.currentPassword', 'current-password', '••••••••'], ['next', 'profile.newPassword', 'new-password', t('profile.newPasswordPlaceholder')], ['confirm', 'profile.confirmPassword', 'new-password', t('profile.confirmPasswordPlaceholder')]].map(([key, text, auto, placeholder]) => (
            <div key={key} style={{ marginBottom: 10 }}>
              <label htmlFor={`fl-pwd-${key}`} style={fieldLabel}>{t(text)}</label>
              <input id={`fl-pwd-${key}`} type="password" autoComplete={auto} placeholder={placeholder} value={pwd[key]} onChange={setField(key)} style={{ width: '100%' }} />
            </div>
          ))}
          <button type="submit" className="btn btn-primary btn-full" disabled={pwdBusy || !pwd.current || !pwd.next || !pwd.confirm} style={{ marginTop: 4, minHeight: 46, opacity: pwdBusy || !pwd.current || !pwd.next || !pwd.confirm ? 0.45 : 1 }}>
            {pwdBusy ? t('profile.changingPassword') : t('profile.changePassword')}
          </button>
          {pwdResult && <p role={pwdResult.ok ? 'status' : 'alert'} style={message(pwdResult.ok)}>{pwdResult.ok ? '✓ ' : ''}{pwdResult.text}</p>}
        </form>
      </Group>
    </div>
  )
}
