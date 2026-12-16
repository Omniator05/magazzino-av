// Novità mostrate nel popup "cosa è cambiato" (vedi WhatsNewModal.jsx) — non
// un log di ogni commit, solo i cambiamenti che chi usa l'app noterebbe
// davvero. La più recente per prima. `version` è solo un'etichetta leggibile
// per capire fino a dove un dispositivo ha già visto (confronto lessicografico
// di stringhe: usa sempre 'YYYY-MM-DD', mai un formato che cambi ordine) — non
// deve corrispondere all'hash di build (__APP_VERSION__, usato solo per il
// piccolo avviso di riserva quando non c'è nessuna voce nuova da mostrare).
export const CHANGELOG = [
  {
    version: '2026-12-16',
    it: {
      title: 'Novità di oggi',
      items: [
        'Calendario: "Ripeti" è più visibile nel form di creazione, e funziona anche per Rent/Install (ogni giorno, settimana, mese, anno). Le copie di una serie ora spostano anche la data di fine e il montaggio/smontaggio',
        'Eventi già esistenti: nel form di modifica c\'è "Ripeti questo evento" per crearne copie in altre date, e per le serie "Elimina l\'intera serie" (da oggi in poi, gli eventi già passati restano)',
        'Tutti i bottoni "Crea" e "Salva modifiche" degli eventi mostrano un caricamento, poi una spunta verde; se qualcosa va storto diventano rossi con una X. Se una serie si ferma a metà, riprovando non si creano doppioni',
        'Liste di carico: un oggetto già in lista resta verde con "Già in lista" e il numero modificabile. Cambiando il numero la spunta torna un "+" per aggiungerne altri, che si sommano alla riga esistente (3 + 2 = 5)',
        'Scanner dei magazzinieri: tenendo premuto "Carico" per segnare un oggetto mancante, ora compare prima la domanda "Segnare come mancante?"',
        'Inventario: scegliendo la categoria (e nel filtro) puoi scrivere per cercare ("corr" porta su Corrente) e premere Invio. Funziona con la tastiera in tutti gli elenchi a tendina. Nuove animazioni su "Nuovo oggetto" e "Nuovo kit"',
        'Corretto: premendo Esc con modifiche non salvate, la domanda "Salvare le modifiche?" non si chiude più da sola',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Calendar: "Repeat" is easier to find in the create form, and now works for Rent/Install too (daily, weekly, monthly, yearly). Copies in a series now also move the end date and the setup/teardown days',
        'Existing events: the edit form has "Repeat this event" to create copies on other dates, and for series "Delete the whole series" (from today onward, past events stay)',
        'All the event "Create" and "Save changes" buttons show a loader, then a green check; if something goes wrong they turn red with an X. If a series stops halfway, retrying does not create duplicates',
        'Load lists: an item already in the list stays green as "Already in list" with an editable number. Changing the number turns the check back into a "+" to add more, which are added to the existing row (3 + 2 = 5)',
        'Warehouse scanner: holding "Load" to mark an item missing now asks "Mark as missing?" first',
        'Inventory: when choosing the category (and in the filter) you can type to search ("corr" jumps to Corrente) and press Enter. Keyboard search works in all dropdown lists. New animations on "New item" and "New kit"',
        'Fixed: pressing Esc with unsaved changes no longer makes the "Save changes?" question close by itself',
      ],
    },
  },
  {
    version: '2026-12-15',
    it: {
      title: 'Novità di oggi',
      items: [
        'Liste di carico: con più liste in un evento, il filtro "Tutte" unisce lo stesso oggetto in una riga sola (5 cavi + 5 cavi = 10 cavi, con sotto da quale lista vengono). Pronto, Carico e Rientro e la scansione valgono per tutte le righe unite. Vale anche per i Freelance, che ora hanno gli stessi filtri per lista',
        'Ricerca più tollerante ovunque (personale, aggiunta oggetti, inventario, calendario...): non contano spazi, accenti e trattini, quindi "Cavo 32A", "32 A" e "cavo32a" trovano lo stesso oggetto, come "leon" e "Léon"',
        'Aggiungi oggetti: dopo aver scelto un oggetto sparisce dall\'elenco; se lo cerchi di nuovo lo vedi in verde con "Già selezionato" o "Già in lista"',
        'Scanner dei magazzinieri: le categorie già finite vanno in fondo alla lista, così quello che resta da preparare è tutto in alto',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Load lists: with several lists in an event, the "All" filter merges the same item into one row (5 cables + 5 cables = 10 cables, with the lists they come from underneath). Ready, Load and Return and scanning apply to all merged rows. Freelancers get it too, with the same list filters',
        'More forgiving search everywhere (staff, adding items, inventory, calendar...): spaces, accents and hyphens no longer matter, so "Cavo 32A", "32 A" and "cavo32a" find the same item, just like "leon" and "Léon"',
        'Add items: a chosen item disappears from the list; search for it again and it shows in green as "Already selected" or "Already in list"',
        'Warehouse scanner: finished categories move to the bottom of the list, so what is left to prepare is all at the top',
      ],
    },
  },
  {
    version: '2026-12-02',
    it: {
      title: 'Novità di oggi',
      items: [
        'Freelance: nuova pagina "Liste di carico" fatta come quella dei magazzinieri (fasi Pronto e Carico, categorie, nota dell\'evento) con i dettagli dell\'evento accanto. Dal calendario si vede solo un\'anteprima della lista: per spuntare si apre la lista',
        'Freelance: nuova scheda "Impostazioni" per cambiare nome, lingua, aspetto (chiaro, scuro, automatico), password e attivare le notifiche',
        'Il calendario si trascina col dito, come in un\'app nativa: la griglia segue il dito e il mese vicino entra insieme. Vale per Freelance, admin, magazzinieri e Brasserie',
        'Calcolo "Potenza e patch DMX" ora anche per magazzinieri e Freelance, dalla selezione degli oggetti nella lista di carico',
        'Calendario del Freelance su computer: a tre colonne, nello stile del Calendario dell\'admin, con le barre degli eventi su più giorni',
        'Lista di carico (admin): gli oggetti Extra ora cambiano stato (pronto, caricato, rientrato) anche con la selezione multipla',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Freelance: new "Load lists" page, built like the warehouse staff one (Ready and Loading phases, categories, event note) with the event details next to it. The calendar only shows a preview of the list: open the list to tick items',
        'Freelance: new "Settings" tab to change name, language, appearance (light, dark, automatic), password and to turn on notifications',
        'The calendar can be dragged with your finger, like a native app: the grid follows your finger and the neighbouring month slides in with it. Works for Freelance, admin, warehouse staff and Brasserie',
        '"Power and DMX patch" calculation is now available to warehouse staff and Freelancers too, from the item selection in the load list',
        'Freelance calendar on desktop: three columns in the style of the admin Calendar, with multi-day event bars',
        'Load list (admin): Extra items now change status (ready, loaded, returned) with multi-select too',
      ],
    },
  },
  {
    version: '2026-11-28',
    it: {
      title: 'Novità di oggi',
      items: [
        'Freelance su computer: la home diventa un\'agenda a tre colonne. A sinistra il mese, al centro la settimana con gli eventi sulle ore (colorati per stato), a destra il dettaglio con Accetto / Non posso, note e lista di carico già aperta',
        'Con il piano Pro un esterno è sempre un Freelance con il suo accesso: non esistono più gli utenti temporanei e i link ospite. In Impostazioni → Utenti i Freelance (anche quelli in attesa dell\'email) hanno una sezione tutta loro, separata dai magazzinieri',
        'In Assegna personale, con il piano Pro, "esterno" diventa "Freelance" nei pulsanti e nei tag',
        'Accesso: premendo "Entra" il bottone mostra solo un loader, e la schermata col logo parte soltanto se nome utente e password sono giusti',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Freelance on desktop: the home becomes a three-column agenda. Month on the left, the week with events on the hours in the middle (coloured by status), and on the right the details with Accept / Can\'t make it, notes and the load list already open',
        'With the Pro plan an external is always a Freelance with their own login: temporary users and guest links are gone. In Settings → Users, Freelancers (including those waiting for an email) have their own section, separate from warehouse staff',
        'In Assign staff, with the Pro plan, "external" becomes "Freelance" on buttons and tags',
        'Login: pressing "Sign in" turns the button into a loader only, and the logo screen starts only if username and password are correct',
      ],
    },
  },
  {
    version: '2026-11-27',
    it: {
      title: 'Novità di oggi',
      items: [
        'Freelance: "Aggiungi al calendario" ora apre direttamente l\'app Calendario (anche da iPhone) e si aggiorna da solo se cambiano giorni o orari; il file del singolo evento resta come link a parte',
        'Freelance: l\'email "sei stato assegnato a un evento" parte anche quando l\'assegnazione è un turno di montaggio o smontaggio',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Freelance: "Add to calendar" now opens the Calendar app directly (iPhone too) and keeps itself up to date when days or times change; the single-event file stays as a separate link',
        'Freelance: the "you have been assigned to an event" email is now also sent when the assignment is an assembly or disassembly shift',
      ],
    },
  },
  {
    version: '2026-11-26',
    it: {
      title: 'Novità di oggi',
      items: [
        'Freelance: calendario più grande, con i giorni assegnati colorati per stato (da confermare, accettato, rifiutato) e un avviso "Hai N eventi da confermare" che porta subito al primo',
        'Freelance: su ogni evento ci sono i pulsanti "Accetto" e "Non posso"; la scelta si può cambiare finché l\'evento non è passato. Se cambi giorno o orario, torna da confermare',
        'Freelance: "Aggiungi al calendario" (file per Apple, Outlook e altri) e "Google Calendar" su ogni evento',
        'Admin: quando un Freelance accetta o rifiuta ricevi una notifica e un popup nella Home. Nella timeline la card ha una striscia rossa se un Freelance ha rifiutato, e il suo avatar mostra ✓, ✕ o un puntino se deve ancora rispondere',
        'Un esterno nuovo creato da Assegna personale nasce come Freelance (piano Pro): dopo "Salva" ti porta in Impostazioni → Utenti, dove aggiungi l\'email e si crea l\'account con tutte le sue assegnazioni già dentro',
        'Utenti: eliminare un utente toglie davvero anche l\'account di accesso, quindi la sua email e il suo nome utente si possono riusare. Le email rimaste bloccate da vecchie eliminazioni si liberano da sole quando crei il nuovo account',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Freelance: bigger calendar, with assigned days coloured by status (to confirm, accepted, declined) and a "You have N events to confirm" banner that jumps straight to the first one',
        'Freelance: every event has "Accept" and "Can\'t make it" buttons; the answer can be changed until the event has passed. If you change the day or time, it goes back to "to confirm"',
        'Freelance: "Add to calendar" (file for Apple, Outlook and others) and "Google Calendar" on every event',
        'Admin: when a Freelance accepts or declines you get a notification and a popup on Home. In the timeline the card has a red stripe if a Freelance declined, and their avatar shows ✓, ✕ or a dot while they still have to answer',
        'A new external created from Assign staff is born as a Freelance (Pro plan): after "Save" it takes you to Settings → Users, where you add the email and the account is created with all their assignments already in',
        'Users: deleting a user now really removes the sign-in account too, so their email and username can be reused. Emails left blocked by old deletions free themselves when you create the new account',
      ],
    },
  },
  {
    version: '2026-11-25',
    it: {
      title: 'Novità di oggi',
      items: [
        'Eliminati: quando elimini un evento finisce in Archivio → "Eliminati" e ci resta 15 giorni; da lì puoi ripristinarlo (con assegnazioni e magazzino) o eliminarlo subito per sempre. Gli eventi eliminati non compaiono più nelle ricerche',
        'Account Freelance (piano Pro): in Impostazioni → Utenti puoi creare collaboratori esterni con la loro email; ricevono un invito e, entrando, vedono solo un calendario con gli eventi e le attività che assegni loro (orari, luogo, note e lista di carico)',
        'Ogni volta che assegni un evento a un Freelance riceve una notifica e un\'email con data, orario e luogo. Nella timeline di Assegna personale ha il tag "Freelance"',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Deleted: when you delete an event it goes to Archive → "Deleted" and stays there for 15 days; from there you can restore it (with assignments and inventory) or delete it for good right away. Deleted events no longer show up in searches',
        'Freelance accounts (Pro plan): in Settings → Users you can create external collaborators with their email; they get an invitation and, once signed in, only see a calendar with the events and tasks you assign them (times, place, notes and load list)',
        'Whenever you assign an event to a Freelance they get a notification and an email with date, time and place. In the Assign staff timeline they have the "Freelance" tag',
      ],
    },
  },
  {
    version: '2026-11-24',
    it: {
      title: 'Novità di oggi',
      items: [
        'Attività: quando un magazziniere segna la sua attività come completata, gli admin ricevono una notifica; nella timeline di Assegna personale la card diventa grigia con il titolo barrato e nel pannello compare "Completata da…"',
        'Home magazzinieri: un\'attività completata si rimpicciolisce a una riga (titolo barrato, tag "Completata" e ora); un tocco la riapre per vedere i dettagli',
        'Calendario magazzinieri: le attività e gli eventi a cui sei assegnato hanno un rosso tenue, le altre restano neutre; tolto l\'avviso "Non sei assegnato". Nella timeline la colonna di un evento non mostra più la lista di carico, c\'è il pulsante per aprirla',
        'La barra delle schede, quando a destra c\'è una colonna, si sposta a sinistra solo quanto serve per non toccarla',
        'Calendario: un evento di un solo giorno ora occupa lo spazio libero accanto a una barra su più giorni, invece di finire nel "+1"',
        'Eventi su computer: "A pagina intera" fa allargare la colonna fino a riempire la pagina, senza il lampo bianco di prima',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Tasks: when a warehouse worker marks their task as done, admins get a notification; in the Assign staff timeline the card turns grey with a struck-through title and the panel shows "Completed by…"',
        'Warehouse home: a completed task shrinks to one line (struck-through title, "Done" tag and time); tap it to reopen the details',
        'Warehouse calendar: the tasks and events you are assigned to have a soft red tint, the others stay neutral; the "You\'re not assigned" notice is gone. In the timeline an event\'s column no longer shows the load list, there is the button to open it',
        'The tab bar, when there is a column on the right, moves left only as much as needed to stay clear of it',
        'Calendar: a single-day event now takes the free space next to a multi-day bar, instead of ending up in the "+1"',
        'Events on computer: "Full page" widens the column until it fills the page, without the white flash',
      ],
    },
  },
  {
    version: '2026-11-23',
    it: {
      title: 'Novità di oggi',
      items: [
        'Google Calendar: gli eventi con un orario preciso (es. 21:00–23:30) ora arrivano in app con quell\'orario, non più come "tutto il giorno"',
        'Google Calendar: se modifichi in app un evento con orario, l\'orario resta anche su Google (prima veniva trasformato in "tutto il giorno")',
        'Gli eventi già importati senza orario lo recuperano alla prossima sincronizzazione (premi "Sincronizza ora" nelle Integrazioni)',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Google Calendar: events with a specific time (e.g. 21:00–23:30) now come into the app with that time, no longer as "all day"',
        'Google Calendar: if you edit a timed event in the app, the time stays on Google too (it used to be turned into "all day")',
        'Events already imported without a time get it at the next sync (press "Sync now" in Integrations)',
      ],
    },
  },
  {
    version: '2026-11-22',
    it: {
      title: 'Novità di oggi',
      items: [
        'Calendario: nella modifica di un evento (telefono e computer) si può cambiare il tipo tra Evento e Rent, utile per gli eventi creati su Google Calendar',
        'Calendario: le modifiche a un evento (nome, date, luogo, note) ora arrivano anche su Google Calendar, come già succedeva da Eventi',
        'Google Calendar: gli eventi che hanno "rent" o "noleggio" nel titolo vengono importati direttamente come Rent',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Calendar: when editing an event (phone and computer) you can now switch its type between Event and Rent, handy for events created on Google Calendar',
        'Calendar: changes to an event (name, dates, location, notes) now also reach Google Calendar, as they already did from Events',
        'Google Calendar: events with "rent" or "noleggio" in the title are imported straight as Rent',
      ],
    },
  },
  {
    version: '2026-11-21',
    it: {
      title: 'Novità di oggi',
      items: [
        'Google Calendar: nelle Integrazioni c\'è "Rimuovi gli eventi importati da Google". Toglie da Roadcase solo le copie degli eventi arrivati da Google (su Google non viene toccato niente) e lascia quelli con una lista di carico o con personale assegnato',
        'Calendario: gli eventi su più giorni non risultano più tagliati quando nella cella accanto parte un\'altra barra',
        'Calendario su computer: tolta la piccola barra di scorrimento a lato (si scorre comunque con rotella e trackpad); gli eventi non selezionati diventano un grigio pieno, senza trasparenza',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Google Calendar: Integrations now has "Remove events imported from Google". It only removes from Roadcase the copies of events that came from Google (nothing on Google is touched) and keeps those with a load list or assigned staff',
        'Calendar: multi-day events are no longer cut off when another bar starts in the next cell',
        'Calendar on computer: the small scrollbar on the side is gone (you can still scroll with the wheel and trackpad); unselected events turn a solid grey, without transparency',
      ],
    },
  },
  {
    version: '2026-11-20',
    it: {
      title: 'Novità di oggi',
      items: [
        'Google Calendar: dopo aver dato il consenso su Google si torna alle Integrazioni con il calendario collegato, senza più la "pagina inesistente"',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Google Calendar: after giving consent on Google you now land back on Integrations with the calendar connected, instead of a "page not found"',
      ],
    },
  },
  {
    version: '2026-11-19',
    it: {
      title: 'Novità di oggi',
      items: [
        'Google Calendar: la sincronizzazione porta in Roadcase solo gli eventi di oggi in poi, non più i mesi passati del calendario',
        'Google Calendar: se cambi il calendario di destinazione (per esempio quello aziendale al posto del principale) la sincronizzazione riparte pulita dal nuovo calendario',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Google Calendar: syncing brings only events from today onwards into Roadcase, no longer the past months of the calendar',
        'Google Calendar: if you change the destination calendar (for example your work one instead of the main one) syncing restarts cleanly from the new calendar',
      ],
    },
  },
  {
    version: '2026-11-18',
    it: {
      title: 'Novità di oggi',
      items: [
        'Tema scuro meno scuro: le card si staccano dallo sfondo, i testi secondari si leggono meglio e i bordi sono più marcati',
        'Eventi su computer: cliccando un evento si apre a destra una colonna con tutta la lista di carico (entra e esce da destra, la barra delle schede si sposta di lato). Un pulsante apre l\'evento a pagina intera; dopo "Carica" e indietro si riapre la colonna',
        'Calendario su computer: quando apri un evento, nella griglia resta a colori e gli altri diventano grigi',
        'Nuovo interruttore "Montato" (solo admin) nell\'intestazione dell\'evento: la spunta compare in Eventi, Dashboard e Calendario',
        'Stati del calendario corretti: una lista segnata come caricata non resta più ferma su "Pronto"; Calendario, Eventi e Dashboard mostrano lo stesso stato',
        'Dashboard, Eventi e Magazzino mostrano scheletri di caricamento invece di una pagina vuota',
        'Scheda oggetto su computer: nome più grande e posizione in magazzino in una riga sotto il titolo',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Less dark dark mode: cards stand out from the background, secondary text is easier to read and borders are stronger',
        'Events on computer: clicking an event opens a column on the right with the whole load list (it slides in and out from the right, the tab bar moves aside). A button opens the event full page; after "Load" and back the column reopens',
        'Calendar on computer: when you open an event, it stays in colour on the grid and the others turn grey',
        'New "Set up" switch (admins only) in the event header: the check mark shows in Events, Dashboard and Calendar',
        'Calendar statuses fixed: a list marked as loaded no longer stays stuck on "Ready"; Calendar, Events and Dashboard show the same status',
        'Dashboard, Events and Inventory show loading skeletons instead of an empty page',
        'Item card on computer: bigger name and warehouse position on a single line under the title',
      ],
    },
  },
  {
    version: '2026-11-17',
    it: {
      title: 'Novità di oggi',
      items: [
        'Dashboard più leggibile su telefono: grigi più scuri e caldi sul fondo con il rosso, header di un rosso più profondo e i quattro strumenti (Scanner, Task, Template, Furgoni) come card bianche ben definite',
        'Barra delle schede su telefono più in alto e con il vuoto attorno all\'icona selezionata trasparente, così l\'icona sembra fluttuare',
        'Etichette: nelle Preferenze e nella scelta dell\'etichetta la versione piccola 41×13 è disegnata con un QR più piccolo, non più con le barre',
        'Registrazione: la scheda "Controlla la tua email" diventa "Tutto fatto!" appena clicchi il link, anche da un altro dispositivo, così non rimandi l\'email per sbaglio. Dopo la conferma ricevi un\'email di benvenuto personale',
        'Sito: su telefono la prima schermata è più corta e il piano consigliato compare per primo; su computer i link in alto scorrono lentamente fino alla sezione',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'More readable dashboard on phone: darker, warmer greys on the red-tinted background, a deeper red header and the four tools (Scanner, Tasks, Templates, Vans) as clear white cards',
        'Tab bar on phone sits higher and the gap around the selected icon is transparent, so the icon looks like it floats',
        'Labels: in Preferences and in the label picker the small 41×13 version is drawn with a smaller QR, no longer with bars',
        'Sign-up: the "Check your email" tab turns into "All done!" as soon as you click the link, even from another device, so you don\'t resend the email by mistake. After confirming you get a personal welcome email',
        'Website: on phone the first screen is shorter and the recommended plan comes first; on computer the top links scroll slowly to the section',
      ],
    },
  },
  {
    version: '2026-11-16',
    it: {
      title: 'Novità di oggi',
      items: [
        'Tour guidato più leggero: niente ombra sullo schermo, solo il pulsante da toccare che diventa rosso e respira piano, con una piccola card che compare con un fade',
        'Benvenuto: i cerchi rossi attorno al logo durano circa 5 secondi e poi si fermano',
        'Aggiornamenti dell\'app più affidabili: la nuova versione si attiva subito e, se arriva appena apri l\'app, si ricarica da sola una volta. Prima poteva restare in attesa per giorni con le schermate vecchie',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Lighter guided tour: no shadow over the screen, just the button to tap turning red and gently breathing, with a small card that fades in',
        'Welcome: the red circles around the logo last about 5 seconds and then stop',
        'More reliable app updates: the new version activates right away and, if it arrives just as you open the app, reloads once by itself. Before, it could wait for days and keep showing old screens',
      ],
    },
  },
  {
    version: '2026-11-15',
    it: {
      title: 'Novità di oggi',
      items: [
        'Scansione dei bauli: se in lista c\'è un oggetto con più pezzi (es. Spider × 3) senza bauli assegnati, il QR di un baule specifico carica solo quel pezzo e la riga si completa quando li hai scansionati tutti. Il QR generale continua a completare tutta la riga. Vale per postazione, magazzinieri e admin',
        'Creazione della squadra: pagina di conferma con barra di caricamento, benvenuto più allegro con coriandoli e un tour guidato che chiede prima se vuoi farlo e poi ti fa toccare i punti giusti (Impostazioni, Utenti, logo, Magazzino, Eventi), passando al passo dopo da solo quando hai finito',
        'Rimosso il vecchio popup "La tua Dashboard" per gli admin',
        'Email di conferma: l\'oggetto ha un codice breve, così Gmail non nasconde il pulsante dietro i tre puntini',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Case scanning: if the list has an item with several pieces (e.g. Spider × 3) with no cases assigned, scanning the QR of a specific case loads only that piece, and the row completes once you have scanned them all. The general QR still completes the whole row. Applies to the station, warehouse workers and admins',
        'Creating a team: confirmation page with a loading bar, a cheerier welcome with confetti, and a guided tour that first asks if you want it and then has you tap the right places (Settings, Users, logo, Warehouse, Events), moving to the next step by itself when you are done',
        'Removed the old "Your Dashboard" popup for admins',
        'Confirmation email: the subject has a short code, so Gmail no longer hides the button behind the three dots',
      ],
    },
  },
  {
    version: '2026-11-14',
    it: {
      title: 'Novità di oggi',
      items: [
        'Conferma email più affidabile: dopo il clic sul link la pagina aspetta che l\'account sia pronto prima di aprire il benvenuto. Se accedi prima di confermare, vedi "Conferma la tua email" con il pulsante per rimandare il link',
        'Pagina di accesso: corretto un errore in console quando il browser compila da solo email e password',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'More reliable email confirmation: after clicking the link, the page waits for your account to be ready before opening the welcome screen. If you sign in before confirming, you see "Confirm your email" with a button to resend the link',
        'Sign-in page: fixed a console error when the browser autofills email and password',
      ],
    },
  },
  {
    version: '2026-11-13',
    it: {
      title: 'Novità di oggi',
      items: [
        'Creare una squadra ora richiede di confermare l\'email: dopo "Crea squadra" ricevi un link che crea la squadra e ti fa entrare già collegato, anche da un altro dispositivo',
        'Dopo la conferma c\'è una schermata di benvenuto animata e poi un tour guidato sull\'app vera: aggiungi il primo utente, il logo, il primo oggetto e il primo evento. Si può saltare in ogni momento',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Creating a team now requires confirming your email: after "Create team" you get a link that creates the team and signs you in, even from another device',
        'After confirming there is an animated welcome screen and then a guided tour on the real app: add your first user, your logo, your first item and your first event. You can skip it at any time',
      ],
    },
  },
  {
    version: '2026-11-12',
    it: {
      title: 'Novità di oggi',
      items: [
        'Tab bar: il numero rosso sulle Task è più grande e più visibile, e sparisce quando sei già nella pagina Task',
        'Calendario dei magazzinieri e della postazione, su computer e tablet: scorre solo il calendario, così l\'ultima settimana del mese si vede intera',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Tab bar: the red number on Tasks is bigger and easier to see, and it disappears when you are already on the Tasks page',
        'Warehouse workers\' and station calendar, on computer and tablet: only the calendar scrolls, so the last week of the month is fully visible',
      ],
    },
  },
  {
    version: '2026-11-11',
    it: {
      title: 'Novità di oggi',
      items: [
        'Categorie del magazzino personalizzabili: in Impostazioni → Preferenze aggiungi, riordini, cambi icona e togli le categorie della tua squadra. Quelle di prima sono il punto di partenza e si possono ripristinare; "Altro" resta sempre in fondo',
        'Richieste di accesso alla squadra: chi chiede riceve un\'email di benvenuto e, appena un admin decide, l\'esito. Gli admin ricevono email, notifica push e un avviso in app dove possono approvare o rifiutare subito, oppure aprire la sezione Utenti. Se rifiuti, la persona può riprovare con la stessa email',
        'Task: il menu "⋮" con "Modifica" non finisce più dietro la task sotto',
        'Il sito non parla più solo di audio, video e luci: va bene per qualsiasi magazzino',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Customisable warehouse categories: in Settings → Preferences you add, reorder, change the icon of and remove your team\'s categories. The old ones are the starting point and can be restored; "Altro" always stays last',
        'Requests to join a team: the person gets a welcome email and, as soon as an admin decides, the outcome. Admins get an email, a push notification and an in-app alert where they can approve or reject right away, or open the Users section. If you reject, the person can try again with the same email',
        'Tasks: the "⋮" menu with "Edit" no longer ends up behind the task below',
        'The website no longer talks only about audio, video and lighting: it suits any warehouse',
      ],
    },
  },
  {
    version: '2026-11-10',
    it: {
      title: 'Novità di oggi',
      items: [
        'Nuova lingua: tedesco. Si sceglie dal Profilo; il sito ha anche la pagina roadcase.it/de',
        'Potenza e patch DMX: dalla lista di carico, in "Seleziona", scegli gli oggetti e tocca "Potenza e patch". Vedi i watt totali al carico massimo (e quante prese monofase servono) e la lista degli indirizzi DMX dei fari, da copiare o scaricare in CSV. Nella scheda oggetto, in "Dettagli oggetto", c\'è il nuovo campo "Canali DMX"',
        'Lista di carico, "Seleziona": un solo pulsante "Sposta in lista" con le altre liste dell\'evento e la possibilità di crearne una nuova con gli oggetti scelti. Senza oggetti selezionati le azioni restano spente',
        'Dashboard: header rosso e sfondo con macchie rosse in movimento dietro le card; la tab selezionata ha il cerchio rosso. Il popup del profilo non finisce più sotto la tab bar',
        'Calendario su computer: scorre solo il calendario, così l\'ultima settimana del mese si vede intera',
        'Importazione CSV del magazzino: riconosce anche le intestazioni in tedesco',
        'Sito pubblico: il menu in alto è centrato, gli spazi su telefono sono corretti, il tema chiaro/scuro è lo stesso di login e app',
        'Nuovo evento da modello: corretti gli spazi del pannello',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'New language: German. Pick it from the Profile; the website also has roadcase.it/de',
        'Power and DMX patch: in the load list, under "Select", pick the items and tap "Power and patch". You see the total watts at max load (and how many single-phase sockets you need) and the DMX address list for the fixtures, ready to copy or download as CSV. Item details have a new "DMX channels" field',
        'Load list, "Select": a single "Move to list" button with the event\'s other lists and the option to create a new one with the chosen items. With nothing selected, the actions stay off',
        'Dashboard: red header and a background with moving red blobs behind the cards; the selected tab has a red circle. The profile popup no longer ends up under the tab bar',
        'Calendar on computer: only the calendar scrolls, so the last week of the month is fully visible',
        'Warehouse CSV import: also recognises German headers',
        'Public site: the top menu is centred, spacing on phones is fixed, and the light/dark theme matches login and the app',
        'New event from template: the panel spacing is fixed',
      ],
    },
  },
  {
    version: '2026-11-09',
    it: {
      title: 'Novità di oggi',
      items: [
        'Sito pubblico: nuova pagina iniziale con lo stile dell\'app, chiara o scura in base al telefono o al computer, con uno sfondo leggero in movimento e la lista di carico che si compila scorrendo. La lingua si chiede alla prima visita e si cambia dal fondo della pagina',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Public site: new home page in the style of the app, light or dark following your phone or computer, with a light moving background and the load list filling in as you scroll. The language is asked on the first visit and can be changed from the bottom of the page',
      ],
    },
  },
  {
    version: '2026-11-08',
    it: {
      title: 'Novità di oggi',
      items: [
        'Nuove lingue: l\'app e il sito sono ora anche in portoghese e in arabo (l\'arabo si legge da destra a sinistra). Si sceglie dal Profilo; chi apre un link ospite o della postazione vede la lingua del proprio telefono',
        'Etichette: dalla vista completa del magazzino (admin, o magazziniere con permessi alla postazione) ora c\'è la stampa diretta sulla MakeID, come nelle altre pagine',
        'Notifiche: toccando una notifica si apre la pagina giusta (la lista modificata, l\'evento, il magazzino già filtrato su rotti o difetti) e non più la home. Se l\'app è già aperta ci si sposta lì senza ripartire da capo',
        'Sito pubblico: presentazione in italiano, inglese, portoghese e arabo (roadcase.it, /en, /pt, /ar), con icona e dati per i motori di ricerca e anteprima nei messaggi. La lingua si sceglie da un menu',
        'Periodo nei calendari: le assenze da telefono usano lo stesso campo "Periodo" della scheda Storico. Scelto il primo giorno, il suggerimento "Tocca un secondo giorno" diventa rosso e sfuma in 5 secondi, per far capire come scegliere più giorni',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'New languages: the app and the website are now also in Portuguese and Arabic (Arabic reads right to left). You choose from the Profile; people opening a guest or station link see their phone\'s language',
        'Labels: the full warehouse view (admins, or a warehouse worker with permissions at the station) now has direct printing on the MakeID, like the other pages',
        'Notifications: tapping a notification opens the right page (the updated list, the event, the warehouse already filtered on broken or defective) instead of the home. If the app is already open it moves there without starting over',
        'Public site: introduction in Italian, English, Portuguese and Arabic (roadcase.it, /en, /pt, /ar), with an icon and data for search engines and a preview in messages. The language is picked from a menu',
        'Period in calendars: absences on phones use the same "Period" field as the item History tab. Once the first day is picked, the "Tap a second day" hint turns red and fades over 5 seconds to show how to pick several days',
      ],
    },
  },
  {
    version: '2026-11-07',
    it: {
      title: 'Novità di oggi',
      items: [
        'Calendario: un evento su più giorni è ora una barra unica che attraversa le celle dei giorni, non una scritta ripetuta; toccando un giorno si apre il dettaglio di quel giorno',
        'Eventi su più giorni: modificando un evento dopo aver scelto un giorno, l\'orario che imposti vale solo per quel giorno. L\'orario dell\'evento vale per ogni giorno che non ne ha uno suo',
        'Assegna personale: le attività e le feste che finiscono dopo la mezzanotte (18:00–02:00) si possono impostare anche per eventi e fasi, e sono una pillola sola che passa oltre la linea dei giorni, con titolo e persone',
        'Calendario del magazziniere: una serata finita dopo la mezzanotte compare anche il giorno dopo come "continua"',
        'Timeline: "Oggi" diventa rosso in qualsiasi giorno della settimana che contiene oggi, grigio sulle altre',
        'Hover più calmo su tutta l\'app: niente ombre né schiariture sui pulsanti, e le righe del Magazzino si colorano piano al passaggio del mouse',
        'Dashboard: nella sezione "Da vedere" compaiono anche gli oggetti con difetto',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Calendar: a multi-day event is now a single bar crossing the day cells instead of a repeated label; tapping a day opens that day\'s details',
        'Multi-day events: when you edit an event after picking a day, the hours you set apply to that day only. The event\'s hours apply to every day that has none of its own',
        'Assign staff: activities and parties that end after midnight (18:00–02:00) now also work for events and phases, and appear as a single pill that crosses the day line, with title and people',
        'Worker calendar: an evening that ran past midnight also shows on the next day as "continues"',
        'Timeline: "Today" turns red on any day of the week containing today, grey on the others',
        'Calmer hover across the whole app: no shadows or brightening on buttons, and Warehouse rows tint softly under the mouse',
        'Dashboard: the "To review" section now also lists items with a defect',
      ],
    },
  },
  {
    version: '2026-11-06',
    it: {
      title: 'Novità di oggi',
      items: [
        'Postazione: appena inserisci il codice il pulsante "Entra" mostra che sta caricando, e la pillola dell\'operatore entra in modo discreto dall\'angolo, senza più resettare la pagina. Ricerca, filtri, scheda aperta e posizione di scorrimento restano dove erano. Con un codice sbagliato il campo trema e si svuota',
        'Postazione: le categorie del magazzino seguono lo stesso ordine dell\'admin, con "Altro" per ultimo',
        'Etichette: il formato "Barcode" si chiama ora "Piccola 41×13" e nelle impostazioni di stampa si può spostare l\'etichetta a passi di 0,1 mm (su/giù, destra/sinistra) per centrarla sulla propria stampante',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Station: as soon as you enter the code the "Enter" button shows it is loading, and the operator pill slides in discreetly from the corner, no longer resetting the page. Search, filters, the open item and scroll position stay where they were. With a wrong code the field shakes and clears',
        'Station: warehouse categories follow the same order as the admin, with "Other" last',
        'Labels: the "Barcode" format is now called "Small 41×13" and the print settings let you nudge the label in 0.1 mm steps (up/down, left/right) to centre it on your printer',
      ],
    },
  },
  {
    version: '2026-11-05',
    it: {
      title: 'Novità di oggi',
      items: [
        'Etichetta piccola rifatta sulle misure vere della cartuccia 41×13 mm: QR e nome nel rettangolo, numero del pezzo (o posizione) nel cerchio, tutto dentro la zona che la stampante raggiunge davvero',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Small label redone to the real size of the 41×13 mm cartridge: QR and name in the rectangle, piece number (or location) in the circle, all inside the area the printer actually reaches',
      ],
    },
  },
  {
    version: '2026-11-04',
    it: {
      title: 'Novità di oggi',
      items: [
        'Etichette piccole: nelle impostazioni di stampa c\'è "Stampa etichetta di prova (righello)", che stampa un righello sull\'adesivo per misurare con precisione dove cade il rettangolo e il cerchio',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Small labels: the print settings now have "Print test label (ruler)", which prints a ruler on the sticker so the rectangle and circle can be measured precisely',
      ],
    },
  },
  {
    version: '2026-11-03',
    it: {
      title: 'Novità di oggi',
      items: [
        'Etichetta piccola 27×15 mm: ora è un QR con nome, posizione e numero del pezzo accanto, molto più facile da leggere con il lettore',
        'Rotto / Con difetto: due pulsanti "Segnala rotto" e "Segnala difetto" aprono un popup con quanti pezzi, i pezzi numerati con il loro problema e un commento. Gli admin ricevono la notifica con il testo completo',
        'Disponibilità di un oggetto: un solo campo "Periodo" a calendario, tocca un secondo giorno per cercare più giorni (prima su telefono usciva dalla pagina)',
        'Postazione magazzino: tolta la tab "Ore" (il timer delle ore non serve lì)',
        'Notifiche: se il testo non arriva, la notifica dice comunque di aprire l\'app, e il servizio di notifiche si aggiorna da solo ad ogni apertura',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Small 27×15 mm label: now a QR with the name, location and piece number next to it, much easier to scan',
        'Broken / Defective: two buttons, "Report broken" and "Report defect", open a popup with how many pieces, the numbered pieces with their problem, and a comment. Admins get a notification with the full text',
        'Item availability: a single "Period" calendar field, tap a second day to check several days (on phones it used to overflow the page)',
        'Warehouse station: removed the "Hours" tab (the hours timer is not needed there)',
        'Notifications: if the text does not arrive, the notification still tells you to open the app, and the notification service now updates itself on every launch',
      ],
    },
  },
  {
    version: '2026-11-02',
    it: {
      title: 'Novità di oggi',
      items: [
        'Etichetta con codice a barre 41×13 mm: il codice a barre ora occupa tutta la larghezza (moduli doppi) e si legge con facilità; in alto nome e posizione, sotto il codice scritto',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        '41×13 mm barcode label: the barcode now spans the full width (double-width bars) and scans easily; name and location on top, the written code underneath',
      ],
    },
  },
  {
    version: '2026-11-01',
    it: {
      title: 'Novità di oggi',
      items: [
        'Etichette: la posizione è molto più grande e con un segnaposto disegnato (prima l\'emoji usciva a macchia). Il QR passa a 30 mm per lasciare più spazio al testo',
        'Stampa diretta: un solo pulsante "Stampa l\'etichetta". Per un oggetto da 2 a 20 pezzi chiede se stampare tutte le etichette numerate, solo un numero o quella generale; oltre 20 pezzi stampa subito la generale',
        'Etichette con codice a barre per la cartuccia 41×13 mm: nome e codice a barre nel rettangolo, posizione e numero del pezzo nel cerchio. Il codice a barre non contiene più "WAV-" (l\'app lo riconosce comunque alla scansione)',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Labels: the location is much larger and has a drawn pin (the emoji used to print as a blob). The QR is now 30 mm to leave more room for text',
        'Direct printing: a single "Print label" button. For an item with 2 to 20 pieces it asks whether to print all numbered labels, just one number, or the general one; over 20 pieces it prints the general label straight away',
        'Barcode labels for the 41×13 mm cartridge: name and barcode in the rectangle, location and piece number in the circle. The barcode no longer contains "WAV-" (the app still recognises it when scanned)',
      ],
    },
  },
  {
    version: '2026-10-31',
    it: {
      title: 'Novità di oggi',
      items: [
        'Stampa diretta delle etichette sulla stampante MakeID: dalla finestra "Scarica etichetta" compare il pulsante Stampa (un pezzo o tutti i pezzi), se sul computer è acceso il servizio di stampa MakeID. Serve installarlo una volta sul PC di magazzino',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Direct label printing on the MakeID printer: the "Download label" window shows a Print button (one piece or all pieces) when the MakeID print service is running on the computer. It needs to be installed once on the warehouse PC',
      ],
    },
  },
  {
    version: '2026-10-30',
    it: {
      title: 'Novità di oggi',
      items: [
        'Etichette: ora si possono scaricare da tutti, anche dalla vista dei magazzinieri e dalla postazione (scheda dell\'oggetto → Etichetta)',
        'Postazione: chi si collega con badge o codice e può gestire il magazzino vede il magazzino completo (aggiungi, modifica, elimina); gli oggetti aggiunti portano il suo nome',
        'Postazione: corretto il tag in alto a destra che a volte restava grande dopo il codice a 4 cifre, e la pagina che si rompeva scansionando un codice sconosciuto',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Labels: anyone can now download them, including from the warehouse staff view and the station (item card → Label)',
        'Station: whoever signs in with a badge or code and can manage the warehouse sees the full warehouse (add, edit, delete); items they add carry their name',
        'Station: fixed the top-right tag sometimes staying large after the 4-digit code, and the page breaking when scanning an unknown code',
      ],
    },
  },
  {
    version: '2026-10-29',
    it: {
      title: 'Novità di oggi',
      items: [
        'Magazzino su computer: la scheda oggetto e i moduli (nuovo oggetto, kit, modifica) si aprono in una colonna a destra, larga fino a due terzi dello schermo. Un clic fuori la chiude; se hai cambiato qualcosa chiede "Salvare le modifiche?". Lo storico e il controllo disponibilità (Da / A) stanno nella colonna',
        'Stessa colonna, con la stessa richiesta di salvataggio, per nuovo utente, nuovo evento, modifica evento e task',
        'Task: card compatte con la casella per completare, animazione della spunta, e sotto "Completata da …" con data e ora; su telefono si tocca la card per modificare, su computer c\'è il menu ⋮',
        'Attività di oggi con a chi sono assegnate nella home dei magazzinieri e nella postazione, con il bottone Completa; alla postazione c\'è anche un "din" di conferma',
        'Scheda utente: puoi cambiare l\'email di accesso. Il creatore della squadra può nominare altri admin come creatori',
        'Tornando indietro nelle pagine si riparte da dove si era; aprendo una pagina nuova si parte dall\'alto',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Warehouse on desktop: the item card and forms (new item, kit, edit) open in a right-hand column up to two thirds of the screen wide. Click outside to close it; if you changed something it asks "Save your changes?". History and the availability check (From / To) live in the column',
        'The same column, with the same save prompt, for new user, new event, edit event and tasks',
        'Tasks: compact cards with a checkbox, a drawn check animation, and "Completed by …" with date and time; on phones tap the card to edit, on desktop there is a ⋮ menu',
        "Today's tasks with who they're assigned to on the warehouse staff home and at the station, with a Complete button; the station also plays a confirmation \"ding\"",
        "User card: you can change the sign-in email. The team creator can appoint other admins as creators",
        'Going back through pages returns you to where you were; opening a new page starts at the top',
      ],
    },
  },
  {
    version: '2026-10-28',
    it: {
      title: 'Novità di oggi',
      items: [
        'Postazione magazzino: ora si collega con un link e un QR da stampare (Utenti → Postazione magazzino), senza nome utente né password, così ogni azienda ha il suo. Il PC di magazzino scansiona il foglio e basta',
        'Codice personale a 4 cifre: alla postazione basta digitare i 4 numeri (li trovi nel Profilo, sotto il QR) invece di mostrare il badge. I codici banali come 1234 o 0000 non vengono mai assegnati',
        'Attività di oggi nella home dei magazzinieri e nella postazione, con a chi sono assegnate: chi è assegnato le completa con un tocco',
        'Creatore della squadra: chi l\'ha creata vede l\'abbonamento e crea o gestisce gli altri admin, con l\'etichetta "Creatore". Ora si può creare un admin direttamente dal nuovo utente',
        'Il backup dei dati ora sta in fondo a Impostazioni → Profilo squadra',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Warehouse station: it now connects with a printable link and QR (Users → Warehouse station), with no username or password, so every company has its own. The warehouse PC scans the sheet and that\'s it',
        'Personal 4-digit code: at the station just type the 4 digits (you\'ll find them in your Profile, under the QR) instead of showing your badge. Obvious codes like 1234 or 0000 are never assigned',
        'Today\'s tasks on the warehouse staff home and at the station, showing who they\'re assigned to: the assigned people complete them with a tap',
        'Team creator: whoever created the team sees the subscription and creates or manages the other admins, with a "Creator" tag. You can now create an admin straight from the new user form',
        'Data backup now lives at the bottom of Settings → Team profile',
      ],
    },
  },
  {
    version: '2026-10-27',
    it: {
      title: 'Novità di oggi',
      items: [
        'Backup dei dati: da Impostazioni → Backup dei dati scarichi in un file tutto quello che ha la squadra (oggetti, eventi, liste, persone, turni, storico), con la data dell\'ultimo backup',
        'Accesso con l\'email: i nuovi utenti entrano con la loro email e dalla pagina di accesso possono reimpostare da soli la password con "Password dimenticata?". Gli utenti già creati restano con il nome utente finché non li passi all\'email dalla loro scheda',
        'Reimposta password via email più affidabile: usa l\'email vera dell\'account e, se qualcosa non va, mostra il motivo all\'admin',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Data backup: from Settings → Data backup you download everything your team has (items, events, lists, people, shifts, history) in one file, with the date of the last backup',
        'Email sign-in: new users sign in with their email and can reset their own password from the sign-in page with "Forgot your password?". Existing users keep their username until you move them to email from their card',
        'More reliable password reset by email: it uses the account\'s real email and, if something fails, shows the admin why',
      ],
    },
  },
  {
    version: '2026-10-26',
    it: {
      title: 'Novità di oggi',
      items: [
        'Liste di carico: copia e incolla degli oggetti da una lista all\'altra (Seleziona → Copia, poi "Incolla", anche con ⌘/Ctrl+C e ⌘/Ctrl+V). L\'avviso di disponibilità ora guarda solo se l\'oggetto è già in un\'altra lista negli stessi giorni dell\'evento',
        'Accesso e registrazione: tema chiaro o scuro in base al dispositivo, errori sotto ogni campo, occhio per vedere la password con indicatore di robustezza e nuova animazione di creazione account',
        'Pagine rifatte: Abbonamento, Profilo squadra e Preferenze; riga Abbonamento in evidenza finché non ti abboni; la guida "Per iniziare" porta alle pagine giuste e fa lampeggiare il "+"',
        'Magazzino con le categorie aperte di default; home delle squadre nuove con gli strumenti a tutta altezza',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Loading lists: copy and paste items between lists (Select → Copy, then "Paste", also with ⌘/Ctrl+C and ⌘/Ctrl+V). The availability warning now only checks whether the item is already in another list on the same days as the event',
        'Sign-in and sign-up: light or dark theme following your device, errors under each field, an eye to show the password with a strength meter, and a new account-creation animation',
        'Redesigned pages: Subscription, Team profile and Preferences; the Subscription row stands out until you subscribe; the "Getting started" guide opens the right pages and makes the "+" blink',
        'Warehouse categories open by default; new teams\' home with full-height tools',
      ],
    },
  },
  {
    version: '2026-10-25',
    it: {
      title: 'Novità di oggi',
      items: [
        'Archivio: la ricerca cerca in tutti gli eventi passati, per nome o luogo, senza badare agli accenti e con più parole; le parole trovate sono evidenziate e c\'è un contatore dei risultati',
        'Calendario su computer: un clic sulla card apre la lista di carico e la sigla "Modifica" apre la modifica; i rent lunghi compaiono nella timeline solo il primo e l\'ultimo giorno',
        'Chi lavora su un evento o un\'attività si vede con le iniziali colorate nelle card e nei riepiloghi (con nome e orario al passaggio del mouse o al tocco), anche per i magazzinieri e su telefono',
        'Nelle home i rent di oggi hanno un colore rosso-viola; sulla Postazione magazzino anche le task richiedono il badge e il badge ha una nuova animazione di ingresso e uscita',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Archive: search now covers all past events, by name or location, ignoring accents and with several words; matches are highlighted and there\'s a result counter',
        'Calendar on desktop: clicking a card opens the loading list and the "Edit" tag opens editing; long rents show in the timeline only on the first and last day',
        'Who works on an event or task now shows as coloured initials on cards and summaries (name and hours on hover or tap), also for warehouse workers and on phone',
        'On the home pages today\'s rents get a red-violet colour; on the Warehouse station tasks also need the badge, and the badge has a new sign-in and sign-out animation',
      ],
    },
  },
  {
    version: '2026-10-24',
    it: {
      title: 'Novità di oggi',
      items: [
        'Postazione magazzino (piani a pagamento): un account per il PC fisso con lettore USB. La home mostra eventi da preparare, montaggi, smontaggi e inizio/fine dei rent; scansionando un\'etichetta si apre la scheda dell\'oggetto con "Rotto", "Con difetto" e "Riparato"',
        'Badge personale: dal Profilo mostri il tuo QR e lo passi sul lettore, così carichi e segnali a tuo nome. Esci da solo dopo 20 minuti; guardare è libero, per segnare qualcosa serve il badge',
        'Segnalazione problemi in due passi nel Magazzino: prima "Con difetto" o "Rotto", poi i dettagli. Il numero del pezzo compare solo per oggetti con pochi pezzi',
        'Rent: solo un admin può terminarli. Quando è tutto rientrato compare il tag "Da chiudere" e gli admin ricevono una notifica',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Warehouse station (paid plans): an account for the fixed PC with a USB reader. Home shows events to prepare, set-ups, tear-downs and rent starts/ends; scanning a label opens the item card with "Broken", "Defective" and "Repaired"',
        'Personal badge: show your QR from Profile and scan it on the reader, so loading and reports are made under your name. You are signed out after 20 minutes; browsing is free, marking anything needs the badge',
        'Reporting problems in two steps in the Warehouse: first "Defective" or "Broken", then the details. The piece number only appears for items with few pieces',
        'Rents: only an admin can end them. When everything is back a "To close" tag appears and admins get a notification',
      ],
    },
  },
  {
    version: '2026-10-23',
    it: {
      title: 'Novità di oggi',
      items: [
        'Personale esterno senza account: crei un utente temporaneo, gli mandi un link e vede solo i suoi turni, gli orari e la lista di carico',
        'Caricamento parziale nella lista di carico: scegli quanti pezzi hai caricato, gli altri restano mancanti',
        'Lista di carico dei magazzinieri riordinata, con selezione per lista e categoria e barra azioni fissa in alto su computer',
        'Calendario: tag "Ultimo giorno" sui rent, orari nelle card su telefono; correzione della pagina che restava bloccata',
        'Pagina d\'errore con "Torna alla home" e segnalazione via email già compilata',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'External staff without an account: create a temporary user, send a link and they only see their own shifts, hours and loading list',
        'Partial loading in the loading list: choose how many pieces you loaded, the rest stay missing',
        'Warehouse workers\' loading list reordered, with selection by list and category and a fixed actions bar at the top on desktop',
        'Calendar: "Last day" tag on rents, hours on cards on phone; fixed the page that stayed stuck',
        'Error page with "Go to home" and a pre-filled email report',
      ],
    },
  },
  {
    version: '2026-10-18',
    it: {
      title: 'Novità di oggi',
      items: [
        'Oggetti "Con difetto" e pezzi numerati: dal tasto Segnala indichi rotti, difetti e il numero esatto del pezzo (es. pointe n° 7), con descrizione',
        'Magazzinieri: Seleziona (o pressione lunga) nella lista di carico per segnare più oggetti mancanti, rientrati in parte o rotti',
        'Nuovo foglio dei bauli a schede: Contenuto, Stato e Collegati',
        'Calendario: negli eventi di più giorni ogni card mostra solo chi lavora quel giorno; su computer fino a 3 eventi per giorno',
        'Disponibilità nello Storico più precisa: conta anche i pezzi già fuori dal magazzino',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Items "With a defect" and numbered pieces: use Report to set broken, defects and the exact piece number (e.g. moving head no. 7), with a description',
        'Warehouse workers: Select (or long press) in the loading list to mark several items missing, partly returned or broken',
        'New tabbed case sheet: Contents, Status and Linked',
        'Calendar: on multi-day events each card shows only who works that day; up to 3 events per day on desktop',
        'More accurate availability in History: it also counts pieces already out of the warehouse',
      ],
    },
  },
  {
    version: '2026-10-16',
    it: {
      title: 'Novità di oggi',
      items: [
        'Tema scuro: dal Profilo scegli Chiaro, Scuro o Automatico (predefinito, segue il dispositivo)',
        'Nuove home per admin e magazzinieri con sezioni "Oggi" e "Da vedere"; l\'uscita dall\'app ora è in fondo al Profilo',
        'Magazzinieri su computer: calendario del mese con colonna dei dettagli e timeline della settimana, in sola lettura',
        'Archivio rifatto con dettaglio e lista di carico in una colonna (computer) o in un foglio (telefono); form eventi più ordinato; assenze gestibili dall\'admin per tutti',
        'Liste di carico: Seleziona più comodo, quantità tipo 6x5, pulsanti con caricamento; notifiche non più doppie',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Dark mode: pick Light, Dark or Automatic (default, follows your device) from your Profile',
        'New home pages for admins and warehouse workers with "Today" and "Needs attention" sections; logging out is now at the bottom of the Profile',
        'Warehouse workers on desktop: month calendar with a details column and the weekly timeline, read-only',
        'Archive redesigned with details and loading list in a column (desktop) or a sheet (phone); a tidier event form; admins can manage absences for everyone',
        'Loading lists: easier selection, quantities like 6x5, buttons with progress; no more duplicate notifications',
      ],
    },
  },
  {
    version: '2026-10-14',
    it: {
      title: 'Novità di oggi',
      items: [
        '"Assegna personale" rifatta: card bianche su griglia pulita, giornata intera, ricerca del personale con i 5 più usati, e una colonna laterale per assegnare con orario preciso e nota su cosa fare. Le attività possono scavalcare la mezzanotte e montaggi/smontaggi hanno orari propri',
        'Calendario su computer: colonna laterale per creare, modificare ed eliminare eventi senza finestre, rubrica dei referenti che si ricorda i contatti, ricerca con i futuri prima, montaggi e smontaggi visibili nel giorno selezionato',
        'Magazzinieri: in home la sezione "Oggi" con gli eventi e i montaggi/smontaggi di oggi (blu e arancione), e nel calendario le proprie attività con orario e nota',
        'Nuova barra di navigazione fluttuante con la pagina attuale in rilievo, calendario da telefono rinnovato, "Assegna" anche da telefono dalla lista di carico, e per i magazzinieri le liste di carico si aprono su "Tutte"',
        'Notifiche: avviso a chi viene assegnato o cambia orario, una sola notifica per la lista di carico modificata, popup delle assenze solo dopo il caricamento',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        '"Assign staff" redesigned: white cards on a clean grid, the whole day, staff search with the 5 most used, and a side column to assign with exact hours and a note on what to do. Tasks can go past midnight and setup/teardown have their own hours',
        'Calendar on desktop: side column to create, edit and delete events without pop-ups, a contacts directory that remembers contacts, search with upcoming first, setups and teardowns visible on the selected day',
        'Warehouse workers: a "Today" section on the home page with today\'s events and setups/teardowns (blue and orange), and their own tasks with hours and note in the calendar',
        'New floating navigation bar with the current page raised, refreshed phone calendar, "Assign" from your phone inside the loading list, and workers\' loading lists open on "All"',
        'Notifications: alert for whoever is assigned or has a time change, a single notification for an edited loading list, absence pop-ups only after loading',
      ],
    },
  },
  {
    version: '2026-10-06',
    it: {
      title: 'Novità di oggi',
      items: [
        'Liste di carico: selezione multipla ridisegnata (su telefono bottoni flottanti più chiari, furgone assegnato da un elenco, cambia stato in blocco), liste collassabili per non scorrere sempre tutto, le nuove compaiono in cima e la lista principale non si elimina più per sbaglio (solo rinominare)',
        'Si può segnalare un\'assenza di poche ore invece di tutta la giornata, e l\'admin può registrarne una per conto di un magazziniere dalla sua pagina ore di lavoro',
        '"Assegna personale" ricorda settimana e filtri se si esce e si torna, ora mostra l\'orario sopra le colonne, e su un evento di più giorni si può impostare un orario diverso per ciascun giorno (si vede anche in calendario e nella lista di carico)',
        'I rent/install scaduti non restano più nascosti: saltano in cima alla lista eventi, arancioni, con un promemoria dedicato per non dimenticarsi di chiuderli',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Loading lists: redesigned multi-select (clearer floating buttons on phone, vehicle assignment from a list, bulk status change), collapsible lists so you don\'t always scroll through everything, new lists show up first, and the main list can no longer be deleted by mistake (only renamed)',
        'You can report an absence of just a few hours instead of a whole day, and admins can log one on a warehouse worker\'s behalf from their hours page',
        '"Assign staff" remembers the week and filters you had open, now shows the time above the columns, and a multi-day event can have different hours set for each day (also reflected in the calendar and the loading list)',
        'Expired rent/installs no longer stay hidden: they jump to the top of the events list, in orange, with a dedicated reminder so closing them doesn\'t get forgotten',
      ],
    },
  },
  {
    version: '2026-10-04',
    it: {
      title: 'Novità di oggi',
      items: [
        'Il calendario ha una nuova sezione "Assegna personale": una timeline settimanale con le ore per assegnare i magazzinieri (anche esterni) a eventi, montaggi/smontaggi e rent/install con l\'orario preciso',
        'Si possono assegnare anche furgoni esterni (noleggiati) nella lista di carico, non solo quelli di flotta',
        'Furgoni e oggetti importanti possono avere scadenze (assicurazione, revisione, bollo...) con promemoria automatico in calendario',
        'Gli eventi possono avere un orario di inizio e fine preciso, non solo "tutto il giorno"',
        'Il calendario del magazziniere ora si legge come quello admin: card con il nome dell\'evento, anteprima al tocco, rent/install lunghi solo su inizio e fine',
        'Nella home del magazziniere, l\'evento a cui sei assegnato è evidenziato in rosso con il tag "Assegnato a te"',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'The calendar has a new "Assign staff" section: a weekly hourly timeline to assign warehouse staff (including external people) to events, setup/teardown and rent/install, with precise times',
        'External (rented) vans can now be assigned in the loading list, not just fleet ones',
        'Vans and important items can now have deadlines (insurance, inspection, road tax...) with an automatic calendar reminder',
        'Events can now have a precise start and end time, not just "all day"',
        'The warehouse calendar now looks like the admin one: cards with the event name, a tap-to-preview, long rents/installs only on start and end day',
        'On the warehouse home page, the event you\'re assigned to is highlighted in red with an "Assigned to you" tag',
      ],
    },
  },
  {
    version: '2026-09-17',
    it: {
      title: 'Novità di oggi',
      items: [
        'Promemoria: il modulo "Ore di lavoro" è attivabile per tutta la squadra',
        'Furgoni: l\'avviso "occupato" ora scatta se il furgone è già caricato su un altro evento, e dice sempre su quale evento',
        'Liste di carico: se aggiungi un oggetto già impegnato su un altro evento nello stesso periodo, un avviso te lo dice subito — puoi aggiungere solo il disponibile o procedere comunque',
        'Magazzino: nuova pagina "Storico e disponibilità" per ogni oggetto — cronologia completa, verifica la disponibilità per una data a piacere, e crea subito una lista di carico con quell\'oggetto già dentro',
        'Magazzino: ora si può segnare il peso e il consumo di picco sugli oggetti importanti',
        'Il documento di trasporto (PDF della lista di carico) è più curato: date e firme più chiare',
        'La card di un evento mostra Pronti/Caricati/Rientrati con il conteggio invece di restare ferma su "in lista"; gli eventi di più giorni mostrano l\'intervallo di date',
        'Un avviso in alto ti dice quando c\'è una versione nuova dell\'app pronta',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Reminder: the "Work hours" module is activatable by default for the whole team',
        'Vehicles: the "busy" warning now triggers when a vehicle is already loaded on another event, and always names which event',
        'Loading lists: adding an item already committed to another event in the same period now warns you right away — add just what\'s free, or go ahead anyway',
        'Warehouse: new "History and availability" page for each item — full history, check availability for any date, and create a loading list with that item already in it',
        'Warehouse: you can now record weight and peak power draw on important items',
        'The transport document (loading list PDF) is more polished: clearer dates and signatures',
        'An event card now shows Ready/Loaded/Returned with counts instead of staying stuck on "in list"; multi-day events show the date range',
        'A banner at the top tells you when a new app version is ready',
      ],
    },
  },
  {
    version: '2026-09-15',
    it: {
      title: 'Novità di oggi',
      items: [
        'Ore di lavoro: ogni persona ha ora una pagina propria con ore, assenze e ferie',
        'Le assenze si possono modificare (non solo cancellare) — chi le ha segnalate viene avvisato se cambi le date',
        'I furgoni si possono eliminare per davvero, non solo disattivare',
        'Un indicatore in alto avvisa quando sei offline — le modifiche si salvano comunque e partono al ritorno della rete',
      ],
    },
    en: {
      title: "Today's updates",
      items: [
        'Work hours: everyone now has their own page with hours, absences and vacation days',
        "Absences can be edited (not just deleted) — whoever reported one is notified if you change the dates",
        'Vehicles can now be deleted for real, not just deactivated',
        'A banner at the top warns you when you\'re offline — changes still save and go out once you\'re back online',
      ],
    },
  },
]
