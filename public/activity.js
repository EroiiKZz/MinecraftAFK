/* global $, el, headEl, send, itemIcon, FULL */
// Vue « Activité » : bilan d'une période et frise de la connexion. Les calculs sont dans activity.js, côté serveur.
const STATES = { jeu: 'En jeu', lobby: 'Au lobby', coupe: 'Coupé', arret: 'Déconnecté par toi', ferme: 'Pas de relevé' }
const WHEN = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
let range = 'absence'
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
    $('actEmpty').textContent = s.empty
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
  $('gains').replaceChildren(...(s.items.length ? s.items.map(gainEl)
    : [el('p', { className: 'empty', textContent: s.tracked ? 'Ton inventaire n’a pas changé.' : 'Aucun changement relevé en jeu sur cette période.' })]))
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
  $('welcomeText').textContent = `(${duration(s.to - s.from)}) : ` + [
    `${duration((s.time.jeu ?? 0) + (s.time.lobby ?? 0))} connecté`,
    s.cuts ? plural(s.cuts, 'coupure') : 'aucune coupure',
    s.mentions && plural(s.mentions, 'mention'),
    gained && `${plural(gained, 'item')} en plus`
  ].filter(Boolean).join(', ') + '.'
  $('welcome').hidden = false
  setRange('absence')
}
$('welcomeClose').onclick = () => { $('welcome').hidden = true }
$('welcome').querySelector('a').onclick = () => { $('welcome').hidden = true }
