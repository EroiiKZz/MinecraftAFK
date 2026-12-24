/* global itemIcon, ASSETS, View3D, askActivity, renderActivity, showWelcome */
const $ = id => document.getElementById(id)
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...children)
  return e
}
const TEXTURES = ASSETS + 'textures/'
const STEVE = TEXTURES + 'entity/player/wide/steve.png'

/* ---------- Liaison avec server.js ---------- */
let ws, state = { window: null, slots: [], held: 0 }
function connectWs () {
  ws = new WebSocket(`ws://${location.host}`)
  ws.onmessage = e => { const m = JSON.parse(e.data); handlers[m.type]?.(m) }
  ws.onclose = () => { setStatus('site arrêté, relance npm start'); setTimeout(connectWs, 2000) }
}
const send = m => ws?.readyState === 1 && ws.send(JSON.stringify(m))
const handlers = {
  welcome: m => showWelcome(m.summary),
  activity: m => renderActivity(m.summary),
  scene: m => View3D.setScene(m),
  entities: m => View3D.setEntities(m.list),
  init (m) { sayPresence(true); applyView(); $('log').replaceChildren(); lastDay = ''; missed = 0; $('newer').hidden = true; pinned = noOlder = false; loadingOlder = true; m.history.forEach(addLine); missed = 0; $('newer').hidden = true; loadingOlder = false; pinned = true; toBottom(); setStatus(m.status, m.since) },
  servers (m) { ({ servers, current, versions, proxyVersions, parloirIds } = m); renderServers(m.last); if (view === 'activite') askActivity() }, // à l'ouverture, le serveur choisi n'est connu qu'ici
  saved (m) { $('serverSel').value = m.id; fillForm(null); updateConnection() },
  error: m => toast(m.message),
  searchResults: renderResults,
  older: m => addOlder(m.lines),
  chat (m) { addLine(m); if (m.alert) notify(m.html) },
  hud: renderHud,
  status: m => setStatus(m.status, m.since),
  health: renderVitals,
  sky (m) { sky = { time: m.time, at: Date.now() }; renderClock() },
  inventory (m) { state = m; renderInventory() },
  completions: showCompletions
}
let toastTimer
function toast (text) {
  const t = $('toast')
  t.textContent = text
  t.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { t.hidden = true }, 6000)
}

/* ---------- Vues ---------- */
// L'adresse porte la vue (#activite) : précédent, suivant et marque-pages marchent. « sac » et « joueurs » n'existent que sur téléphone.
const VIEWS = ['direct', 'sac', 'joueurs', 'activite', 'vue3d', 'serveurs']
let view = null
function go (v) { // tout de suite, sans attendre « hashchange » : la vue doit être visible pour recevoir le focus
  if (view === v) return
  location.hash = v
  applyView()
}
const askScene = () => send({ type: 'view3d', on: view === 'vue3d' && !document.hidden, radius: View3D.radius() })
function applyView () {
  view = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'direct'
  document.body.dataset.view = view
  for (const a of $('nav').children) {
    if (a.dataset.nav === view) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  }
  dockChat()
  if (view === 'activite') askActivity()
  View3D.show(view === 'vue3d')
  askScene()
  if (pinned) toBottom()
}
// Un seul chat, le même partout : il passe à côté de la vue 3D quand elle est ouverte, avec ses filtres, sa recherche et la saisie en cours
function dockChat () {
  const home = view === 'vue3d' ? $('chatDock') : $('direct')
  if ($('chat').parentNode !== home) home.prepend($('chat'))
}
function setChat3d (on) {
  localStorage.chat3d = on ? '1' : '0'
  document.body.classList.toggle('nochat', !on)
  $('chatToggle').setAttribute('aria-pressed', on)
  if (on && pinned) toBottom()
}
$('chatToggle').onclick = () => setChat3d(document.body.classList.contains('nochat'))
// Écrire : dans la vue 3D on y reste, ailleurs on va au direct
const openChat = () => view === 'vue3d' ? setChat3d(true) : go('direct')
window.addEventListener('hashchange', () => { if (location.hash.slice(1) !== view) applyView() })
function setBag (on) {
  localStorage.bag = on ? '1' : '0'
  document.body.classList.toggle('nobag', !on)
  $('bagToggle').setAttribute('aria-pressed', on)
}
$('bagToggle').onclick = () => setBag(document.body.classList.contains('nobag'))
setBag(localStorage.bag !== '0')

// Présence : page visible et utilisée depuis moins de 5 min. Sinon, l'absence commence (voir Activité).
let lastInput = Date.now(), here = null
function sayPresence (force = false) {
  const now = !document.hidden && Date.now() - lastInput < 5 * 60e3
  if (now === here && !force) return
  here = now
  send({ type: 'presence', here })
}
for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) document.addEventListener(type, () => { lastInput = Date.now(); if (!here) sayPresence() }, { passive: true })
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) lastInput = Date.now()
  sayPresence()
  askScene()
})
setInterval(() => sayPresence(), 30000)

/* ---------- État de la connexion et chiffres clés ---------- */
let sky = null, since = null
function renderClock () {
  let text = '–'
  if (sky) {
    const t = (sky.time + (Date.now() - sky.at) / 50) % 24000 // 20 ticks par seconde ; 0 = 6 h
    const minutes = Math.floor((t / 1000 + 6) % 24 * 60)
    text = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  }
  $('stClock').textContent = text
}
function setStatus (s, start = null) {
  status = s
  since = start
  View3D.setConnected(!!start)
  if (s !== 'connecté') { sky = null; for (const id of ['stHealth', 'stFood', 'stLevel']) $(id).textContent = '–' }
  updateConnection()
}
function updateConnection () {
  const shown = servers.find(s => s.id === (status === 'déconnecté' ? $('serverSel').value : current)) ?? servers.find(s => s.id === $('serverSel').value)
  $('serverName').textContent = shown?.name ?? 'Aucun serveur'
  $('status').textContent = since ? `Connecté avec ${shown?.username}` : status.charAt(0).toUpperCase() + status.slice(1)
  $('stats').hidden = !since
  if (since) {
    const min = Math.floor((Date.now() - since) / 60000)
    $('stSince').textContent = min < 1 ? '< 1 min' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`
  }
  const busy = status === 'connecté' || status.endsWith('…')
  const active = busy && $('serverSel').value === current
  $('connectBtn').dataset.act2 = active ? 'disconnect' : 'connect'
  $('connectBtn').textContent = !active ? 'Se connecter' : status === 'connecté' ? 'Se déconnecter' : 'Annuler'
  $('connectBtn').classList.toggle('primary', !active)
  $('connectBtn').disabled = !servers.length
  $('srvList').querySelectorAll('.srv').forEach((row, i) => row.classList.toggle('current', servers[i]?.id === current && status === 'connecté'))
  renderClock()
}
setInterval(updateConnection, 10000)

/* ---------- Liste des serveurs ---------- */
let servers = [], current = null, versions = [], proxyVersions = [], parloirIds = [], status = '', editingId = null, formReady = false
function renderServers (last) {
  const sel = $('serverSel'), keep = sel.value
  sel.replaceChildren(...servers.map(s => new Option(`${s.name} (${s.username})`, s.id)))
  sel.value = servers.some(s => s.id === keep) ? keep : (current ?? last ?? servers[0]?.id ?? '')
  sel.hidden = servers.length < 2

  const f = $('srvForm').elements, keepParloir = f.parloir.value
  f.parloir.replaceChildren(new Option('Auto, d’après l’adresse', ''), ...parloirIds.map(id => new Option(id, id)), new Option('Aucun', '-'))
  f.parloir.value = keepParloir
  if (!f.version.options.length) f.version.replaceChildren(...[...versions].reverse().map(v => new Option(proxyVersions.includes(v) ? `${v} (via ViaProxy)` : v, v)), new Option('Détection automatique', ''))

  $('srvList').replaceChildren(...(servers.length ? servers.map(serverRow) : [el('p', { className: 'empty', textContent: 'La liste est vide. Ajoute ton premier serveur ci-dessous.' })]))
  if (!servers.length) go('serveurs')
  if (!formReady) { formReady = true; fillForm(null) } // les versions viennent d'arriver
  updateConnection()
}
function serverRow (s) {
  const details = [`${s.username} sur ${s.host}${s.port === 25565 ? '' : ':' + s.port}`, s.version ? `version ${s.version}` : 'version détectée', s.hasPassword && '/login automatique', s.reconnect && 'reconnexion automatique', s.parloirResolved && `Parloir ${s.parloirResolved}`].filter(Boolean).join(', ')
  const btn = (textContent, onclick, className = '') => el('button', { type: 'button', textContent, onclick, className })
  return el('div', { className: 'srv' }, el('div', {}, el('b', { textContent: s.name }), el('small', { textContent: details })),
    btn('Se connecter', () => { send({ type: 'connect', id: s.id }); $('serverSel').value = s.id; go('direct') }),
    btn('Modifier', () => { fillForm(s); $('srvForm').scrollIntoView({ block: 'nearest' }); $('srvForm').elements.name.focus() }),
    btn('Supprimer', () => { if (confirm(`Supprimer « ${s.name} » de la liste ?`)) { send({ type: 'deleteServer', id: s.id }); if (editingId === s.id) fillForm(null) } }, 'danger'))
}
function fillForm (s) {
  editingId = s?.id ?? null
  $('formTitle').textContent = s ? `Modifier « ${s.name} »` : 'Ajouter un serveur'
  $('newSrv').hidden = !s
  const f = $('srvForm').elements
  for (const k of ['name', 'host', 'username', 'parloir']) f[k].value = s?.[k] ?? ''
  f.password.value = ''
  f.password.placeholder = s?.hasPassword ? 'Enregistré, vide pour le garder' : 'Pour le /login automatique'
  f.menuItem.value = s ? s.menuItem : 'Connexion'
  f.reconnect.checked = s ? s.reconnect : true
  f.forgetPassword.checked = false
  $('forget').hidden = !s?.hasPassword
  f.port.value = s?.port ?? 25565
  f.version.value = s ? s.version : (f.version.options[0]?.value ?? '')
}
$('connectBtn').onclick = () => send({ type: $('connectBtn').dataset.act2, id: $('serverSel').value })
$('serverSel').onchange = () => { updateConnection(); if (view === 'activite') askActivity() }
$('newSrv').onclick = () => fillForm(null)
$('srvForm').onsubmit = e => {
  e.preventDefault()
  send({ type: 'saveServer', server: { id: editingId, ...Object.fromEntries(new FormData(e.target)) } })
}

/* ---------- Chat ---------- */
const HOUR = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
const FULL = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'medium' })
const SHORT = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
let lastDay = '', missed = 0, pinned = true // pinned : on suit le bas du chat

function headEl (name, skin, tag = 'i') {
  const h = el(tag, { className: 'head' })
  h.style.setProperty('--skin', `url(${skin ?? STEVE})`)
  if (tag === 'button') { h.type = 'button'; h.title = `Écrire à ${name}`; h.setAttribute('aria-label', h.title); h.onclick = () => whisper(name) }
  return h
}
function whisper (name) {
  openChat()
  $('input').value = `/msg ${name} `
  $('input').focus()
  hideCompletions()
}
function messageEl (m, format) {
  const row = el('div', { className: 'msg' + (m.alert ? ' alert' : '') + (m.head ? ' who' : '') }, el('time', { textContent: m.time ? format.format(m.time) : '', title: m.time ? FULL.format(m.time) : '' }))
  if (m.head) row.append(headEl(m.head.name, m.head.skin, 'button'))
  row.append(el('div', { innerHTML: m.html }))
  return row
}
function addLine (m) {
  const log = $('log')
  const day = DAY.format(m.time)
  if (day !== lastDay) { lastDay = day; log.append(el('div', { className: 'day', textContent: day })) }
  const row = messageEl(m, HOUR)
  row.dataset.n = m.n
  log.append(row)
  while (pinned && log.children.length > 1000) { log.firstChild.remove(); noOlder = false } // pas pendant qu'on relit plus haut
  if (pinned) toBottom()
  else if (row.offsetParent) { $('newer').hidden = false; $('newer').textContent = ++missed > 1 ? `${missed} nouveaux messages` : '1 nouveau message' }
}
// En remontant, les messages plus anciens arrivent par paquets, sans bouger ce qu'on est en train de lire
let loadingOlder = false, noOlder = false
function askOlder () {
  const first = $('log').querySelector('[data-n]')
  if (loadingOlder || noOlder || !first || $('log').hidden || $('log').scrollTop > 200) return
  loadingOlder = true
  send({ type: 'older', before: Number(first.dataset.n) })
}
function addOlder (lines) {
  const log = $('log'), first = log.querySelector('[data-n]')
  loadingOlder = false
  noOlder = !lines.length
  if (noOlder || lines.at(-1).n >= Number(first?.dataset.n)) return // réponse d'avant une reconnexion de la page
  const block = document.createDocumentFragment()
  let day = ''
  for (const m of lines) {
    if (DAY.format(m.time) !== day) { day = DAY.format(m.time); block.append(el('div', { className: 'day', textContent: day })) }
    const row = messageEl(m, HOUR)
    row.dataset.n = m.n
    block.append(row)
  }
  if (log.firstChild.className === 'day' && log.firstChild.textContent === day) log.firstChild.remove()
  const fromBottom = log.scrollHeight - log.scrollTop
  log.prepend(block)
  log.scrollTop = log.scrollHeight - fromBottom
  askOlder() // un filtre peut cacher tout le paquet
}
for (const b of $('filters').children) {
  b.onclick = () => {
    for (const o of $('filters').children) o.setAttribute('aria-pressed', o === b)
    $('log').dataset.filter = b.dataset.filter
    showResults(false)
    missed = 0
    $('newer').hidden = true
    toBottom()
  }
}
function toBottom () { $('log').scrollTop = $('log').scrollHeight }
$('newer').onclick = toBottom
$('log').onscroll = () => {
  const log = $('log')
  pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 40
  if (pinned) { missed = 0; $('newer').hidden = true }
  askOlder()
}
new ResizeObserver(() => { if (pinned) toBottom() }).observe($('log')) // la barre d'action ou la fenêtre change la hauteur
document.fonts.addEventListener('loadingdone', () => { if (pinned) toBottom() }) // la police arrive après les messages et change leur hauteur

// Recherche : remplace le chat par les résultats, du plus récent au plus ancien
function showResults (on) {
  $('results').hidden = !on
  $('log').hidden = on
  $('backToChat').hidden = !on
  $('newer').hidden = on || !missed
}
$('searchForm').onsubmit = e => {
  e.preventDefault()
  const query = $('search').value.trim()
  if (!query) return showResults(false)
  $('results').replaceChildren(el('p', { textContent: 'Recherche…' }))
  showResults(true)
  send({ type: 'search', id: $('serverSel').value, query })
}
$('backToChat').onclick = () => { $('search').value = ''; showResults(false) }
$('search').onkeydown = e => { if (e.key === 'Escape') $('backToChat').onclick() }
function renderResults (m) {
  const head = m.total
    ? `${m.total} message${m.total > 1 ? 's' : ''} avec « ${m.query} » sur ${m.server}` + (m.total > m.results.length ? `, les ${m.results.length} plus récents` : '')
    : `Aucun message avec « ${m.query} » sur ${m.server}.`
  $('results').replaceChildren(el('p', { textContent: head }), ...m.results.map(r => {
    const row = messageEl(r, SHORT)
    row.title = r.source === 'parloir' ? 'Historique de Parloir' : 'Logs du site'
    return row
  }))
  $('results').scrollTop = 0
}

/* ---------- Saisie et autocomplétion ---------- */
const input = $('input'), sent = []
let sentPos = 0, options = [], chosen = 0, optionStart = 0, completeTimer
function hideCompletions () {
  clearTimeout(completeTimer)
  options = []
  $('completions').hidden = true
  input.setAttribute('aria-expanded', 'false')
  input.removeAttribute('aria-activedescendant')
}
const beforeCaret = () => input.value.slice(0, input.selectionStart)
input.oninput = () => {
  hideCompletions()
  const text = beforeCaret()
  if (text.startsWith('/') || /[\w@]{2,}$/.test(text)) completeTimer = setTimeout(() => send({ type: 'complete', text }), 120)
}
function showCompletions (m) {
  if (m.text !== beforeCaret() || document.activeElement !== input) return // la saisie a changé entre-temps
  options = m.matches.filter(o => o !== m.text.slice(m.start))
  if (!options.length) return hideCompletions()
  optionStart = m.start
  const skins = Object.fromEntries(players.map(p => [p.name, p.skin]))
  $('completions').replaceChildren(...options.map((o, i) => {
    const li = el('li', { id: 'opt' + i, onpointerdown: e => { e.preventDefault(); accept(i) } })
    li.setAttribute('role', 'option')
    if (o in skins) li.append(headEl(o, skins[o]))
    li.append(o)
    return li
  }))
  $('completions').hidden = false
  input.setAttribute('aria-expanded', 'true')
  choose(0)
}
function choose (i) {
  chosen = (i + options.length) % options.length
  ;[...$('completions').children].forEach((li, k) => li.setAttribute('aria-selected', k === chosen))
  $('completions').children[chosen].scrollIntoView({ block: 'nearest' })
  input.setAttribute('aria-activedescendant', 'opt' + chosen)
}
function accept (i) {
  const end = input.selectionStart, text = input.value.slice(0, optionStart) + options[i] + ' '
  input.value = text + input.value.slice(end).trimStart()
  input.setSelectionRange(text.length, text.length)
  input.oninput() // propose tout de suite l'argument suivant
}
input.onkeydown = e => {
  const step = { ArrowUp: -1, ArrowDown: 1 }[e.key]
  if (options.length) {
    if (step) { e.preventDefault(); return choose(chosen + step) }
    if (e.key === 'Tab') { e.preventDefault(); return accept(chosen) }
    if (e.key === 'Escape') { e.preventDefault(); return hideCompletions() }
  }
  if (!step) return
  e.preventDefault()
  sentPos = Math.max(0, Math.min(sent.length, sentPos + step))
  input.value = sent[sentPos] ?? ''
}
input.onblur = hideCompletions
$('send').onsubmit = e => {
  e.preventDefault()
  hideCompletions()
  if (!input.value.trim()) return
  send({ type: 'chat', text: input.value })
  if (!/^\/(login|l|register|reg|changepassword)\s/i.test(input.value.trim())) sent.push(input.value) // un mot de passe ne revient pas avec la flèche haut
  sentPos = sent.length
  input.value = ''
  input.focus()
}
// Comme en jeu : T ou / ouvre le chat, Échap ferme le menu
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input, select, textarea')) return
  if (e.key === 'Escape' && state.window) return send({ type: 'close' })
  if (e.key !== '/' && e.key.toLowerCase() !== 't') return
  e.preventDefault()
  openChat()
  input.focus()
  if (e.key === '/' && !input.value) { input.value = '/'; input.oninput() }
})

/* ---------- Serveur : barre d'action, tableau, joueurs ---------- */
let players = []
function renderHud (h) {
  $('actionBar').hidden = !h.actionBar
  $('actionBar').innerHTML = h.actionBar ?? ''
  $('sidebar').hidden = !h.sidebar
  if (h.sidebar) {
    $('sbTitle').innerHTML = h.sidebar.title
    $('sbLines').innerHTML = h.sidebar.lines.map(l => `<div class="line"><span>${l.html}</span><span class="v">${l.value}</span></div>`).join('')
  }
  $('worldEmpty').hidden = !!(h.sidebar || h.players.length)
  const same = JSON.stringify(h.players) === JSON.stringify(players)
  players = h.players
  if (!same) renderPlayers()
}
function renderPlayers () {
  const q = $('playerFilter').value.trim().toLowerCase()
  $('playersCard').hidden = !players.length
  $('playersCount').textContent = $('stPlayers').textContent = players.length
  $('players').replaceChildren(...players.filter(p => p.name.toLowerCase().includes(q)).map(p =>
    el('button', { type: 'button', title: `Écrire à ${p.name}`, onclick: () => whisper(p.name) },
      headEl(p.name, p.skin), el('span', { className: 'name', innerHTML: p.html }), el('span', { className: 'ping', textContent: p.ping != null ? `${p.ping} ms` : '' }))))
}
$('playerFilter').oninput = renderPlayers

/* ---------- Alertes : son, et notification si l'onglet est caché ---------- */
let alertsOn = localStorage.alerts === '1', audio = null, unread = 0
const unlockAudio = () => { audio ??= new AudioContext(); audio.resume() }
document.addEventListener('pointerdown', unlockAudio, { once: true }) // le navigateur bloque le son avant un premier clic
function setAlerts (on) {
  alertsOn = on
  localStorage.alerts = on ? '1' : '0'
  $('alerts').setAttribute('aria-pressed', on)
}
function beep () {
  if (!audio) return
  for (const t of [0, 0.18]) {
    const o = audio.createOscillator(), g = audio.createGain()
    o.frequency.value = 880; g.gain.value = 0.15
    o.connect(g).connect(audio.destination)
    o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.12)
  }
}
function notify (html) {
  if (!alertsOn) return
  beep()
  if (!document.hidden) return
  document.title = `(${++unread}) AFK`
  if (window.Notification?.permission === 'granted') new Notification('Minecraft', { body: el('div', { innerHTML: html }).textContent })
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { unread = 0; document.title = 'AFK' } })
$('alerts').onclick = async () => {
  if (!alertsOn && window.Notification?.permission === 'default') await Notification.requestPermission()
  unlockAudio()
  setAlerts(!alertsOn)
}
setAlerts(alertsOn)

/* ---------- Bulles et clics dans le texte du serveur ---------- */
function placeTip (e, html) {
  const tip = $('tip')
  if (tip.dataset.html !== html) { tip.innerHTML = html; tip.dataset.html = html }
  tip.style.display = 'block'
  tip.style.left = Math.max(4, Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8)) + 'px'
  tip.style.top = Math.max(4, Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8)) + 'px'
}
document.addEventListener('mousemove', e => {
  const hov = e.target.closest?.('.hov')
  if (hov) placeTip(e, hov.dataset.tip)
  else if (!e.target.closest?.('.slot')) $('tip').style.display = 'none'
})
// En http par une IP locale, le navigateur ne donne pas navigator.clipboard : ancienne méthode
function copyText (text) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text)
  const field = document.body.appendChild(el('textarea', { value: text }))
  field.select()
  document.execCommand('copy')
  field.remove()
}
document.addEventListener('click', e => {
  const target = e.target.closest?.('[data-act]')
  if (!target || getSelection().toString()) return // une sélection de texte n'est pas un clic
  const v = target.dataset.val
  if (target.dataset.act === 'run') send({ type: 'chat', text: v.startsWith('/') ? v : '/' + v })
  if (target.dataset.act === 'suggest') { input.value = v; input.focus() }
  if (target.dataset.act === 'url') window.open(v, '_blank', 'noopener')
  if (target.dataset.act === 'copy') copyText(v)
})

/* ---------- Inventaire ---------- */
function renderVitals (m) {
  for (const [id, value] of [['stHealth', Math.ceil(m.health)], ['stFood', m.food]]) {
    $(id).textContent = `${value} / 20`
    $(id).classList.toggle('low', value <= 6)
  }
  $('stLevel').textContent = m.level
}
function slotEl (item, onClick) {
  const slot = el('button', { type: 'button', className: 'slot', onclick: () => onClick(0), oncontextmenu: e => { e.preventDefault(); onClick(1) } })
  if (!item) { slot.setAttribute('aria-label', 'Case vide'); return slot }
  slot.setAttribute('aria-label', (el('div', { innerHTML: item.tip }).firstChild?.textContent || item.name) + (item.count > 1 ? `, ${item.count}` : ''))
  if (item.icon) { // item custom du pack du serveur (1re image d'une texture animée)
    const i = el('i', { className: 'icon' })
    i.style.backgroundImage = `url(${item.icon})`
    slot.append(i)
  } else {
    const img = el('img', { alt: '' })
    slot.append(img)
    itemIcon(item).then(src => src ? (img.src = src) : img.replaceWith(el('span', { className: 'txt', textContent: item.name.replace(/_/g, ' ') })))
  }
  if (item.count > 1) slot.append(el('span', { className: 'n', textContent: item.count }))
  slot.onmousemove = e => placeTip(e, item.tip)
  slot.onmouseleave = () => { $('tip').style.display = 'none' }
  return slot
}
function fillGrid (id, slots) { // garde le focus clavier sur la même case
  const at = [...$(id).children].indexOf(document.activeElement)
  $(id).replaceChildren(...slots)
  if (at >= 0) slots[at]?.focus()
}
function renderInventory () {
  const w = state.window
  const click = (area, index) => button => send({ type: 'click', area, index, button })
  $('windowCard').hidden = !w
  document.body.classList.toggle('menu', !!w) // un menu ouvert montre l'inventaire même s'il est masqué
  if (w) {
    $('windowTitle').innerHTML = w.title
    fillGrid('windowGrid', w.slots.map((it, i) => slotEl(it, click('window', i))))
  } else $('windowGrid').replaceChildren()
  fillGrid('bag', Array.from({ length: 27 }, (_, i) => slotEl(state.slots[i], click('player', i))))
  fillGrid('hotbar', Array.from({ length: 9 }, (_, i) => {
    // sans menu ouvert, un clic sur la barre rapide utilise l'objet (boussole du lobby)
    const slot = slotEl(state.slots[27 + i], w ? click('player', 27 + i) : () => send({ type: 'use', hotbar: i }))
    if (i === state.held && state.slots.length) slot.classList.add('held')
    return slot
  }))
  $('invHint').textContent = w ? 'Clic gauche et clic droit font comme en jeu.' : 'Clique sur un objet de la barre du bas pour l’utiliser.'
  $('tip').style.display = 'none'
}
$('close').onclick = () => send({ type: 'close' })

document.addEventListener('DOMContentLoaded', () => { setChat3d(localStorage.chat3d !== '0'); View3D.onAsk(askScene); connectWs(); applyView() }) // une fois activity.js et view3d.js chargés
