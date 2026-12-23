// Vue 3D : les blocs que le bot pourrait voir autour de lui, et rien d'autre.
// On part de la tête du bot et on avance de proche en proche dans l'air : seules les faces touchées sont envoyées.
// Une pièce fermée se voit donc comme une maison de poupée, sans la montagne ni les grottes autour.
const { Vec3 } = require('vec3')
const RADIUS = 20 // blocs de chaque côté
const UP = 12, DOWN = 10
const W = RADIUS * 2 + 1, H = UP + DOWN + 1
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
    info = {
      air: AIR.has(block.name),
      solid: !block.transparent && JSON.stringify(block.shapes) === '[[0,0,0,1,1,1]]', // cache tout ce qu'il y a derrière
      name: block.name,
      props: block.getProperties()
    }
    cache.set(id, info)
  }
  return info
}

// getState(x, y, z) : identifiant de l'état du bloc ; center : case du bot
// -> { origin, palette: [{ name, props }], blocks: [x, y, z, palette, faces, …] (relatif à origin), roof }
function scan (registry, getState, center) {
  const origin = [center.x - RADIUS, center.y - DOWN, center.z - RADIUS]
  const at = (x, y, z) => (y * W + z) * W + x
  const inside = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < W && y < H && z < W
  const states = new Array(W * W * H)
  const info = (x, y, z) => (states[at(x, y, z)] ??= blockInfo(registry, getState(origin[0] + x, origin[1] + y, origin[2] + z) ?? 0))
  const seen = new Uint8Array(W * W * H), faces = new Uint8Array(W * W * H)
  // départ : la tête du bot, sinon ses pieds (accroupi sous une dalle…)
  const start = [DOWN + 1, DOWN].find(y => !info(RADIUS, y, RADIUS).solid) ?? DOWN + 1
  const queue = [[RADIUS, start, RADIUS]]
  seen[at(...queue[0])] = 1
  for (let i = 0; i < queue.length; i++) {
    const [x, y, z] = queue[i], here = info(x, y, z)
    DIRS.forEach(([dx, dy, dz], d) => {
      const nx = x + dx, ny = y + dy, nz = z + dz
      if (!inside(nx, ny, nz)) return
      const next = info(nx, ny, nz), k = at(nx, ny, nz)
      // entre deux blocs d'eau ou deux vitres pareilles, la face commune ne se voit pas
      if (!next.air && next.name !== here.name) faces[k] |= 1 << (d ^ 1)
      if (next.solid || seen[k]) return
      seen[k] = 1
      queue.push([nx, ny, nz])
    })
  }
  const palette = [], index = new Map(), blocks = []
  for (let y = 0; y < H; y++) {
    for (let z = 0; z < W; z++) {
      for (let x = 0; x < W; x++) {
        const k = at(x, y, z)
        if (!faces[k] && !seen[k]) continue
        const b = info(x, y, z)
        if (b.air) continue
        let p = index.get(b)
        if (p == null) { index.set(b, p = palette.length); palette.push({ name: b.name, props: b.props }) }
        blocks.push(x, y, z, p, faces[k])
      }
    }
  }
  let roof = null // plafond au-dessus du bot : la page le retire pour qu'on voie l'intérieur
  for (let y = DOWN + 2; y < H && roof == null; y++) if (info(RADIUS, y, RADIUS).solid) roof = y
  return { origin, palette, blocks, roof }
}

const round = n => Math.round(n * 20) / 20
// Joueurs et mobs proches, les plus près d'abord
function entities (bot, skins) {
  const me = bot.entity.position
  return Object.values(bot.entities)
    .filter(e => e.position && (e === bot.entity || (e.type !== 'other' && e.type !== 'object' && e.type !== 'orb' && e.type !== 'projectile' && e.name !== 'armor_stand')))
    .map(e => ({ e, d: Math.max(Math.abs(e.position.x - me.x), Math.abs(e.position.z - me.z)) }))
    .filter(({ e, d }) => d <= RADIUS && Math.abs(e.position.y - me.y) < UP)
    .sort((a, b) => a.d - b.d).slice(0, 40)
    .map(({ e }) => ({
      me: e === bot.entity || undefined,
      player: e.type === 'player' ? (e.username ?? bot.username) : undefined,
      skin: e.type === 'player' ? skins[e.username ?? bot.username] ?? undefined : undefined,
      name: e.name,
      w: e.width || 0.6,
      h: e.height || 1.8,
      yaw: round(e.yaw || 0),
      at: [round(e.position.x), round(e.position.y), round(e.position.z)]
    }))
}

// Un relevé à la fois, seulement si quelqu'un regarde : rien n'est calculé quand la vue 3D est fermée
function watchScene (bot, { watching, skins, emit }) {
  let dirty = true, last = '', lastEntities = '', center = null, scanned = 0
  const pos = new Vec3(0, 0, 0)
  const getState = (x, y, z) => { pos.set(x, y, z); return bot.world.getBlockStateId(pos) }
  const near = p => center && Math.abs(p.x - center.x) <= RADIUS && Math.abs(p.z - center.z) <= RADIUS
  const touch = () => { dirty = true }
  bot.on('blockUpdate', (_, block) => { if (block && near(block.position)) dirty = true })
  bot.on('chunkColumnLoad', touch)
  bot.on('respawn', () => { center = null; dirty = true })
  const tick = (force = false) => {
    if (!watching() || !bot.entity?.position) return
    const here = bot.entity.position.floored()
    if (!center || here.distanceTo(center) > 4) dirty = true
    if (force || (dirty && Date.now() - scanned > 3000)) { // une ferme en marche change sans arrêt : un relevé toutes les 3 s au plus
      dirty = false
      center = here
      scanned = Date.now()
      const scene = { type: 'scene', ...scan(bot.registry, getState, center) }
      const text = JSON.stringify(scene)
      if (force || text !== last) emit(scene)
      last = text
    }
    const list = entities(bot, skins()), text = JSON.stringify(list)
    if (force || text !== lastEntities) emit({ type: 'entities', list })
    lastEntities = text
  }
  const timer = setInterval(tick, 500)
  bot.on('end', () => clearInterval(timer))
  return { refresh: () => tick(true) }
}

module.exports = { scan, watchScene, RADIUS, UP, DOWN }
