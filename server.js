const http = require('http')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const net = require('net')
const { spawn } = require('child_process')
require('./mutf8') // avant mineflayer : emojis et icônes des textes NBT décodés comme en Java
const mineflayer = require('mineflayer')
const { WebSocketServer } = require('ws')
// Réglages : config.json (les tiens, non suivi par git) passe devant les valeurs par défaut de config.example.json
const config = { ...require('./config.example.json'), ...(fs.existsSync(path.join(__dirname, 'config.json')) ? require('./config.json') : {}) }
const { render, esc, itemTip, senderName } = require('./chathtml')
const { suggest } = require('./complete')
const packs = require('./pack')
const { norm, finalKick, retryDelay, autopilot } = require('./auto')
const { openJournal, summarize, absences, lastSession, countItems, readSidebar, BEAT } = require('./activity')
const { watchScene, RADIUS, RADII } = require('./scene')
const { countMobs } = require('./mobs')
const { isLocal } = require('./lan')
const { openChat, fromLogs } = require('./chatlog')

// Liste des serveurs, modifiée depuis la page et enregistrée dans servers.json
const SERVERS = path.join(__dirname, 'servers.json')
const store = fs.existsSync(SERVERS) ? JSON.parse(fs.readFileSync(SERVERS, 'utf8')) : { servers: [], last: null }
for (const s of store.servers) { s.reconnect ??= true; s.menuItem ??= 'Connexion' } // serveurs enregistrés avant ces options
function saveStore () {
  fs.writeFileSync(SERVERS + '.tmp', JSON.stringify(store, null, 2), { mode: 0o600 }) // mot de passe en clair : lisible par toi seul (Linux)
  fs.renameSync(SERVERS + '.tmp', SERVERS) // un arrêt en pleine écriture ne corrompt pas la liste
}
let profile = null // serveur de la connexion en cours

// Versions plus récentes que mineflayer : le bot parle sa dernière version à ViaProxy, qui traduit vers la version du serveur
const NATIVE = mineflayer.testedVersions.at(-1)
const proxyVersions = config.proxyVersions ?? []
const allVersions = [...mineflayer.testedVersions, ...proxyVersions]
const VIAPROXY = path.join(__dirname, 'viaproxy', 'ViaProxy.jar')
const PROXY_PORT = config.viaProxyPort ?? 25570
let proxy = null
function stopProxy () {
  proxy?.kill()
  proxy = null
}
process.on('exit', stopProxy) // ViaProxy ne doit pas survivre à server.js
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit()) // SIGTERM : arrêt demandé par systemd

const sleep = ms => new Promise(r => setTimeout(r, ms))
const portOpen = port => new Promise(resolve => {
  const s = net.connect(port, '127.0.0.1', () => { s.destroy(); resolve(true) })
  s.on('error', () => resolve(false))
})

async function startProxy (p) {
  if (!fs.existsSync(VIAPROXY)) throw new Error('ViaProxy introuvable : place ViaProxy.jar dans le dossier viaproxy/ (voir README).')
  if (await portOpen(PROXY_PORT)) throw new Error(`Le port ${PROXY_PORT} est déjà pris (un ancien ViaProxy ?). Change viaProxyPort dans config.json.`)
  let lastLine = '', errorLine = '', spawnError = null
  const child = proxy = spawn('java', ['-jar', VIAPROXY, 'cli',
    '--bind-address', `127.0.0.1:${PROXY_PORT}`,
    '--backend-address', `${p.host}:${p.port}`,
    // guillemets : ViaProxy lit ses options en YAML, et 26.3 sans guillemets devient un nombre (plantage)
    '--backend-version', JSON.stringify(p.version)], { cwd: path.dirname(VIAPROXY) })
  const onOutput = d => {
    for (const line of String(d).replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(l => l.trim()).filter(Boolean)) {
      lastLine = line
      if (!errorLine && /Exception|\/ERROR\]/.test(line)) errorLine = line.replace(/^.*?\]: ?/, '')
    }
  }
  child.stdout.on('data', onOutput)
  child.stderr.on('data', onOutput)
  child.on('error', e => { spawnError = e })
  for (let i = 0; i < 60; i++) { // démarrage : 2 à 10 s
    if (spawnError) throw new Error(`Java introuvable pour lancer ViaProxy (${spawnError.message}).`)
    // ViaProxy peut planter sans s'arrêter : sa première erreur suffit pour abandonner
    if (errorLine) throw new Error(`Erreur de ViaProxy : ${errorLine}`)
    if (child.exitCode !== null) throw new Error(`ViaProxy s'est arrêté : ${lastLine}`)
    if (proxy !== child) throw new Error('Connexion annulée.')
    if (await portOpen(PROXY_PORT)) return
    await sleep(500)
  }
  throw new Error(`ViaProxy ne répond pas après 30 s : ${lastLine}`)
}

// Historique Parloir (mod Aeternum) : un fichier historique-<profil>.jsonl par profil de serveur
const parloirIds = () => {
  try { return fs.readdirSync(config.parloirDir).map(f => f.match(/^historique-(.+)\.jsonl$/)?.[1]).filter(Boolean) } catch { return [] }
}
// '' = auto, '-' = aucun, sinon le profil Parloir choisi
// shortcut: l'auto cherche l'id du profil Parloir dans l'adresse (Parloir, lui, utilise son champ « match ») ; sinon le choisir à la main
function parloirOf (s) {
  if (!config.parloirDir || s.parloir === '-') return null
  if (s.parloir) return s.parloir
  const ids = parloirIds()
  // comme Parloir : le profil qui correspond à l'adresse, sinon son profil « default »
  return ids.find(id => id !== 'default' && s.host.toLowerCase().includes(id.toLowerCase())) ?? (ids.includes('default') ? 'default' : null)
}

const serversMsg = () => ({
  type: 'servers',
  servers: store.servers.map(({ password, ...s }) => ({ ...s, hasPassword: !!password, parloirResolved: parloirOf(s) })) /* le mot de passe ne sort jamais d'ici, même vers la page */,
  current: profile?.id ?? null,
  last: store.last,
  versions: allVersions,
  proxyVersions,
  parloirIds: parloirIds()
})

// Ce qui arrive de la page est vérifié avant d'être enregistré
function cleanServer (s) {
  const host = String(s.host ?? '').trim()
  const port = Number(s.port || 25565)
  const username = String(s.username ?? '').trim()
  const version = String(s.version ?? '')
  if (!host) throw new Error('Adresse manquante.')
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port invalide (1 à 65535).')
  if (!/^[A-Za-z0-9_]{1,16}$/.test(username)) throw new Error('Pseudo invalide : 1 à 16 lettres, chiffres ou _.')
  if (version && !allVersions.includes(version)) throw new Error(`Version ${version} non gérée.`)
  const parloir = String(s.parloir ?? '')
  if (parloir && parloir !== '-' && !/^[A-Za-z0-9_-]+$/.test(parloir)) throw new Error('Profil Parloir invalide.')
  // la page ne connaît pas le mot de passe enregistré : champ vide = inchangé
  const password = s.forgetPassword ? '' : String(s.password || (store.servers.find(x => x.id === s.id)?.password ?? ''))
  if (/\s/.test(password)) throw new Error('Le mot de passe ne peut pas contenir d’espace.')
  return { id: String(s.id || crypto.randomUUID()), name: String(s.name ?? '').trim() || host, host, port, username, password, version, parloir, reconnect: !!s.reconnect, menuItem: String(s.menuItem ?? '').trim() }
}

// Seuls ces fichiers sont servis (rien d'autre du dossier : ni config, ni logs)
const PAGES = { '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'], '/icons.js': ['icons.js', 'text/javascript'], '/activity.js': ['activity.js', 'text/javascript'], '/view3d.js': ['view3d.js', 'text/javascript'], '/logo.svg': ['logo.svg', 'image/svg+xml'] }
const server = http.createServer((req, res) => {
  const m = req.url.match(/^\/pack\/([^/]+)\/([^/?]+)$/) // icônes extraites du pack de ressources du serveur
  if (m) {
    const f = packs.file(m[1], m[2])
    res.writeHead(f ? 200 : 404, f ? { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=31536000, immutable' } : {})
    return f ? fs.createReadStream(f).pipe(res) : res.end()
  }
  const page = PAGES[req.url.split('?')[0]]
  if (!page) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': page[1] + '; charset=utf-8', 'Cache-Control': 'no-cache' })
  fs.createReadStream(path.join(__dirname, 'public', page[0])).pipe(res)
})
// La page n'a pas de mot de passe : ce qui ne vient pas de cette machine ou du réseau local est coupé, même si le port est ouvert par erreur
server.on('connection', socket => { if (!isLocal(socket.remoteAddress)) socket.destroy() })
// Seule notre page peut se brancher : sans ça, n'importe quel site ouvert dans le navigateur piloterait le compte et lirait le chat
function fromOurPage ({ origin, req }) {
  try {
    const page = new URL(origin)
    return page.host === req.headers.host && (page.hostname === 'localhost' || net.isIP(page.hostname.replace(/^\[|\]$/g, '')) > 0)
  } catch { return false }
}
const wss = new WebSocketServer({ server, verifyClient: fromOurPage })

let bot = null
let status = 'déconnecté'
let since = null // début de la connexion en cours

const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg))
const broadcast = msg => wss.clients.forEach(ws => send(ws, msg))

// Logs texte : un fichier par jour dans logs/, horodaté à l'heure locale
const LOGS = path.join(__dirname, 'logs')
fs.mkdirSync(LOGS, { recursive: true })
const chat = openChat(path.join(__dirname, 'chat.jsonl'), { seed: fromLogs(LOGS, esc) }) // chatlog.js : survit aux redémarrages
const PAGE = 300 // messages envoyés à la fois : à l'ouverture, puis en remontant le chat
// Mots de passe à masquer partout : ceux des serveurs, et ceux tapés à la main dans le chat (un serveur peut les renvoyer)
const typed = new Set()
function mask (text) {
  // moins de 4 caractères : non masqué, ça masquerait du texte normal
  for (const s of [...store.servers.map(s => s.password), ...typed]) if (s?.length >= 4) text = text.replaceAll(s, '****').replaceAll(esc(s), '****')
  return text
}
function writeLog (text) {
  const now = new Date().toLocaleString('sv-SE') // « 2026-12-21 11:13:58 »
  // {Nom du serveur} : la recherche retrouve les lignes de chaque serveur
  fs.appendFileSync(path.join(LOGS, now.slice(0, 10) + '.log'), `[${now.slice(11)}] ${profile ? `{${profile.name}} ` : ''}${mask(text)}\n`)
}

// Recherche dans l'historique d'un serveur : logs du site + historique Parloir. Sans accents ni majuscules.
// shortcut: relit les fichiers à chaque recherche (~0,5 s pour 30 Mo) ; mettre en cache si l'historique grossit beaucoup
function search (s, query) {
  const q = norm(query.trim())
  if (!q) return { total: 0, results: [] }
  const results = []
  const heads = s.id === profile?.id ? skins() : {}
  for (const f of fs.readdirSync(LOGS).filter(f => /^\d{4}-\d\d-\d\d\.log$/.test(f))) {
    for (const line of fs.readFileSync(path.join(LOGS, f), 'utf8').split('\n')) {
      const m = line.match(/^\[(\d\d:\d\d:\d\d)\] \{(.+?)\} (.*)$/)
      if (m && m[2] === s.name && norm(m[3]).includes(q)) results.push({ time: new Date(`${f.slice(0, 10)}T${m[1]}`).getTime(), source: 'site', html: esc(m[3]), head: headOf(m[3], heads) })
    }
  }
  const id = parloirOf(s)
  const file = id && path.join(config.parloirDir, `historique-${id}.jsonl`)
  if (file && fs.existsSync(file)) {
    // Journal Parloir : « en-tête<TAB>message » ; un en-tête « replaces » remplace un message plus ancien (empilement x2…)
    const kept = new Map()
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const tab = line.indexOf('\t')
      if (tab < 0) continue
      let head
      try { head = JSON.parse(line.slice(0, tab)) } catch { continue }
      if (head.replaces) kept.delete(head.replaces)
      if (head.id != null) kept.set(head.id, line.slice(tab + 1))
    }
    const pk = packs.forServer(s.id)
    for (const payload of kept.values()) {
      let e
      try { e = JSON.parse(payload) } catch { continue }
      if (!e.raw || !norm(e.raw).includes(q)) continue
      let html
      try { html = render(e.body, pk) } catch { html = esc(e.raw) }
      results.push({ time: e.time ?? 0, source: 'parloir', head: headOf(e.raw, heads), html: html + (e.count > 1 ? ` <i style="color:#aaa">x${e.count}</i>` : '') })
    }
  }
  results.sort((a, b) => b.time - a.time)
  return { total: results.length, results: results.slice(0, 300).map(r => ({ ...r, html: mask(r.html) })) }
}

// Tête affichée devant un message : son auteur, s'il est en ligne
const skinOf = p => /^https?:\/\/textures\.minecraft\.net\/texture\/[0-9a-f]+$/.test(p.skinData?.url ?? '') ? p.skinData.url : null // skin officiel envoyé par le serveur
const skins = () => Object.fromEntries(Object.values(bot?.players ?? {}).map(p => [p.username, skinOf(p)]))
function headOf (text, heads) {
  const name = senderName(text, heads)
  return name ? { name, skin: heads[name] } : null
}

function log (html, text, alert = false, head = null) {
  const line = chat.add({ html: mask(html), alert, head, time: Date.now() })
  if (alert) note({ k: 'mention', text: mask(text), head })
  broadcast({ type: 'chat', ...line })
  writeLog((alert ? '[!] ' : '') + text)
}

// Journal d'activité (activity.js) : état de la connexion, coupures, mentions, niveau et inventaire
const journal = openJournal(path.join(__dirname, 'activity.jsonl'))
const note = e => { const s = profile?.id ?? store.last; if (s) journal.add({ s, ...e }) }
let lastState = null, gameSince = 0, cutReason = null, inventoryDirty = false, lastLevel = null
// Au lobby, la barre rapide contient la boussole du serveur (elle a un nom, pas une boussole normale)
const atLobby = () => bot.inventory.slots.slice(36, 45).some(it => it?.name === 'compass' && it.customName != null)
const sidebarText = html => html.replace(/<[^>]*>/g, '') // le texte tel que la page l'affiche
function sidebar () {
  const sb = bot.scoreboard.sidebar
  return readSidebar(sb ? sb.items.map(i => sidebarText(`${msgHTML(i.displayName)} | ${scoreHTML(sb.name, i.name, i.value)}`)) : [])
}
// Solde de tickets AFK, écrit au même rythme que le reste, et juste avant une baisse pour ne perdre aucun gain
let ticketsSeen = null, ticketsNoted = null // { server, v }
function noteTickets () {
  if (!ticketsSeen || (ticketsNoted?.server === ticketsSeen.server && ticketsNoted.v === ticketsSeen.v)) return
  journal.add({ s: ticketsSeen.server, k: 'tickets', v: ticketsSeen.v })
  ticketsNoted = ticketsSeen
}
function readTickets () {
  const v = sidebar().tickets
  if (!v) return // ligne absente hors de la zone, ou 0 le temps que le serveur charge le solde
  if (ticketsSeen && (ticketsSeen.server !== profile.id || v < ticketsSeen.v)) noteTickets()
  ticketsSeen = { server: profile.id, v }
}
function currentState () {
  if (status === 'connecté' && bot?.entity) return atLobby() ? 'lobby' : sidebar().zone ? 'afk' : 'jeu'
  return byUser ? 'arret' : 'coupe'
}
function noteState (beat = false) {
  if (!(profile?.id ?? store.last)) return
  const v = currentState()
  if (v !== lastState || beat) note({ k: 'state', v })
  const inGame = v === 'jeu' || v === 'afk'
  if (inGame !== (lastState === 'jeu' || lastState === 'afk')) gameSince = inGame ? Date.now() : 0
  lastState = v
  // en jeu depuis 15 s : l'inventaire et le niveau du monde sont arrivés, ce ne sont plus ceux du lobby
  if (!inGame || Date.now() - gameSince < 15000) return
  readTickets()
  if (bot.experience?.level != null && bot.experience.level !== lastLevel) note({ k: 'level', v: lastLevel = bot.experience.level })
  if (beat && inventoryDirty) {
    inventoryDirty = false
    note({ k: 'inv', v: countItems(playerSlots().map(it => it && { name: it.name, count: it.count, label: itemLabel(it), icon: itemJSON(it).icon ?? undefined })) })
  }
}
const itemLabel = item => { try { return item.customName != null ? require('prismarine-chat')(bot.registry).fromNotch(item.customName).toString().replace(/§./g, '') : undefined } catch { return undefined } }
// Mobs des spawners comptés depuis le dernier relevé
let mobs = null // { server, take, around }
function noteMobs () {
  noteTickets()
  const v = mobs?.take()
  if (v) journal.add({ s: mobs.server, k: 'mobs', v })
}
process.on('exit', noteMobs)
setInterval(() => { noteState(true); noteMobs() }, BEAT)
setInterval(noteState, 5000)

// Absence : personne devant la page (aucune page ouverte et active). Elle commence quand la dernière page active s'en va.
let present = false
{ // site arrêté pendant que la page était ouverte : l'absence commence au dernier relevé
  const all = journal.entries(), last = all.findLast(e => e.k === 'away' || e.k === 'back')
  if (last?.k === 'back') journal.add({ k: 'away', t: all.at(-1).t })
}
function updatePresence () {
  const here = [...wss.clients].some(ws => ws.here && ws.readyState === 1)
  if (here === present) return
  present = here
  noteState(true) // inventaire et niveau exacts au départ et au retour
  noteMobs()
  journal.add({ k: here ? 'back' : 'away' })
  const last = here && absences(journal.entries()).at(-1)
  if (last && Date.now() - last.to < 1000) broadcast({ type: 'welcome', summary: activity('absence', store.last) })
}
// Bilan demandé par la page : 24 h, 7 ou 30 jours, connexion en cours ou dernière absence
function activity (range, id) {
  noteMobs()
  const now = Date.now()
  let from = now - ({ week: 7, month: 30 }[range] ?? 1) * 864e5, to = now
  if (range === 'absence') {
    const last = absences(journal.entries()).at(-1)
    if (!last) return { range, empty: true }
    ;({ from, to } = last)
  }
  if (range === 'session') {
    const last = lastSession(journal.entries(), id, now)
    if (!last) return { range, empty: true }
    from = last.from
    to = last.to ?? now
  }
  const here = mobs?.server === id && bot && currentState() === 'jeu'
  return { range, ...summarize(journal.entries(), id, from, to), around: here ? mobs.around() : null }
}

const sys = text => log(`<i style="color:#aaa">» ${esc(text)}</i>`, '» ' + text)
let pack = null // icônes du pack de ressources du serveur en cours
const msgHTML = m => { try { return m?.json ? render(m.json, pack) : esc(String(m)) } catch { return esc(String(m)) } }

// Alerte : ton pseudo ou un mot de config.alertWords (MP…), sauf tes propres messages
let lastSent = { text: '', at: 0 }
let spawnedAt = 0
function isAlert (text, sender) {
  if (sender && sender === bot?.player?.uuid) return false
  if (Date.now() - spawnedAt < 10000) return false // messages de bienvenue / connexion
  // shortcut: l'écho de ce qu'on vient d'envoyer (< 3 s) est ignoré ; si le serveur reformate le message, il peut alerter
  if (Date.now() - lastSent.at < 3000 && lastSent.text && text.includes(lastSent.text)) return false
  const t = text.toLowerCase()
  return [profile.username, ...(config.alertWords ?? [])].some(w => t.includes(w.toLowerCase()))
}

function setStatus (s) {
  status = s
  since = s === 'connecté' ? Date.now() : null
  broadcast({ type: 'status', status, since })
  noteState()
}

// Texte Minecraft (JSON, NBT ou chaîne) -> HTML coloré
function textHTML (value) {
  if (value == null) return null
  try { return render(require('prismarine-chat')(bot.registry).fromNotch(value).json, pack) } catch { return esc(value) }
}

// Tête décorative (menus des serveurs) : l'adresse du skin est en base64 dans le profil
function headSkin (profile) {
  const value = JSON.stringify(profile ?? null).match(/"value":"([A-Za-z0-9+/=]{40,})"/)?.[1]
  return Buffer.from(value ?? '', 'base64').toString().match(/https?:\/\/textures\.minecraft\.net\/texture\/[0-9a-f]+/)?.[0]
}

// Bulle d'un item de l'inventaire ou d'un menu : même rendu que les items partagés dans le chat
function itemJSON (item) {
  if (!item) return null
  const Chat = require('prismarine-chat')(bot.registry)
  const json = v => { try { return Chat.fromNotch(v).json } catch { return String(v) } }
  const comp = name => item.componentMap?.get(name)?.data
  const ench = name => {
    const list = item.componentMap ? comp(name)?.enchantments : name === 'enchantments' && item.enchants?.map(e => ({ name: e.name, level: e.lvl }))
    return Array.isArray(list) && list.length ? Object.fromEntries(list.map(e => [e.name ?? bot.registry.enchantments[e.id]?.name ?? String(e.id), e.level])) : undefined
  }
  const components = {
    custom_name: item.customName != null ? json(item.customName) : undefined,
    item_name: comp('item_name') != null ? json(comp('item_name')) : undefined,
    lore: Array.isArray(item.customLore) ? item.customLore.map(json) : undefined,
    enchantments: ench('enchantments'),
    stored_enchantments: ench('stored_enchantments'),
    damage: comp('damage'),
    max_damage: comp('max_damage'),
    unbreakable: item.componentMap?.has('unbreakable') ? {} : undefined
  }
  return {
    name: item.name,
    count: item.count,
    icon: pack?.items[comp('item_model')] ?? null, // item custom du pack
    color: comp('potion_contents')?.customColor ?? comp('dyed_color') ?? undefined, // potion ou cuir teint
    skin: item.name === 'player_head' ? headSkin(comp('profile') ?? item.nbt) : undefined,
    tip: itemTip({ id: 'minecraft:' + item.name, count: 1, components }, pack)
  }
}

// 36 slots du joueur (27 sac + 9 barre) ; fenêtre ouverte : mineflayer ne les met à jour que dans la fenêtre
function playerSlots () {
  const w = bot.currentWindow
  return w ? w.slots.slice(w.inventoryStart, w.inventoryStart + 36) : bot.inventory.slots.slice(9, 45)
}
function inventoryState () {
  if (!bot?.inventory) return { type: 'inventory', window: null, slots: [], held: 0 }
  const w = bot.currentWindow
  return {
    type: 'inventory',
    held: bot.quickBarSlot,
    // fenêtre ouverte (menu du lobby, coffre…) : ses slots + l'inventaire du joueur à la suite
    window: w ? { title: textHTML(w.title) ?? esc(w.type), size: w.inventoryStart, slots: w.slots.slice(0, w.inventoryStart).map(itemJSON) } : null,
    slots: playerSlots().map(itemJSON)
  }
}

let pending = null
function pushInventory () { // regroupe les rafales de updateSlot
  inventoryDirty = true
  clearTimeout(pending)
  pending = setTimeout(() => broadcast(inventoryState()), 50)
}

// Bandeau : barre d'action (effacée après 10 s sans mise à jour), tableau de droite, barres de boss
let actionBar = null, actionBarTimer = null
function hudState () {
  if (status !== 'connecté') return { type: 'hud', actionBar: null, sidebar: null, players: [] }
  const sb = bot.scoreboard.sidebar
  return {
    type: 'hud',
    actionBar,
    sidebar: sb ? { title: msgHTML(sb.title), lines: sb.items.map(i => ({ html: msgHTML(i.displayName), value: scoreHTML(sb.name, i.name, i.value) })) } : null,
    players: playersList()
  }
}
// Liste Tab : nom affiché par le serveur (grade, icônes), sinon préfixe + nom de l'équipe ; tri comme le jeu (équipe puis pseudo)
function playersList () {
  return Object.values(bot.players).filter(p => p.listed !== false).map(p => {
    const team = bot.teamMap[p.username]
    const custom = p.displayName && p.displayName.toString() !== p.username
    return {
      name: p.username,
      // team.displayName() de mineflayer ne met pas à jour .json : on assemble préfixe + pseudo + suffixe
      html: custom || !team ? msgHTML(p.displayName ?? p.username)
        : render({ text: '', extra: [team.prefix?.json ?? '', { text: p.username, color: team.color ?? undefined }, team.suffix?.json ?? ''] }, pack),
      ping: p.ping,
      skin: skinOf(p),
      sort: (team?.team ?? '') + '\u0000' + p.username.toLowerCase()
    }
  }).sort((a, b) => a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0).map(({ sort, ...p }) => p)
}
// Format des nombres du tableau (1.20.3+), que mineflayer ignore : vide (le plus courant), stylé ou remplacé par un texte
const numberFormats = {} // objectif, ou objectif + ligne -> { format, styling }
function scoreHTML (objective, item, value) {
  const nf = numberFormats[objective + '\u0000' + item] ?? numberFormats[objective]
  if (!nf || nf.format == null) return esc(value)
  if (nf.format === 0) return ''
  try {
    const styling = require('prismarine-nbt').simplify(nf.styling)
    return nf.format === 1 ? render({ text: String(value), ...styling }, pack) : render(styling, pack)
  } catch { return esc(value) }
}
let pendingHud = null
function pushHud () {
  clearTimeout(pendingHud)
  pendingHud = setTimeout(() => broadcast(hudState()), 100)
}

// Vie, faim, expérience
const healthMsg = () => ({ type: 'health', health: bot.health, food: bot.food, level: bot.experience.level ?? 0, progress: bot.experience.progress ?? 0 })

// Autocomplétion : mots fixes de l'arbre des commandes, puis réponse du serveur là où le jeu la demanderait, ou pseudos en ligne
let commandTree = null
let completeId = 0 // mineflayer utilise 0 pour ses propres demandes
async function complete (text) {
  const names = word => word ? Object.keys(bot.players).filter(n => n.toLowerCase().startsWith(word.toLowerCase())).sort((a, b) => a.localeCompare(b)) : []
  const word = text.split(' ').at(-1)
  if (!text.startsWith('/')) return { start: text.length - word.length, matches: names(word.replace(/^@/, '')) }
  if (/^\/(login|l|register|reg|changepassword)\s/i.test(text)) return { start: 0, matches: [] } // un mot de passe ne part qu'avec Entrée
  const s = suggest(commandTree, text)
  if (s.ask) {
    const reply = await askServer(text)
    const found = (reply?.matches ?? []).map(m => m.match ?? m)
    if (found.length) {
      const start = reply.start ?? s.start
      return { start, matches: start === s.start ? [...new Set([...s.matches, ...found])] : found }
    }
  }
  return { start: s.start, matches: s.players || (s.ask && !s.matches.length) ? [...s.matches, ...names(word)] : s.matches }
}
function askServer (text) {
  const client = bot._client
  const transactionId = ++completeId
  return new Promise(resolve => {
    const done = packet => {
      if (packet && packet.transactionId != null && packet.transactionId !== transactionId) return
      clearTimeout(timer)
      client.off('tab_complete', done)
      resolve(packet)
    }
    const timer = setTimeout(done, 1500)
    client.on('tab_complete', done)
    client.write('tab_complete', { transactionId, text, assumeCommand: false, lookedAtBlock: undefined })
  })
}

let connectSeq = 0 // une nouvelle connexion ou une déconnexion annule celle en cours de préparation
// Reconnexion automatique : sauf après une déconnexion voulue (bouton, sécurité dégâts) ou une expulsion définitive
let pilot = null
let scene = null // vue 3D : ne travaille que pour les pages qui la montrent
const viewers = () => [...wss.clients].filter(ws => ws.view3d)
let stay = false // rester déconnecté
let byUser = false // déconnecté par le bouton : pas une coupure
let lastClick = 0 // dernier clic fait dans la page : l'objet « Quitter » du lobby expulse aussi
let tries = 0, failingSince = 0, retryTimer = null
function retry (p) {
  if (stay || !p.reconnect) return false
  failingSince ||= Date.now()
  const delay = retryDelay(tries++, Date.now() - failingSince)
  if (delay == null) { sys('Toujours impossible après une heure : reconnexion automatique arrêtée'); return false }
  retryTimer = setTimeout(() => connect(p.id, true), delay)
  setStatus(`nouvel essai à ${new Date(Date.now() + delay).toLocaleTimeString('fr-FR')}…`)
  return true
}
function disconnect () {
  connectSeq++
  byUser = true
  stay = true
  clearTimeout(retryTimer)
  if (bot) return bot.quit() // ViaProxy est arrêté au « end » du bot, une fois la déconnexion propre faite
  setStatus('déconnecté')
  stopProxy()
}

async function connect (id, again = false) {
  const p = store.servers.find(s => s.id === id)
  if (!p) {
    if (again) setStatus('déconnecté') // serveur supprimé pendant l'attente
    return sys('Choisis un serveur dans la liste.')
  }
  clearTimeout(retryTimer)
  stay = byUser = false
  if (!again) tries = failingSince = 0
  const seq = ++connectSeq
  if (bot) { const old = bot; bot = null; old.end() } // bot = null avant : son « end » ne doit pas toucher la nouvelle connexion
  stopProxy()
  profile = p
  pack = packs.forServer(p.id)
  store.last = p.id
  saveStore()
  broadcast(serversMsg())
  setStatus('connexion…')
  sys(`Connexion à ${p.name} (${p.host}:${p.port}) en tant que ${p.username}`)
  let target = { host: p.host, port: p.port, version: p.version || false }
  if (proxyVersions.includes(p.version)) {
    sys(`Démarrage de ViaProxy (${NATIVE} → ${p.version})…`)
    try { await startProxy(p) } catch (e) {
      if (seq !== connectSeq) return
      stopProxy()
      sys(e.message)
      if (!again || !retry(p)) setStatus('déconnecté')
      return
    }
    if (seq !== connectSeq) return
    target = { host: '127.0.0.1', port: PROXY_PORT, version: NATIVE }
  }
  const b = bot = mineflayer.createBot({ ...target, username: p.username, auth: 'offline' })
  cutReason = null
  scene = watchScene(b, {
    radii: () => bot === b ? viewers().map(ws => ws.view3d) : [],
    skins: () => Object.fromEntries(Object.values(b.players).map(p => [p.username, { skin: skinOf(p) ?? undefined, slim: p.skinData?.model === 'slim' || undefined }])),
    emit: (radius, m) => viewers().forEach(ws => { if (ws.view3d === radius) send(ws, m) })
  })
  noteMobs() // ceux de la connexion précédente
  mobs = { server: p.id, ...countMobs(b, { active: () => bot === b && currentState() === 'jeu' }) }
  let connectedAt = 0
  const stuck = setTimeout(() => { sys('Le serveur ne répond pas'); b.end('timeout') }, 60000)
  const auto = pilot = autopilot(b, {
    server: () => profile,
    alive: () => bot === b,
    plain: v => { try { return require('prismarine-chat')(b.registry).fromNotch(v).toString() } catch { return String(v) } },
    say: sys,
    onRefused: () => { stay = true; sys('Le serveur redemande le mot de passe : vérifie-le dans « Serveurs ». Reconnexion automatique arrêtée') }
  })
  b.on('login', () => { gameSince = Date.now() }) // changement de monde : l'inventaire affiché est encore l'ancien
  b.on('title', text => auto.prompt(typeof text === 'string' ? text : JSON.stringify(text) ?? ''))

  b.once('spawn', () => {
    clearTimeout(stuck)
    setStatus('connecté')
    spawnedAt = connectedAt = Date.now()
    b.inventory.on('updateSlot', pushInventory)
    pushInventory()
    pushHud()
  })
  const setActionBar = html => {
    actionBar = html
    clearTimeout(actionBarTimer)
    actionBarTimer = setTimeout(() => { actionBar = null; pushHud() }, 10000)
    pushHud()
  }
  // Pack de ressources : on télécharge le pack comme le jeu, pour ses icônes (grades, emojis, items custom)
  const onPack = data => packs.fromUrl(data.url, data.hash).then(pk => {
    if (bot !== b || !pk) return
    if (pack?.key !== pk.key) sys(`Icônes du pack de ressources chargées (${Object.keys(pk.items).length} items custom).`)
    pack = pk
    packs.link(p.id, pk.key)
    pushInventory()
    pushHud()
  }).catch(e => sys(`Pack de ressources ignoré : ${e.message}`))
  b._client.on('add_resource_pack', onPack) // 1.20.3+
  commandTree = null
  b._client.on('declare_commands', tree => { commandTree = tree })
  let skyTime = -1e9 // heure du monde : envoyée toutes les 10 s, ou dès qu'elle saute
  b.on('time', () => {
    if (Math.abs(b.time.timeOfDay - skyTime) < 200) return
    skyTime = b.time.timeOfDay
    broadcast({ type: 'sky', time: skyTime })
  })
  b.on('experience', () => broadcast(healthMsg()))
  for (const k in numberFormats) delete numberFormats[k]
  b._client.on('scoreboard_objective', d => { if (d.action === 0 || d.action === 2) numberFormats[d.name] = { format: d.number_format, styling: d.styling } })
  b._client.on('scoreboard_score', d => { numberFormats[d.scoreName + '\u0000' + d.itemName] = d.number_format == null ? undefined : { format: d.number_format, styling: d.styling } })
  b._client.on('resource_pack_send', onPack) // avant
  // La barre d'action arrive soit en message système (position game_info), soit en paquet dédié que mineflayer ignore
  b._client.on('action_bar', packet => setActionBar(textHTML(packet.text)))
  b.on('message', (msg, position, sender) => {
    if (position === 'game_info') return setActionBar(msgHTML(msg))
    const text = msg.toString()
    const heads = skins()
    const author = sender && Object.values(b.players).find(p => p.uuid === sender)?.username
    const head = author ? { name: author, skin: heads[author] } : headOf(text, heads)
    log(msgHTML(msg), text, isAlert(text, sender), head)
    if (!head) auto.prompt(text) // jamais sur le message d'un joueur
  })
  for (const e of ['scoreboardCreated', 'scoreboardDeleted', 'scoreboardTitleChanged', 'scoreUpdated', 'scoreRemoved', 'scoreboardPosition',
    'teamCreated', 'teamRemoved', 'teamUpdated', 'teamMemberAdded', 'teamMemberRemoved',
    'playerJoined', 'playerUpdated', 'playerLeft']) b.on(e, pushHud)
  b.on('windowOpen', w => { w.on('updateSlot', pushInventory); pushInventory() })
  b.on('windowClose', pushInventory)
  b.on('heldItemChanged', pushInventory)
  // Dégâts continus : une série de coups espacés de moins de 5 s qui dure plus de damageDisconnectSeconds -> déconnexion
  let lastHealth = null, streakStart = 0, lastHit = 0
  b.on('health', () => {
    broadcast(healthMsg())
    const now = Date.now()
    if (lastHealth != null && b.health < lastHealth) {
      if (now - lastHit > 5000) streakStart = now
      lastHit = now
      const limit = (config.damageDisconnectSeconds ?? 30) * 1000
      if (limit > 0 && now - streakStart >= limit) {
        sys(`Dégâts continus depuis ${Math.round((now - streakStart) / 1000)} s (vie ${Math.round(b.health)}/20) : déconnexion de sécurité`)
        cutReason = 'Sécurité dégâts'
        stay = true
        b.quit()
      }
    }
    lastHealth = b.health
  })
  b.on('kicked', reason => {
    const text = textHTML(reason)?.replace(/<[^>]+>/g, '') ?? String(reason)
    sys(`Expulsé : ${text}`)
    cutReason = `Expulsé : ${text}`
    if ((finalKick(text) || Date.now() - lastClick < 5000) && !stay && p.reconnect) { stay = true; sys('Pas de reconnexion automatique après cette expulsion') }
  })
  b.on('error', err => { sys(`Erreur : ${err.message}`); cutReason ??= err.message })
  b.on('end', reason => {
    clearTimeout(stuck)
    if (bot !== b) return // ancien bot remplacé par une nouvelle connexion
    bot = null
    stopProxy()
    sys(`Déconnecté (${reason})`)
    // une tentative ratée pendant une panne n'est pas une nouvelle coupure ; un départ voulu non plus
    if (connectedAt && !byUser) note({ k: 'cut', text: mask(cutReason ?? 'Connexion perdue') })
    if (connectedAt && Date.now() - connectedAt > 120000) tries = failingSince = 0 // la connexion tenait : nouvelle panne
    if (!retry(profile)) setStatus('déconnecté')
    pushInventory()
    pushHud()
  })
}

wss.on('connection', ws => {
  send(ws, { type: 'init', history: chat.last(PAGE), status, since })
  send(ws, serversMsg())
  if (bot?.health != null) send(ws, healthMsg())
  if (bot?.time?.timeOfDay != null) send(ws, { type: 'sky', time: bot.time.timeOfDay })
  send(ws, inventoryState())
  send(ws, hudState())
  ws.on('close', updatePresence)
  ws.on('message', raw => {
    let m
    try { m = JSON.parse(raw) } catch { return }
    if (m.type === 'connect') return connect(m.id)
    if (m.type === 'disconnect') return disconnect()
    if (m.type === 'presence') { ws.here = !!m.here; return updatePresence() }
    if (m.type === 'older') return send(ws, { type: 'older', lines: chat.before(Number(m.before), PAGE) })
    if (m.type === 'activity') return send(ws, { type: 'activity', summary: activity(m.range, m.id) })
    if (m.type === 'view3d') {
      ws.view3d = m.on ? (RADII.includes(m.radius) ? m.radius : RADIUS) : null // distance choisie sur cette page
      if (m.on && status === 'connecté') scene?.refresh(ws.view3d)
      return
    }
    if (m.type === 'search') {
      const s = store.servers.find(x => x.id === m.id)
      if (!s) return send(ws, { type: 'error', message: 'Choisis un serveur pour chercher dans son historique.' })
      try {
        return send(ws, { type: 'searchResults', query: m.query, server: s.name, parloir: parloirOf(s), ...search(s, String(m.query ?? '')) })
      } catch (e) { return send(ws, { type: 'error', message: `Recherche impossible : ${e.message}` }) }
    }
    if (m.type === 'saveServer') {
      try {
        const s = cleanServer(m.server ?? {})
        const i = store.servers.findIndex(x => x.id === s.id)
        if (i >= 0) store.servers[i] = s; else store.servers.push(s)
        if (profile?.id === s.id) profile = s // mot de passe et options pris en compte sans se reconnecter
        saveStore()
        broadcast(serversMsg())
        send(ws, { type: 'saved', id: s.id })
      } catch (e) { send(ws, { type: 'error', message: e.message }) }
      return
    }
    if (m.type === 'deleteServer') {
      store.servers = store.servers.filter(s => s.id !== m.id)
      if (store.last === m.id) store.last = null
      saveStore()
      return broadcast(serversMsg())
    }
    if (m.type === 'complete') {
      if (!bot?.entity) return
      const text = String(m.text ?? '')
      return complete(text).then(r => send(ws, { type: 'completions', text, start: r.start, matches: r.matches.slice(0, 100) })).catch(() => {})
    }
    if (!bot?.entity) return sys('Pas connecté.')
    try {
      if (m.type === 'chat' && m.text.trim()) {
        const text = m.text.trim()
        lastSent = { text, at: Date.now() }
        if (/^\/(login|l|register|reg|changepassword)\s/i.test(text)) text.split(/\s+/).slice(1).forEach(s => typed.add(s))
        if (/^\/(hub|lobby|serveur|server)\b/i.test(text)) pilot.moved()
        writeLog('[envoyé] ' + text.replace(/^(\/(?:login|l|register|reg|changepassword)\s).*/i, '$1****')) // pas de mot de passe dans les logs
        bot.chat(text)
      }
      if (m.type === 'click' || m.type === 'use') lastClick = Date.now()
      if (m.type === 'click') {
        // index 0-35 de l'inventaire joueur = slot 9+ sans fenêtre, inventoryStart+ avec fenêtre ouverte
        const w = bot.currentWindow
        const slot = m.area === 'window' ? m.index : (w ? w.inventoryStart : 9) + m.index
        if (m.area === 'window') pilot.moved()
        bot.clickWindow(slot, m.button ? 1 : 0, 0).catch(e => sys(`Clic refusé : ${e.message}`))
      }
      // Barre rapide : sélectionner puis clic droit (boussole du lobby, etc.)
      if (m.type === 'use') { bot.setQuickBarSlot(m.hotbar); bot.activateItem() }
      if (m.type === 'close' && bot.currentWindow) bot.closeWindow(bot.currentWindow)
    } catch (e) { sys(`Erreur : ${e.message}`) }
  })
})

// sur wss et non sur server : ws y renvoie les erreurs du serveur web, et plante si personne ne les écoute
wss.on('error', e => {
  console.error(e.code === 'EADDRINUSE'
    ? `Le port ${config.webPort} est déjà pris : le client tourne sans doute déjà (sur Ubuntu : systemctl status minecraftafk).`
    : `Page impossible à ouvrir sur ${config.webHost}:${config.webPort} : ${e.message}`)
  process.exit(1)
})
server.listen(config.webPort, config.webHost, () => {
  console.log(`Interface : http://${config.webHost === '0.0.0.0' ? 'localhost' : config.webHost}:${config.webPort}`)
  if (store.last) connect(store.last) // reprend le dernier serveur utilisé au lancement
})
