import { createContext, useContext, useEffect, useState, useRef } from 'react'
import { auth, db } from '../firebase'
import {
  signInWithEmailAndPassword, signInWithCustomToken, signOut, onAuthStateChanged
} from 'firebase/auth'
import { doc, getDoc, updateDoc, collection, query, where, getDocs, onSnapshot } from 'firebase/firestore'
import i18n from '../i18n'
import { releasePushToken } from '../utils/pushNotifications'
import { isTeamOwner } from '../utils/teamOwner'

export const AuthContext = createContext(null)

// Converte username → email interna fittizia usata da Firebase Auth
export function usernameToEmail(username) {
  return `${username.toLowerCase().replace(/\s+/g, '.').replace(/[^a-z0-9.]/g, '')}@theservice.internal`
}

export function AuthProvider({ children }) {
  const [user, setUser]             = useState(null)
  const [profile, setProfile]       = useState(null)
  const [team, setTeam]             = useState(null)
  const [loading, setLoading]       = useState(true)
  const [loginName, setLoginName]   = useState('')   // nome da mostrare nell'overlay
  // true dal primissimo render: la schermata di benvenuto deve coprire TUTTO
  // fin dal caricamento, non apparire dopo (altrimenti si vede per un attimo
  // il contenuto vero — bottoni, tab bar — caricarsi sotto). Si toglie subito
  // (bypassando l'animazione, vedi ramo "else" sotto) se scopriamo che non
  // c'è nessun utente collegato: in quel caso non c'è nulla da mostrare e non
  // ha senso far aspettare chi arriva sul login.
  const [showOverlay, setShowOverlay] = useState(true)
  // Signup in corso: tra la creazione dell'utente Auth e la scrittura del
  // profilo su Firestore c'è una finestra in cui "utente sì, profilo no" —
  // senza questo flag App mostrerebbe PendingApproval("unknown") per errore.
  const [signupInProgress, setSignupInProgress] = useState(false)
  // Rivelazione "cerchio che cresce" mostrata alla fine del percorso guidato
  // di benvenuto — vedi OnboardingReveal.jsx. Vive qui (non in Welcome.jsx)
  // perché il componente che la disegna deve restare montato ANCHE dopo che
  // Welcome viene smontato dal cambio di rotta verso la Dashboard.
  const [onboardingReveal, setOnboardingReveal] = useState(false)
  // Modalità "ghost" del super admin: gestisce un'altra azienda come se fosse
  // il suo team. Persistita in sessionStorage per sopravvivere ai refresh.
  const [ghostTeamId, setGhostTeamId] = useState(() => sessionStorage.getItem('__ghostTeam') || null)
  // Evita che l'auto-ingresso (sotto) riprenda subito dopo che il super admin
  // ha esplicitamente premuto "Esci" dalla modalità ghost per tornare a
  // scegliere — altrimenti con una sola azienda in tutto il sistema il
  // bottone "Esci" non porterebbe mai da nessuna parte.
  const hasExitedGhostRef = useRef(false)
  const coldStartHandled = useRef(false)
  // Accesso manuale in corso (vedi login): l'animazione col logo parte solo quando Firebase conferma le credenziali
  const manualLoginRef = useRef(false)

  useEffect(() => {
    let unsubProfile = null
    const unsubAuth = onAuthStateChanged(auth, firebaseUser => {
      // Mostra l'overlay "flap" solo alla PRIMA apertura dell'app (avvio a freddo
      // con sessione già salvata). Il login manuale lo attiva da login().
      const isColdStart = !coldStartHandled.current
      coldStartHandled.current = true

      if (unsubProfile) { unsubProfile(); unsubProfile = null }

      if (firebaseUser) {
        setUser(firebaseUser)
        // Credenziali giuste: l'overlay copre subito la pagina, insieme al cambio di utente (niente flash della Dashboard)
        if (manualLoginRef.current) setShowOverlay(true)
        if (isColdStart) {
          setLoginName(firebaseUser.displayName?.split(' ')[0] || '')
          setShowOverlay(true)
        }
        // Listener realtime sul profilo (non getDoc una tantum): durante il
        // signup il profilo viene scritto DOPO che l'auth è già cambiata —
        // col listener lo si aggancia appena appare invece di restare
        // bloccati su "profilo mancante". In più le modifiche al profilo
        // (es. approvazione da parte dell'admin) arrivano live.
        unsubProfile = onSnapshot(doc(db, 'profiles', firebaseUser.uid), snap => {
          if (snap.exists()) {
            const profileData = snap.data()
            setProfile(profileData)
            if (profileData.name) setLoginName(profileData.name.split(' ')[0])
          } else {
            setProfile(null)
          }
          setLoading(false)
        }, () => {
          setProfile(null)
          setLoading(false)
        })
      } else {
        setUser(null)
        setProfile(null)
        setTeam(null)
        setGhostTeamId(null)
        hasExitedGhostRef.current = false
        sessionStorage.removeItem('__ghostTeam')
        setLoading(false)
        // Nessun utente: niente da rivelare con la schermata di benvenuto
        // (che partiva già visibile di default, vedi sopra) — la togliamo
        // subito invece di far aspettare chi sta solo arrivando sul login.
        setShowOverlay(false)
      }
    })
    return () => { if (unsubProfile) unsubProfile(); unsubAuth() }
  }, [])

  // Team id effettivo: quello della modalità ghost (solo per super admin)
  // oppure quello del proprio profilo.
  const effectiveTeamId = (profile?.superAdmin && ghostTeamId) ? ghostTeamId : (profile?.teamId || null)

  // Il team si carica (e ricarica) in base al teamId effettivo — così la
  // modalità ghost cambia azienda senza toccare il resto del flusso.
  useEffect(() => {
    if (!effectiveTeamId) { setTeam(null); return }
    let cancelled = false
    getDoc(doc(db, 'teams', effectiveTeamId))
      .then(snap => { if (!cancelled) setTeam(snap.exists() ? { id: snap.id, ...snap.data() } : null) })
      .catch(() => { if (!cancelled) setTeam(null) })
    return () => { cancelled = true }
  }, [effectiveTeamId])

  // Squadra senza creatore (creata prima che esistesse): il server lo assegna all'admin più vecchio, la prima
  // volta che un admin apre l'app. Non serve nessuna operazione a mano; si fa una volta sola per squadra.
  const ownerAskedRef = useRef(null)
  useEffect(() => {
    if (!user || !team?.id || team.createdByUid || profile?.role !== 'admin' || ownerAskedRef.current === team.id) return
    ownerAskedRef.current = team.id          // una volta per squadra (il super admin può entrare in più squadre)
    user.getIdToken().then(idToken => fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ action: 'user-ensure-owner', teamId: team.id }),
    })).then(r => r.ok ? r.json() : null).then(d => {
      if (d?.createdByUid) setTeam(prev => prev ? { ...prev, createdByUid: d.createdByUid } : prev)
    }).catch(() => { /* senza rete o in locale: nessun creatore per ora, tutti gli admin valgono come prima */ })
  }, [user, team, profile])

  const enterGhostTeam = (id) => {
    if (!profile?.superAdmin) return
    sessionStorage.setItem('__ghostTeam', id)
    setGhostTeamId(id)
  }
  const exitGhostTeam = () => {
    hasExitedGhostRef.current = true
    sessionStorage.removeItem('__ghostTeam')
    setGhostTeamId(null)
  }

  // Un super admin non deve mai passare dalla propria dashboard personale
  // prima di raggiungere l'azienda che vuole gestire: se in tutto il sistema
  // esiste una sola azienda, ci si entra in automatico (nessuna scelta reale
  // da fare); con più aziende resta a null e SuperAdmin mostra la lista.
  useEffect(() => {
    if (!profile?.superAdmin || ghostTeamId || hasExitedGhostRef.current) return
    let cancelled = false
    getDocs(collection(db, 'teams')).then(snap => {
      if (cancelled || snap.size !== 1) return
      const onlyId = snap.docs[0].id
      sessionStorage.setItem('__ghostTeam', onlyId)
      setGhostTeamId(onlyId)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [profile?.superAdmin, ghostTeamId])

  // Applica la lingua salvata nel profilo (default italiano se non impostata)
  useEffect(() => {
    i18n.changeLanguage(profile?.language || 'it')
  }, [profile?.language])

  const login = async (usernameOrEmail, password) => {
    const input = usernameOrEmail.trim()
    let result

    // L'overlay col logo NON parte qui: finché Firebase non conferma le credenziali resta la pagina di login,
    // con il loader sul bottone. Appena l'utente risulta collegato lo accende onAuthStateChanged (stesso istante
    // del cambio di utente, quindi la Dashboard monta già nascosta dietro l'overlay opaco).
    manualLoginRef.current = true
    try {
      if (input.includes('@')) {
        // Input è un'email — può essere l'email reale (admin) o l'internalEmail
        try {
          result = await signInWithEmailAndPassword(auth, input, password)
        } catch(e) {
          // Prova cercando l'email reale salvata nel profilo (worker con email opzionale)
          const q = query(collection(db, 'profiles'), where('email', '==', input.toLowerCase()))
          const snap = await getDocs(q)
          if (!snap.empty) {
            const p = snap.docs[0].data()
            result = await signInWithEmailAndPassword(auth, p.internalEmail, password)
          } else {
            throw e
          }
        }
      } else {
        // Input è username — genera email interna e prova
        const emailGuess = usernameToEmail(input)
        try {
          result = await signInWithEmailAndPassword(auth, emailGuess, password)
        } catch(e) {
          // Chi è passato all'email ha ancora il suo nome utente: lo verifica il server (la password
          // si controlla lì e l'email non esce mai) e restituisce un token di accesso.
          let viaServer = false
          try {
            const res = await fetch('/api/send-email', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'loginByUsername', username: input, password }),
            })
            if (res.ok) {
              const { token } = await res.json()
              result = await signInWithCustomToken(auth, token)
              viaServer = true
            }
          } catch { /* rete assente o server non raggiungibile: si prosegue col ripiego */ }
          if (!viaServer) {
            // Ripiego storico: cerca per username esatto in Firestore (gestisce edge case)
            let snap = null
            try {
              snap = await getDocs(query(collection(db, 'profiles'), where('username', '==', input.toLowerCase())))
            } catch { /* senza login Firestore non lascia leggere i profili: vale l'errore di accesso originale */ }
            if (snap && !snap.empty) {
              const p = snap.docs[0].data()
              result = await signInWithEmailAndPassword(auth, p.internalEmail, password)
            } else {
              throw e
            }
          }
        }
      }

      sessionStorage.setItem('__ap', password)
      // Ricava il nome da mostrare nell'overlay (prima parte del display name o username)
      const displayName = result.user.displayName || input.split('@')[0]
      setLoginName(displayName.split(' ')[0])
      setShowOverlay(true)
      manualLoginRef.current = false
      return result
    } catch (e) {
      manualLoginRef.current = false
      setShowOverlay(false)
      throw e
    }
  }

  const logout = async () => {
    sessionStorage.removeItem('__ap')
    // Il token push del dispositivo va tolto finché si è ancora autenticati
    // (serve il token di accesso per chiamare il server), altrimenti resta
    // intestato a chi esce — vedi releasePushToken.
    try { await releasePushToken() } catch {}
    return signOut(auth)
  }

  const updateProfileData = async (data) => {
    if (!user) return
    await updateDoc(doc(db, 'profiles', user.uid), data)
    setProfile(prev => ({ ...prev, ...data }))
  }

  // Il team non ha un listener realtime (solo getDoc al login) — dopo una
  // scrittura (es. nuovo logo) aggiorna lo stato locale così si vede subito.
  const updateTeamData = async (data) => {
    if (!team?.id) return
    await updateDoc(doc(db, 'teams', team.id), data)
    setTeam(prev => ({ ...prev, ...data }))
  }

  return (
    <AuthContext.Provider value={{
      user, profile, loading, login, logout, updateProfileData, updateTeamData,
      teamId: effectiveTeamId,
      team,
      ghostTeamId: profile?.superAdmin ? ghostTeamId : null,
      enterGhostTeam, exitGhostTeam,
      signupInProgress, setSignupInProgress,
      onboardingReveal, setOnboardingReveal,
      isApproved: profile?.approved !== false,
      isActive:   profile?.active !== false,
      isAdmin:  profile?.role === 'admin',
      isOwner:  isTeamOwner(team, profile, user?.uid),   // creatore della squadra: abbonamento e admin
      patchTeam: data => setTeam(prev => prev ? { ...prev, ...data } : prev),   // solo in locale (per dati scritti dal server)
      isWorker: profile?.role === 'worker',
      isFreelance: profile?.role === 'freelance',
      isBrasserieOrganizer: profile?.role === 'organizzatore-brasserie',
      showOverlay, setShowOverlay, loginName,
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
