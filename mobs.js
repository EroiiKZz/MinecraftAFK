// Mobs sortis des spawners autour du bot : combien apparaissent et meurent, par type.
// Le jeu ne dit pas d'où vient un mob. Deux indices : la fumée d'apparition (statut 20, envoyé juste après
// le mob par un spawner) ou, à défaut, un bloc spawner du même type juste à côté.
const SMOKE = 20
const NEAR = 5, NEAR_Y = 2 // un spawner pose ses mobs à 4 blocs au plus, un étage au-dessus ou en dessous
const SETTLE = 10000 // après une arrivée, les mobs déjà là sont envoyés d'un coup : ils ne viennent pas d'apparaître
const REMEMBERED = 20000 // mobs gardés en mémoire (bot connecté des semaines)
const NOT_MOBS = new Set(['player', 'other', 'object', 'orb', 'projectile', 'global'])
const isMob = e => !!e.name && !NOT_MOBS.has(e.type) && e.name !== 'armor_stand' && e.name !== 'mannequin'

// Type de mob d'un bloc spawner, null si le serveur ne l'envoie pas
function spawnerType (blockEntity) {
  let data = blockEntity
  try { if (data?.type) data = require('prismarine-nbt').simplify(data) } catch { return null }
  const id = data?.SpawnData?.entity?.id ?? data?.SpawnData?.id ?? data?.EntityId
  return typeof id === 'string' ? id.replace(/^minecraft:/, '').toLowerCase() : null
}

function nearSpawner (bot, position, name) {
  const block = bot.registry.blocksByName.spawner ?? bot.registry.blocksByName.mob_spawner
  const p = position.floored()
  for (let dy = -NEAR_Y; dy <= NEAR_Y; dy++) {
    for (let dx = -NEAR; dx <= NEAR; dx++) {
      for (let dz = -NEAR; dz <= NEAR; dz++) {
        const at = p.offset(dx, dy, dz), state = bot.world.getBlockStateId(at)
        if (state == null || state < block.minStateId || state > block.maxStateId) continue
        const type = spawnerType(bot.blockAt(at)?.blockEntity)
        if (!type || type === name) return true
      }
    }
  }
  return false
}

// active() : faux au lobby. take() rend les totaux depuis le dernier appel, ou null : { zombie: { spawned, dead } }
function countMobs (bot, { active, near = nearSpawner }) {
  const seen = new Map() // identifiant unique du mob -> { at, counted } : un mob qui s'éloigne et revient ne compte qu'une fois
  const keyOf = e => e.uuid ?? e.id // pas d'identifiant unique avant la 1.9
  let totals = {}, arrived = Date.now(), last = null
  const add = (name, what) => { (totals[name] ??= { spawned: 0, dead: 0 })[what]++ }
  const arrive = () => { arrived = Date.now() }
  bot.on('login', arrive)
  bot.on('respawn', arrive)
  bot.on('forcedMove', () => { // téléporté (/warp, /home) ; un simple recalage du serveur ne compte pas
    const p = bot.entity.position
    if (!last || p.distanceTo(last) > 16) arrive()
    last = p.clone()
  })
  bot.on('entitySpawn', e => {
    if (!isMob(e) || seen.has(keyOf(e))) return
    const counted = active() && Date.now() - arrived > SETTLE && near(bot, e.position, e.name)
    seen.set(keyOf(e), { at: Date.now(), counted })
    if (seen.size > REMEMBERED) seen.delete(seen.keys().next().value)
    if (counted) add(e.name, 'spawned')
  })
  bot._client.on('entity_status', ({ entityId, entityStatus }) => {
    const e = entityStatus === SMOKE && bot.entities[entityId], mob = e && seen.get(keyOf(e))
    if (!mob || mob.counted || Date.now() - mob.at > 2000 || !active()) return
    mob.counted = true
    add(e.name, 'spawned')
  })
  // Seule la mort annoncée par le serveur compte : un mob qui disparaît ou s'éloigne n'est pas mort
  bot.on('entityDead', e => {
    if (seen.get(keyOf(e))?.counted) add(e.name, 'dead')
    seen.delete(keyOf(e))
  })
  bot.on('entityGone', e => { if (!e.uuid) seen.delete(e.id) })
  return {
    take () {
      const out = Object.keys(totals).length ? totals : null
      totals = {}
      return out
    }
  }
}

module.exports = { countMobs, spawnerType }
