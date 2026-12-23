/* global $, el, headEl, send, itemIcon, FULL */
// Vue « Activité » : bilan d'une période et frise de la connexion. Les calculs sont dans activity.js, côté serveur.
const STATES = { jeu: 'En jeu', lobby: 'Au lobby', coupe: 'Coupé', arret: 'Déconnecté par toi', ferme: 'Pas de relevé' }
const WHEN = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
let range = 'session'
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
for (const b of $('ranges').children) b.onclick = () => { setRange(b.dataset.range); askActivity() }
setInterval(() => { if (document.body.dataset.view === 'activite' && !document.hidden) askActivity() }, 60000)

function renderActivity (s) {
  if (s.range !== range) return
  const known = !s.empty && s.segments.some(x => x.state !== 'ferme')
  $('actBody').hidden = !known
  $('actEmpty').hidden = known
  if (!known) {
    $('actEmpty').textContent = s.empty && s.range === 'session'
      ? 'Aucune connexion enregistrée pour ce serveur.'
      : s.empty
      ? 'Aucune absence de plus de 10 minutes pour l’instant. Ferme la page ou laisse-la de côté, le bilan t’attendra ici.'
      : 'Rien d’enregistré pour ce serveur sur cette période.'
    return
  }
  const online = (s.time.jeu ?? 0) + (s.time.lobby ?? 0)
  const gained = s.level ? s.level[1] - s.level[0] : 0
  $('actStats').replaceChildren(...[
    ['Temps connecté', duration(online)],
    ['Coupures', s.cuts, s.cuts > 0],
    ['Mentions', s.mentions],
    ['Niveaux', !s.level ? '–' : gained > 0 ? '+' + gained : String(gained).replace('-', '−')]
  ].map(([dt, dd, low]) => el('div', {}, el('dt', { textContent: dt }), el('dd', { textContent: dd, className: low ? 'low' : '' }))))

  const total = s.to - s.from
  $('line').replaceChildren(...s.segments.map(x => {
    const i = el('i', { className: 'st-' + x.state, title: `${STATES[x.state]} : ${WHEN.format(x.from)} à ${WHEN.format(x.to)} (${duration(x.to - x.from)})` })
    i.style.flex = `${(x.to - x.from) / total} 1 0`
    return i
  }))
  $('lineAxis').replaceChildren(...[0, 0.5, 1].map(k => el('span', { textContent: WHEN.format(s.from + total * k) })))
  $('legend').replaceChildren(...Object.keys(STATES).filter(k => s.time[k]).map(k =>
    el('li', {}, el('i', { className: 'st-' + k }), STATES[k], el('span', { textContent: duration(s.time[k]) }))))

  $('events').replaceChildren(...(s.events.length ? s.events.map(e =>
    el('div', { className: 'ev ' + e.k }, el('time', { textContent: WHEN.format(e.t), title: FULL.format(e.t) }), el('b', { textContent: e.k === 'cut' ? 'Coupure' : 'Mention' }), el('span', { textContent: e.text })))
    : [el('p', { className: 'empty', textContent: 'Ni coupure ni mention.' })]))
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
const NUM = new Intl.NumberFormat('fr-FR')
function mobRow (label, m, icon) {
  return el('tr', {}, el('th', { scope: 'row' }, ...(icon ? [icon] : []), label), el('td', { textContent: NUM.format(m.spawned) }), el('td', { textContent: NUM.format(m.dead) }))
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
// Morts d'une cause et leurs loots : moyenne par mob vue au sol, étendue aux morts trop lointaines pour voir leurs loots
function causeRow (cause, b) {
  const loots = Object.entries(b.loot).sort((x, y) => y[1] - x[1]).map(([name, count]) => {
    const icon = el('img', { alt: '' }), each = count / Math.max(b.near, 1)
    itemIcon({ name }).then(src => { if (src) icon.src = src; else icon.remove() })
    return el('li', {}, icon, LOOT[name] ?? name.replace(/_/g, ' '), el('b', { textContent: '≈ ' + NUM.format(Math.round(each * Math.max(b.dead, b.near))) }),
      el('span', { textContent: `${each < 0.01 ? '< 0,01' : AVG.format(each)} par mob` }))
  })
  const row = el('td', { colSpan: 3 }, el('p', {}, cause === 'wither' ? 'Tués par le wither' : 'Tués autrement', el('b', { textContent: NUM.format(b.dead) })),
    loots.length ? el('ul', {}, ...loots) : el('p', { className: 'empty', textContent: b.near ? 'Aucun loot vu au sol.' : 'Trop loin du bot pour voir les loots.' }))
  return el('tr', { className: 'cause' }, row)
}
function renderMobs (list, around) {
  $('mobsEmpty').textContent = 'Aucun mob de spawner vu sur cette période.' + (around
    ? ` À portée du bot en ce moment : ${plural(around.spawners, 'spawner')}, ${plural(around.mobs, 'mob')}.` : '')
  $('mobs').hidden = !list.length
  $('mobsEmpty').hidden = list.length > 0
  $('mobRows').replaceChildren(...list.flatMap(m => {
    const icon = el('img', { alt: '' })
    itemIcon({ name: m.name + '_spawn_egg' }).then(src => { if (src) icon.src = src; else icon.style.visibility = 'hidden' })
    return [mobRow(MOBS[m.name] ?? m.name.replace(/_/g, ' '), m, icon), ...['wither', 'other'].filter(c => m.by[c]?.dead).map(c => causeRow(c, m.by[c]))]
  }))
  const total = list.reduce((t, m) => ({ spawned: t.spawned + m.spawned, dead: t.dead + m.dead }), { spawned: 0, dead: 0 })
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
    `${duration((s.time.jeu ?? 0) + (s.time.lobby ?? 0))} connecté`,
    s.cuts ? plural(s.cuts, 'coupure') : 'aucune coupure',
    s.mentions && plural(s.mentions, 'mention'),
    gained && `${plural(gained, 'item')} en plus`,
    spawned && `${NUM.format(spawned)} mob${spawned > 1 ? 's' : ''} de spawner`
  ].filter(Boolean).join(', ') + '.'
  $('welcome').hidden = false
  setRange('absence')
}
$('welcomeClose').onclick = () => { $('welcome').hidden = true }
$('welcome').querySelector('a').onclick = () => { $('welcome').hidden = true }
