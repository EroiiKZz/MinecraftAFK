// Vue 3D : les blocs que le bot pourrait voir autour de lui, et rien d'autre.
// On part de la tête du bot et on avance de proche en proche dans l'air : seules les faces touchées sont envoyées.
// Une pièce fermée se voit donc comme une maison de poupée, sans la montagne ni les grottes autour.
const { Vec3 } = require('vec3')
const RADIUS = 20 // blocs de chaque côté, par défaut
const RADII = [20, 32, 48, 64, 96] // choix de la page
const above = r => Math.round(r / 2) + 2, below = r => Math.round(r / 4) + 5
const DIRS = [[0, 1, 0], [0, -1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]] // haut, bas, nord, sud, ouest, est : même ordre dans view3d.js
const AIR = new Set(['air', 'cave_air', 'void_air', 'barrier', 'light', 'structure_void', 'moving_piston'])

// État de bloc -> ce qu'il faut savoir pour l'afficher (une fois par état et par version)
const infos = new Map()
function blockInfo (registry, id) {
  let cache = infos.get(registry)
  if (!cache) infos.set(registry, cache = new Map())
  let info = cache.get(id)
  if (!info) {
    const block = require('prismarine-block')(registry).fromStateId(id, 0)
    const solid = !block.transparent && JSON.stringify(block.shapes) === '[[0,0,0,1,1,1]]'
    const volume = (block.shapes ?? []).reduce((v, [x, y, z, X, Y, Z]) => v + (X - x) * (Y - y) * (Z - z), 0)
    info = {
      air: !block.name || AIR.has(block.name),
      solid, // cache tout ce qu'il y a derrière
      wall: solid || /_leaves$/.test(block.name) || (!block.transparent && volume >= 0.4), // la caméra s'arrête devant
      name: block.name,
      props: block.getProperties()
    }
    cache.set(id, info)
  }
  return info
}

// getState(x, y, z) : identifiant de l'état du bloc ; center : case du bot
// -> { origin, size, palette: [{ name, props, wall }], blocks, roof } ; blocks : 6 octets par bloc (x, y, z relatifs à origin, faces, palette sur 2)
// Générateur : rend la main tous les SLICE blocs, pour qu'une grande distance ne fige pas le chat
const SLICE = 60000
function * scanSteps (registry, getState, center, radius = RADIUS) {
  const UP = above(radius), DOWN = below(radius), W = radius * 2 + 1, H = UP + DOWN + 1, WW = W * W
  const [ox, oy, oz] = [center.x - radius, center.y - DOWN, center.z - radius]
  const total = WW * H, seen = new Uint8Array(total), faces = new Uint8Array(total), queue = new Int32Array(total)
  const states = new Uint16Array(total), kinds = [null], cache = new Map() // case -> rang dans kinds, 0 : pas encore lue
  const load = (k, x, y, z) => {
    const id = getState(ox + x, oy + y, oz + z) ?? 0
    let n = cache.get(id)
    if (!n) cache.set(id, n = kinds.push(blockInfo(registry, id)) - 1)
    return (states[k] = n)
  }
  const info = (x, y, z) => { const k = (y * W + z) * W + x; return kinds[states[k] || load(k, x, y, z)] }
  // départ : la tête du bot, sinon ses pieds (accroupi sous une dalle…)
  const start = [DOWN + 1, DOWN].find(y => !info(radius, y, radius).solid) ?? DOWN + 1
  const steps = DIRS.map(([dx, dy, dz]) => (dy * W + dz) * W + dx)
  let length = 1
  queue[0] = (start * W + radius) * W + radius
  seen[queue[0]] = 1
  for (let i = 0; i < length; i++) {
    if (i % SLICE === SLICE - 1) yield
    const k = queue[i], y = (k / WW) | 0, rest = k - y * WW, z = (rest / W) | 0, x = rest - z * W, here = kinds[states[k]]
    for (let d = 0; d < 6; d++) {
      const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2]
      if (nx < 0 || ny < 0 || nz < 0 || nx >= W || ny >= H || nz >= W) continue
      const n = k + steps[d], next = kinds[states[n] || load(n, nx, ny, nz)]
      // entre deux blocs d'eau ou deux vitres pareilles, la face commune ne se voit pas
      if (!next.air && next.name !== here.name) faces[n] |= 1 << (d ^ 1)
      if (next.solid || seen[n]) continue
      seen[n] = 1
      queue[length++] = n
    }
  }
  const palette = [], index = new Map(), found = []
  for (let k = 0; k < total; k++) {
    if (k % (SLICE * 10) === SLICE * 10 - 1) yield
    if (!faces[k] && !seen[k]) continue
    const b = kinds[states[k]]
    if (b.air) continue
    let p = index.get(b)
    if (p == null) { index.set(b, p = palette.length); palette.push({ name: b.name, props: b.props, wall: b.wall || undefined }) }
    found.push(k % W, Math.floor(k / WW), Math.floor(k / W) % W, faces[k], p & 255, p >> 8)
  }
  let roof = null // plafond au-dessus du bot : la page le retire pour qu'on voie l'intérieur
  for (let y = DOWN + 2; y < Math.min(H, DOWN + 13) && roof == null; y++) if (info(radius, y, radius).solid) roof = y
  return { origin: [ox, oy, oz], size: [W, H], radius, palette, blocks: Uint8Array.from(found), roof }
}
function scan (...args) {
  const steps = scanSteps(...args)
  for (;;) { const { done, value } = steps.next(); if (done) return value }
}
async function scanGently (...args) {
  const steps = scanSteps(...args)
  for (;;) {
    const { done, value } = steps.next()
    if (done) return value
    await new Promise(resolve => setImmediate(resolve))
  }
}

const round = n => Math.round(n * 20) / 20
// Le bot puis les joueurs et mobs proches, les plus près d'abord. Le bot y est toujours : la caméra le suit,
// même noyé dans la foule d'une zone AFK ou retiré de la liste des entités par le serveur
function entities (bot, skins, radius) {
  const me = bot.entity.position
  const others = Object.values(bot.entities)
    .filter(e => e.position && e.id !== bot.entity.id && e.type !== 'other' && e.type !== 'object' && e.type !== 'orb' && e.type !== 'projectile' && e.name !== 'armor_stand')
    .map(e => ({ e, d: Math.max(Math.abs(e.position.x - me.x), Math.abs(e.position.z - me.z)) }))
    .filter(({ e, d }) => d <= radius && Math.abs(e.position.y - me.y) < above(radius))
    .sort((a, b) => a.d - b.d).slice(0, 40).map(({ e }) => e)
  return [bot.entity, ...others]
    .map(e => ({
      me: e === bot.entity || undefined,
      player: e.type === 'player' ? (e.username ?? bot.username) : undefined,
      ...(e.type === 'player' ? skins[e.username ?? bot.username] : null), // { skin, slim }
      name: e.name,
      w: e.width || 0.6,
      h: e.height || 1.8,
      yaw: round(e.yaw || 0),
      at: [round(e.position.x), round(e.position.y), round(e.position.z)]
    }))
}

// Un relevé à la fois, seulement si quelqu'un regarde : rien n'est calculé quand la vue 3D est fermée.
// radii() : distances demandées par les pages ouvertes ; emit(radius, message) ; chaque distance a son propre relevé
function watchScene (bot, { radii, skins, emit }) {
  const scenes = new Map()
  const pos = new Vec3(0, 0, 0)
  const column = (x, z) => bot.world.getColumn(x >> 4, z >> 4)
  // Distance des chunks reçus autour du bot, pour dire à la page quand le serveur n'en envoie pas plus
  function received (here) {
    let n = 0
    while (n < 32 && [[16, 0], [-16, 0], [0, 16], [0, -16]].some(([x, z]) => column(here.x + x * (n + 1), here.z + z * (n + 1)))) n++
    return n
  }
  const touch = p => { for (const s of scenes.values()) if (!p || (s.center && Math.abs(p.x - s.center.x) <= s.radius && Math.abs(p.z - s.center.z) <= s.radius)) s.dirty = true }
  bot.on('blockUpdate', (_, block) => { if (block) touch(block.position) })
  bot.on('chunkColumnLoad', () => { for (const s of scenes.values()) { s.dirty = true; s.loading = true } })
  bot.on('respawn', () => { for (const s of scenes.values()) { s.center = null; s.dirty = true } })
  // Les blocs se lisent chunk par chunk, sans repasser par le monde à chaque fois
  function reader () {
    const chunks = new Map(), minY = bot.game?.minY ?? 0, maxY = minY + (bot.game?.height ?? 256)
    let cx = null, cz = null, chunk = null
    return (x, y, z) => {
      if (y < minY || y >= maxY) return 0
      if (x >> 4 !== cx || z >> 4 !== cz) {
        cx = x >> 4; cz = z >> 4
        const key = cx * 4096 + cz
        if (!chunks.has(key)) chunks.set(key, column(x, z))
        chunk = chunks.get(key)
      }
      if (!chunk) return 0
      pos.x = x & 15; pos.y = y; pos.z = z & 15
      return chunk.getBlockStateId(pos)
    }
  }
  async function look (radius, force) {
    let s = scenes.get(radius)
    if (!s) scenes.set(radius, s = { radius, dirty: true, loading: true, center: null, scanned: 0, last: '', entities: '', busy: false })
    if (s.busy) { s.again ||= force; return } // relevé en cours
    const here = bot.entity.position.floored()
    const jumped = !s.center || here.distanceTo(s.center) > radius / 2
    if (!s.center || here.distanceTo(s.center) > Math.max(4, radius / 8)) s.dirty = true
    if (jumped && !column(here.x, here.z)) { // monde ou zone pas encore reçus : la page l'annonce au lieu de montrer du vide
      if (force || s.last !== 'waiting') emit(radius, { type: 'scene', waiting: true })
      s.last = 'waiting'
      s.entities = ''
      s.center = null
      return
    }
    // une ferme en marche change sans arrêt : un relevé toutes les 3 s au plus, plus rare quand on voit loin ; plus vif à l'arrivée
    const wait = s.loading ? 1000 : 3000 * radius / RADIUS
    if (force || jumped || (s.dirty && Date.now() - s.scanned > wait)) {
      s.dirty = s.loading = false
      s.center = here
      s.busy = true
      let scene
      try { scene = await scanGently(bot.registry, reader(), here, radius) } finally { s.busy = false }
      s.scanned = Date.now()
      if (scenes.get(radius) !== s || s.center !== here) return // page fermée ou monde changé entre-temps
      const message = { type: 'scene', ...scene, blocks: Buffer.from(scene.blocks).toString('base64'), chunks: received(here) }
      const text = JSON.stringify(message)
      force ||= s.again
      s.again = false
      if (force || text !== s.last) emit(radius, message)
      s.last = text
    }
    const list = entities(bot, skins(), radius), text = JSON.stringify(list)
    if (force || text !== s.entities) emit(radius, { type: 'entities', list })
    s.entities = text
  }
  function tick (force = null) {
    const wanted = new Set(radii())
    for (const r of scenes.keys()) if (!wanted.has(r)) scenes.delete(r) // plus personne à cette distance
    if (!bot.entity?.position || !Number.isFinite(bot.entity.position.x)) return
    for (const r of wanted) {
      look(r, force === r || force === 'all').catch(e => console.warn(`Vue 3D : ${e.stack}`)) // la vue ne doit jamais arrêter le client
    }
  }
  const timer = setInterval(tick, 500)
  bot.on('end', () => clearInterval(timer))
  return { refresh: (radius = 'all') => tick(radius) }
}

module.exports = { scan, scanSteps, entities, watchScene, RADIUS, RADII, above, below }
