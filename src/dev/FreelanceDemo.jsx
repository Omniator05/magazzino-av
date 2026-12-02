import { useState } from 'react'
import { BrowserRouter } from 'react-router-dom'
import i18n from '../i18n'
import { AuthContext } from '../context/AuthContext'
import FreelanceHome from '../pages/FreelanceHome'

// SOLO SVILUPPO: la home del Freelance con dati finti, senza accesso né server (vedi demoData.js). Aprila da
// http://localhost:5173/demo/freelance — ridimensiona la finestra per vedere sia la versione larga sia quella da telefono.
window.__FREELANCE_DEMO__ = true

export default function FreelanceDemo() {
  // Nome e lingua si cambiano davvero (solo in memoria), come farebbe il salvataggio sul profilo
  const [profile, setProfile] = useState({ name: 'Giulia Bianchi', role: 'freelance', language: 'it' })
  const fakeAuth = {
    profile, team: { name: 'Roadcase Demo' }, user: { email: 'giulia@example.com' },
    updateProfileData: async data => { setProfile(p => ({ ...p, ...data })); if (data.language) i18n.changeLanguage(data.language) },
    logout: async () => { alert('Demo: qui si esce dall\'account') },
  }
  return (
    <AuthContext.Provider value={fakeAuth}>
      <BrowserRouter><FreelanceHome /></BrowserRouter>
    </AuthContext.Provider>
  )
}
