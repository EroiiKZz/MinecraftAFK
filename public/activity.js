/* global $, el, headEl, send, itemIcon, FULL */
// Vue « Activité » : bilan d'une période et frise de la connexion. Les calculs sont dans activity.js, côté serveur.
const STATES = { jeu: 'En jeu', afk: 'Zone AFK', lobby: 'Au lobby', coupe: 'Coupé', arret: 'Déconnecté par toi', ferme: 'Pas de relevé' }
const WHEN = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
let range = 'day'
const NUM = new Intl.NumberFormat('fr-FR')
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`
function duration (ms) {
  const min = Math.round(ms / 60000)
  if (min < 1) return '< 1 min'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return h < 48 ? `${h} h ${String(min % 60).padStart(2, '0')}` : `${Math.floor(h / 24)} j ${h % 24} h`
}
const askActivity = () => send({ type: 'activity', range, id: $('serverSel').value })
function setRange (r) {
  range = r
  for (const b of $('ranges').children) b.setAttribute('aria-pressed', b.dataset.range === r)
}
for (const b of $('ranges').children) b.onclick = () => { setRange(localStorage.actRange = b.dataset.range); askActivity() }
if ([...$('ranges').children].some(b => b.dataset.range === localStorage.actRange)) setRange(localStorage.actRange)
setInterval(() => { if (document.body.dataset.view === 'activite' && !document.hidden) askActivity() }, 60000)

// Les messages du chat ont leur onglet : ils ne s'intercalent pas entre les stats
let tab = 'stats'
for (const b of $('actTabs').children) {
  b.onclick = () => {
    tab = b.dataset.tab
    for (const o of $('actTabs').children) o.setAttribute('aria-pressed', o === b)
    showTab()
  }
}
function showTab () {
  const known = $('actEmpty').hidden
  $('actBody').hidden = !known || tab !== 'stats'
  $('actMentions').hidden = !known || tab !== 'mentions'
}

function renderActivity (s) {
  if (s.range !== range) return
  const known = !s.empty && s.segments.some(x => x.state !== 'ferme')
  $('actEmpty').hidden = known
  showTab()
  $('actTabs').lastElementChild.textContent = s.mentions ? `Mentions (${NUM.format(s.mentions)})` : 'Mentions'
  if (!known) {
    $('actEmpty').textContent = s.empty && s.range === 'session'
      ? 'Aucune connexion enregistrée pour ce serveur.'
      : s.empty
      ? 'Aucune absence de plus de 10 minutes pour l’instant. Ferme la page ou laisse-la de côté, le bilan t’attendra ici.'
      : 'Rien d’enregistré pour ce serveur sur cette période.'
    return
  }
  const online = (s.time.jeu ?? 0) + (s.time.afk ?? 0) + (s.time.lobby ?? 0)
  const gained = s.level ? s.level[1] - s.level[0] : 0
  const dead = s.mobs.reduce((n, m) => n + m.dead, 0)
  $('actStats').replaceChildren(...[
    ['Temps connecté', duration(online)],
    ['Zone AFK', s.time.afk ? duration(s.time.afk) : '–'],
    ['Tickets AFK', !s.tickets ? '–' : '+' + NUM.format(s.tickets.won), s.tickets && `solde ${NUM.format(s.tickets.balance)}${s.tickets.spent ? `, ${NUM.format(s.tickets.spent)} dépensés` : ''}`],
    ['Temps de farm', s.farm ? duration(s.farm) : '–'],
    ['Mobs tués', NUM.format(dead)],
    ['Niveaux', !s.level ? '–' : gained > 0 ? '+' + gained : String(gained).replace('-', '−')],
    ['Coupures', s.cuts, null, s.cuts > 0]
  ].map(([dt, dd, more, low]) => el('div', {}, el('dt', { textContent: dt }), el('dd', { textContent: dd, className: low ? 'low' : '' }), ...(more ? [el('small', { textContent: more })] : []))))

  const total = s.to - s.from
  $('line').replaceChildren(...s.segments.map(x => {
    const i = el('i', { className: 'st-' + x.state, title: `${STATES[x.state]} : ${WHEN.format(x.from)} à ${WHEN.format(x.to)} (${duration(x.to - x.from)})` })
    i.style.flex = `${(x.to - x.from) / total} 1 0`
    return i
  }))
  $('lineAxis').replaceChildren(...[0, 0.5, 1].map(k => el('span', { textContent: WHEN.format(s.from + total * k) })))
  $('legend').replaceChildren(...Object.keys(STATES).filter(k => s.time[k]).map(k =>
    el('li', {}, el('i', { className: 'st-' + k }), STATES[k], el('span', { textContent: duration(s.time[k]) }))))

  const line = (e, icon) => el('div', { className: 'ev' }, el('time', { textContent: WHEN.format(e.t), title: FULL.format(e.t) }), ...icon, el('span', { textContent: e.text }))
  const none = textContent => [el('p', { className: 'empty', textContent })]
  $('events').replaceChildren(...(s.cutList.length ? s.cutList.map(e => line(e, [])) : none('Aucune coupure.')))
  $('actMentions').replaceChildren(...(s.mentionList.length ? s.mentionList.map(e => line(e, [e.head ? headEl(e.head.name, e.head.skin, 'button') : el('i')])) : none('Personne n’a parlé de toi sur cette période.')),
    ...(s.mentions > s.mentionList.length ? [el('p', { className: 'hint', textContent: `Les ${s.mentionList.length} plus récentes. La recherche du chat retrouve les autres.` })] : []))
  shown = s
  renderLoots()
  renderMobs(s.mobs, s.around)
  $('gains').replaceChildren(...(s.items.length ? s.items.map(gainEl)
    : [el('p', { className: 'empty', textContent: s.tracked ? 'Ton inventaire n’a pas changé.' : 'Aucun changement relevé en jeu sur cette période.' })]))
}
// Mobs sortis des spawners : une ligne par type, l'œuf comme icône
const MOBS = {
  zombie: 'Zombie', skeleton: 'Squelette', spider: 'Araignée', cave_spider: 'Araignée venimeuse', creeper: 'Creeper', blaze: 'Blaze',
  enderman: 'Enderman', silverfish: 'Poisson d’argent', magma_cube: 'Cube de magma', slime: 'Slime', witch: 'Sorcière', husk: 'Zombie momifié',
  stray: 'Vagabond', drowned: 'Noyé', wither_skeleton: 'Wither squelette', zombified_piglin: 'Piglin zombifié', piglin: 'Piglin',
  zombie_villager: 'Zombie-villageois', iron_golem: 'Golem de fer', guardian: 'Gardien', pig: 'Cochon', cow: 'Vache', chicken: 'Poulet',
  sheep: 'Mouton', rabbit: 'Lapin', villager: 'Villageois', squid: 'Poulpe', mooshroom: 'Champimeuh', wolf: 'Loup', horse: 'Cheval'
}
function mobRow (label, m, icon) {
  const wither = m.by.wither?.dead ?? 0
  const cell = (...content) => el('td', {}, ...content)
  return el('tr', {}, el('th', { scope: 'row' }, ...(icon ? [icon] : []), label), cell(NUM.format(m.spawned)), cell(NUM.format(m.dead)),
    cell(NUM.format(wither), el('small', { textContent: wither ? ` ${Math.round(wither / m.dead * 100)} %` : '' })))
}
const LOOT = {
  bone: 'Os', arrow: 'Flèche', rotten_flesh: 'Chair putréfiée', string: 'Ficelle', spider_eye: 'Œil d’araignée', gunpowder: 'Poudre à canon',
  blaze_rod: 'Bâton de Blaze', ender_pearl: 'Perle de l’Ender', slime_ball: 'Boule de slime', magma_cream: 'Crème de magma', coal: 'Charbon',
  wither_skeleton_skull: 'Crâne de wither squelette', wither_rose: 'Rose de Wither', iron_ingot: 'Lingot de fer', gold_ingot: 'Lingot d’or',
  gold_nugget: 'Pépite d’or', leather: 'Cuir', beef: 'Bœuf cru', porkchop: 'Côtelette crue', chicken: 'Poulet cru', mutton: 'Mouton cru',
  feather: 'Plume', poppy: 'Coquelicot', carrot: 'Carotte', potato: 'Pomme de terre', redstone: 'Redstone', glowstone_dust: 'Poudre lumineuse',
  sugar: 'Sucre', stick: 'Bâton', glass_bottle: 'Fiole', prismarine_shard: 'Éclat de prismarine', ink_sac: 'Poche d’encre'
}
const AVG = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 })
const lootName = name => LOOT[name] ?? name.replace(/_/g, ' ')
function lootIcon (name) {
  const icon = el('img', { alt: '' })
  itemIcon({ name }).then(src => { if (src) icon.src = src; else icon.style.visibility = 'hidden' })
  return icon
}

/* ---------- Loots : rythme et graphique ---------- */
const UNITS = {
  quarter: { ms: 15 * 60e3, per: '15 min', bars: 48, floor: d => d.setMinutes(Math.floor(d.getMinutes() / 15) * 15, 0, 0), next: d => d.setMinutes(d.getMinutes() + 15) },
  hour: { ms: 3600e3, per: 'heure', bars: 72, floor: d => d.setMinutes(0, 0, 0), next: d => d.setHours(d.getHours() + 1) },
  day: { ms: 864e5, per: 'jour', bars: 31, floor: d => d.setHours(0, 0, 0, 0), next: d => d.setDate(d.getDate() + 1) }
}
const ENOUGH = 5 * 60e3 // en dessous, un rythme par jour ne voudrait rien dire
const DATE = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' })
const CLOCK = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })
let unit = UNITS[localStorage.lootUnit] ? localStorage.lootUnit : 'hour', item = '', shown = null
const amount = n => n >= 10 || Number.isInteger(n) ? NUM.format(Math.round(n)) : AVG.format(n)
const countOf = loot => item ? loot[item] ?? 0 : Object.values(loot).reduce((a, b) => a + b, 0)
function setUnit (u) {
  unit = localStorage.lootUnit = u
  for (const b of $('units').children) b.setAttribute('aria-pressed', b.dataset.unit === u)
}
for (const b of $('units').children) b.onclick = () => { setUnit(b.dataset.unit); renderLoots() }
setUnit(unit)

function renderLoots () {
  const totals = {}
  for (const d of shown.drops) for (const [name, n] of Object.entries(d.loot)) totals[name] = (totals[name] ?? 0) + n
  const names = Object.keys(totals).sort((a, b) => totals[b] - totals[a])
  $('lootCard').hidden = !names.length
  if (!names.length) return
  if (!totals[item]) item = ''
  const u = UNITS[unit], steady = shown.farm >= ENOUGH
  const row = (name, label, total, icon) => {
    const b = el('button', { type: 'button', className: 'loot' }, icon, el('span', { textContent: label }),
      el('b', { textContent: steady ? amount(total / shown.farm * u.ms) : '–' }), el('small', { textContent: NUM.format(Math.round(total)) }))
    b.setAttribute('aria-pressed', name === item)
    b.onclick = () => {
      item = name
      for (const x of $('lootList').querySelectorAll('button')) x.setAttribute('aria-pressed', x === b)
      renderChart()
    }
    return b
  }
  $('lootList').replaceChildren(
    el('div', { className: 'lootHead' }, el('span', { textContent: 'Item' }), el('span', { textContent: 'Par ' + u.per }), el('span', { textContent: 'Total' })),
    ...(names.length > 1 ? [row('', 'Tous les loots', names.reduce((n, k) => n + totals[k], 0), el('i'))] : []),
    ...names.map(k => row(k, lootName(k), totals[k], lootIcon(k))))
  if (names.length === 1) $('lootList').lastChild.setAttribute('aria-pressed', true)
  $('lootNote').textContent = steady
    ? `Rythme moyen sur ${duration(shown.farm)} de farm${unit === 'day' ? ', pour 24 h sans arrêt' : ''}. Quantités approximatives.`
    : 'Le rythme s’affiche après 5 min de farm. Quantités approximatives.'
  renderChart()
}
// Une barre par quart d'heure, heure ou jour, à l'heure locale ; les plus récentes si la période est trop longue
function renderChart () {
  const u = UNITS[unit], d = new Date(shown.from), bars = []
  u.floor(d)
  while (d.getTime() < shown.to) {
    const from = d.getTime()
    u.next(d)
    bars.push({ from, to: d.getTime(), n: 0, dead: 0 })
  }
  for (const q of shown.drops) {
    const b = bars.find(b => q.t >= b.from && q.t < b.to)
    if (b) { b.n += countOf(q.loot); b.dead += q.dead }
  }
  const cut = bars.length > u.bars, view = bars.slice(-u.bars)
  const max = nice(Math.max(...view.map(b => b.n)))
  const span = unit === 'day' ? b => DATE.format(b.from) : b => `${DATE.format(b.from)}, ${CLOCK.format(b.from)} à ${CLOCK.format(b.to)}`
  const label = item ? lootName(item) : 'Tous les loots'
  $('chartTitle').textContent = `${label} par ${u.per}` + (cut ? `, ${{ quarter: '12 dernières heures', hour: '3 derniers jours', day: '31 derniers jours' }[unit]}` : '')
  $('yMax').textContent = NUM.format(max)
  $('yMid').textContent = max > 1 ? NUM.format(max / 2) : ''
  $('bars').replaceChildren(...view.map(b => {
    const fill = el('i'), bar = el('div', { className: 'hov' }, fill)
    fill.style.height = `${b.n / max * 100}%`
    bar.dataset.tip = `<b>${NUM.format(Math.round(b.n))}</b> loots, ${plural(b.dead, 'mob')} tué${b.dead > 1 ? 's' : ''}<br>${span(b)}${b.to > shown.to && shown.to > Date.now() - 120e3 ? ' (en cours)' : ''}`
    return bar
  }))
  const best = view.reduce((a, b) => b.n > a.n ? b : a)
  $('bars').setAttribute('aria-label', `${label} : maximum ${NUM.format(Math.round(best.n))}, ${span(best)}.`)
  const tick = b => unit === 'day' ? DATE.format(b.from) : view.length * u.ms > 864e5 ? WHEN.format(b.from) : CLOCK.format(b.from)
  const ticks = view.length > 2 ? [view[0], view[Math.floor(view.length / 2)], view.at(-1)] : view
  $('xAxis').className = ticks.length === 1 ? 'one' : ''
  $('xAxis').replaceChildren(...ticks.map(b => el('span', { textContent: tick(b) })))
}
// Haut d'échelle rond, moitié entière comprise
function nice (n) {
  if (n <= 2) return n <= 1 ? 1 : 2
  const p = 10 ** Math.floor(Math.log10(n))
  return [1, 2, 4, 6, 8, 10].map(k => k * p).find(v => v >= n)
}

// Loots d'un type de mob selon sa mort : moyenne par mob vue au sol, étendue aux morts trop lointaines pour voir leurs loots
function causeRow (cause, b) {
  const loots = Object.entries(b.loot).sort((x, y) => y[1] - x[1]).map(([name, count]) => {
    const each = count / Math.max(b.near, 1)
    return el('li', {}, lootIcon(name), lootName(name), el('b', { textContent: each < 0.01 ? '< 0,01' : AVG.format(each) }), el('small', { textContent: 'par mob' }))
  })
  return el('tr', { className: 'cause' }, el('td', { colSpan: 4 }, el('div', {},
    el('span', {}, cause === 'wither' ? 'Par le wither' : 'Autrement', el('b', { textContent: NUM.format(b.dead) })),
    loots.length ? el('ul', {}, ...loots) : el('span', { textContent: b.near ? 'Aucun loot vu au sol.' : 'Trop loin du bot pour voir les loots.' }))))
}
function renderMobs (list, around) {
  $('mobsEmpty').textContent = 'Aucun mob de spawner vu sur cette période.' + (around
    ? ` À portée du bot en ce moment : ${plural(around.spawners, 'spawner')}, ${plural(around.mobs, 'mob')}.` : '')
  $('mobs').hidden = !list.length
  $('mobsEmpty').hidden = list.length > 0
  $('mobRows').replaceChildren(...list.flatMap(m => {
    const icon = lootIcon(m.name + '_spawn_egg')
    return [mobRow(MOBS[m.name] ?? m.name.replace(/_/g, ' '), m, icon), ...['wither', 'other'].filter(c => m.by[c]?.dead).map(c => causeRow(c, m.by[c]))]
  }))
  const total = list.reduce((t, m) => ({ spawned: t.spawned + m.spawned, dead: t.dead + m.dead, by: { wither: { dead: t.by.wither.dead + (m.by.wither?.dead ?? 0) } } }), { spawned: 0, dead: 0, by: { wither: { dead: 0 } } })
  $('mobTotal').replaceChildren(...(list.length > 1 ? [mobRow('Total', total)] : []))
}
function gainEl (it) {
  let icon
  if (it.icon) { icon = el('i'); icon.style.backgroundImage = `url(${it.icon})` } else {
    icon = el('img', { alt: '' })
    itemIcon({ name: it.name }).then(src => { if (src) icon.src = src; else icon.style.visibility = 'hidden' })
  }
  return el('div', { className: 'gain' }, icon, el('span', { textContent: it.label ?? it.name.replace(/_/g, ' ') }),
    el('b', { className: it.count < 0 ? 'less' : '', textContent: (it.count > 0 ? '+' : '−') + Math.abs(it.count) }))
}

// Bandeau au retour
function showWelcome (s) {
  if (s.empty) return
  const gained = s.items.filter(i => i.count > 0).reduce((n, i) => n + i.count, 0)
  const spawned = s.mobs.reduce((n, m) => n + m.spawned, 0)
  $('welcomeText').textContent = `(${duration(s.to - s.from)}) : ` + [
    `${duration((s.time.jeu ?? 0) + (s.time.afk ?? 0) + (s.time.lobby ?? 0))} connecté`,
    s.tickets?.won && `${NUM.format(s.tickets.won)} ticket${s.tickets.won > 1 ? 's' : ''} AFK`,
    s.cuts ? plural(s.cuts, 'coupure') : 'aucune coupure',
    s.mentions && plural(s.mentions, 'mention'),
    gained && `${plural(gained, 'item')} en plus`,
    spawned && `${NUM.format(spawned)} mob${spawned > 1 ? 's' : ''} de spawner`
  ].filter(Boolean).join(', ') + '.'
  $('welcome').hidden = false
}
$('welcomeClose').onclick = () => { $('welcome').hidden = true }
$('welcome').querySelector('a').onclick = () => { $('welcome').hidden = true; setRange('absence') } // ce détail-là seulement : ta période habituelle reste enregistrée
