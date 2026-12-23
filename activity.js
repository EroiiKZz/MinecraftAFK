// Journal d'activité : ce qui s'est passé pendant qu'on n'était pas devant la page.
// Un fichier texte, une ligne JSON par relevé : { t, s: serveur, k: genre, … }
const fs = require('fs')
const BEAT = 2 * 60e3 // un relevé toutes les 2 min : au-delà de deux relevés manqués, le site était fermé
const GAP = BEAT * 2.5
const KEEP = 30 * 864e5 // 30 jours gardés

function openJournal (file) {
  let entries = []
  if (fs.existsSync(file)) {
    const min = Date.now() - KEEP
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      try { const e = JSON.parse(line); if (e.t >= min) entries.push(e) } catch {} // ligne coupée par un arrêt brutal
    }
    fs.writeFileSync(file + '.tmp', entries.map(e => JSON.stringify(e) + '\n').join(''))
    fs.renameSync(file + '.tmp', file)
  }
  return {
    add (e) {
      e = { t: Date.now(), ...e }
      entries.push(e)
      if (entries[0].t < e.t - KEEP - 864e5) entries = entries.filter(x => x.t >= e.t - KEEP) // site ouvert des semaines
      fs.appendFileSync(file, JSON.stringify(e) + '\n')
    },
    entries: () => entries
  }
}

// Bilan d'un serveur entre deux dates. États : jeu, lobby, coupe (coupure), arret (déconnexion voulue), ferme (site éteint)
function summarize (entries, server, from, to) {
  const mine = entries.filter(e => e.s === server && e.t <= to)
  const segments = []
  const push = (state, a, b) => {
    a = Math.max(a, from); b = Math.min(b, to)
    if (b <= a) return
    const last = segments.at(-1)
    if (last?.state === state && last.to === a) last.to = b
    else segments.push({ state, from: a, to: b })
  }
  const states = mine.filter(e => e.k === 'state')
  if (states.length) {
    push('ferme', from, states[0].t)
    states.forEach((e, i) => {
      const next = states[i + 1]?.t ?? to
      if (next - e.t > GAP) { push(e.v, e.t, e.t + BEAT); push('ferme', e.t + BEAT, next) } else push(e.v, e.t, next)
    })
  }
  const time = {}
  for (const s of segments) time[s.state] = (time[s.state] ?? 0) + s.to - s.from

  // Valeur au début et à la fin de la période : la dernière connue avant « from », sinon la première d'après
  const ends = kind => {
    const list = mine.filter(e => e.k === kind)
    const inside = list.filter(e => e.t >= from)
    if (!inside.length) return null
    return [(list.filter(e => e.t < from).at(-1) ?? inside[0]).v, inside.at(-1).v]
  }
  const level = ends('level'), inv = ends('inv')
  const items = []
  if (inv) {
    for (const key of new Set([...Object.keys(inv[0]), ...Object.keys(inv[1])])) {
      const count = (inv[1][key]?.count ?? 0) - (inv[0][key]?.count ?? 0)
      if (count) items.push({ ...(inv[1][key] ?? inv[0][key]), count })
    }
    items.sort((a, b) => b.count - a.count)
  }
  const mobs = {}
  for (const e of mine) {
    if (e.k !== 'mobs' || e.t < from) continue
    for (const [name, n] of Object.entries(e.v)) {
      const m = mobs[name] ??= { name, spawned: 0, dead: 0, by: {} }
      m.spawned += n.spawned
      m.dead += n.dead
      for (const [cause, k] of Object.entries(n.by ?? {})) { // absent des tout premiers relevés
        const b = m.by[cause] ??= { dead: 0, near: 0, loot: {} }
        b.dead += k.dead
        b.near += k.near
        for (const [item, count] of Object.entries(k.loot)) b.loot[item] = (b.loot[item] ?? 0) + count
      }
    }
  }
  const { farm, drops } = loots(mine.filter(e => e.k === 'mobs' && e.t >= from), mobs, segments)
  const events = mine.filter(e => e.t >= from && (e.k === 'cut' || e.k === 'mention')).map(({ s, ...e }) => e).reverse()
  return {
    from,
    to,
    segments,
    time,
    level,
    items,
    mobs: Object.values(mobs).sort((a, b) => b.spawned - a.spawned || b.dead - a.dead),
    farm,
    drops,
    tracked: !!inv, // faux : pas encore d'inventaire relevé sur la période
    cuts: events.filter(e => e.k === 'cut').length,
    mentions: events.filter(e => e.k === 'mention').length,
    events: events.slice(0, 200)
  }
}

// Loots dans le temps : { farm: durée de farm (ms), drops: [{ t, dead, loot }] par quart d'heure }.
// Les loots des morts trop lointaines sont estimés avec la moyenne du même mob, mort de la même cause.
const QUARTER = 15 * 60e3
function loots (records, mobs, segments) {
  const quarters = new Map(), spans = []
  for (const { t, v } of records) {
    const start = t - BEAT, last = spans.at(-1) // un relevé couvre les 2 min d'avant
    if (last && start - last[1] <= 10 * 60e3) last[1] = t // moins de 10 min sans mob : la farm tourne encore
    else spans.push([start, t])
    const at = Math.floor(t / QUARTER) * QUARTER
    let q = quarters.get(at)
    if (!q) quarters.set(at, q = { t: at, dead: 0, loot: {} })
    for (const [name, n] of Object.entries(v)) {
      q.dead += n.dead
      for (const [cause, k] of Object.entries(n.by ?? {})) {
        const all = mobs[name].by[cause], scale = Math.max(all.dead / all.near, 1)
        for (const [item, count] of Object.entries(k.loot)) q.loot[item] = (q.loot[item] ?? 0) + count * scale
      }
    }
  }
  let farm = 0
  for (const [a, b] of spans) for (const s of segments) if (s.state === 'jeu') farm += Math.max(0, Math.min(b, s.to) - Math.max(a, s.from))
  return { farm, drops: [...quarters.values()] }
}

// Dernière connexion, lobby compris : { from, to }, to = null si elle dure encore ; null si aucune
function lastSession (entries, server, now) {
  const states = entries.filter(e => e.s === server && e.k === 'state')
  let session = null
  states.forEach((e, i) => {
    const online = e.v === 'jeu' || e.v === 'lobby', before = states[i - 1]
    if (before && session?.to === null && e.t - before.t > GAP) session.to = before.t + BEAT // site éteint
    if (online && session?.to !== null) session = { from: e.t, to: null }
    if (!online && session?.to === null) session.to = e.t
  })
  if (session?.to === null && now - states.at(-1).t > GAP) session.to = states.at(-1).t + BEAT
  return session
}

// Absences de plus de 10 min : du départ de la dernière page active à son retour
function absences (entries) {
  const out = []
  let away = null
  for (const e of entries) {
    if (e.k === 'away') away ??= e.t
    if (e.k !== 'back') continue
    if (away != null && e.t - away > 10 * 60e3) out.push({ from: away, to: e.t })
    away = null
  }
  return out
}

// Total de chaque item de l'inventaire ; deux items du même type mais de noms différents restent séparés
function countItems (slots) {
  const out = {}
  for (const it of slots) {
    if (!it) continue
    const key = it.label ? `${it.name}|${it.label}` : it.name
    out[key] ??= { ...it, count: 0 }
    out[key].count += it.count
  }
  return out
}

module.exports = { openJournal, summarize, absences, lastSession, countItems, BEAT }
