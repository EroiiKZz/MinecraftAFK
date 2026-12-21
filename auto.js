// Automatismes sans personne devant la page : /login quand le serveur le demande, clic dans le menu du lobby
const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/§./g, '').toLowerCase()

// Expulsions après lesquelles revenir tout seul serait inutile ou malvenu : ban, inactivité, mauvaise version, mot de passe, jeu ouvert ailleurs
const finalKick = text => /\bban(ni|nie|nis|ned)?\b|whitelist|white-list|liste blanche|\bafk\b|inacti[fv]|\bidl(e|ing)\b|another location|autre (endroit|emplacement|lieu)|outdated|incompatib|mot de passe|password/.test(norm(text))

// Attente avant chaque nouvel essai, puis abandon (null) au bout d'une heure sans succès
const retryDelay = (tries, elapsed) => elapsed > 3600e3 ? null : [15e3, 30e3, 60e3][Math.min(tries, 2)]

const itemName = item => item?.customName ?? item?.componentMap?.get('item_name')?.data
// « Connexion » trouve « CONNEXION À VIKINGCRAFT » mais pas « Déconnexion »
function findItem (slots, wanted, plain) {
  const w = norm(wanted).trim()
  return w ? slots.findIndex(it => itemName(it) != null && (' ' + norm(plain(itemName(it))).replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ').includes(' ' + w.replace(/[^\p{L}\p{N}]+/gu, ' '))) : -1
}

// b : le bot ; server() : ses réglages du moment ; alive() : faux dès qu'une autre connexion l'a remplacé
function autopilot (b, { server, alive, plain, say, onRefused }) {
  let armed = false // au lobby sans l'avoir demandé : le menu peut être cliqué
  let moved = -Infinity // dernier départ voulu (clic dans un menu, /hub) : le monde qui s'ouvre ensuite est le bon
  let logins = 0, lastLogin = -Infinity, joined = -Infinity, announced = false
  let first = null

  function clickMenu () {
    if (!alive() || !armed || !server().menuItem || Date.now() - moved < 15000) return // un clic vient d'être fait : on lui laisse le temps
    const w = b.currentWindow
    if (w) {
      const slot = findItem(w.slots.slice(0, w.inventoryStart), server().menuItem, plain)
      if (slot < 0) return
      moved = Date.now()
      if (!announced) say(`Clic automatique sur « ${plain(itemName(w.slots[slot]))} »`)
      announced = true
      return b.clickWindow(slot, 0, 0).catch(() => {}) // serveur de jeu encore fermé : nouvel essai au prochain passage
    }
    // Pas de menu : la boussole du lobby l'ouvre (elle a un nom, pas une boussole normale)
    const compass = b.inventory.slots.slice(36, 45).findIndex(it => it?.name === 'compass' && it.customName != null)
    if (compass >= 0) { b.setQuickBarSlot(compass); b.activateItem() }
  }

  // Un paquet « login » arrive à la connexion et à chaque changement de serveur derrière le proxy
  b._client.on('login', () => {
    joined = Date.now()
    armed = joined - moved > 15000
    moved = -Infinity
    logins = 0
    announced = false
    b.currentWindow = null // un menu de l'ancien serveur n'existe plus
    clearTimeout(first)
    first = setTimeout(clickMenu, 6000)
  })
  b.on('windowOpen', () => setTimeout(clickMenu, 500))
  const timer = setInterval(clickMenu, 30000)
  b.on('end', () => { clearInterval(timer); clearTimeout(first) })

  return {
    moved: () => { moved = Date.now() },
    // Le serveur écrit « /login … » : on répond, 2 fois au plus par arrivée
    prompt (text) {
      const now = Date.now()
      if (!/\/login(?![a-z])/i.test(text) || !server().password || now - joined > 180000 || now - lastLogin < 8000 || logins > 2) return
      lastLogin = now
      if (++logins > 2) return onRefused()
      setTimeout(() => {
        if (!alive()) return
        b.chat(`/login ${server().password}`)
        say('Mot de passe envoyé automatiquement')
      }, 1000)
    }
  }
}

module.exports = { norm, finalKick, retryDelay, findItem, autopilot }
