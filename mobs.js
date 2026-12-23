// Mobs sortis des spawners autour du bot : combien apparaissent et meurent, par type, de quoi, et ce qu'ils lâchent.
// Le jeu ne dit pas d'où vient un mob. Deux indices : la fumée d'apparition (statut 20, envoyé juste après
// le mob par un spawner) ou, à défaut, un bloc spawner du même type juste à côté.
const SMOKE = 20
const NEAR = 5, NEAR_Y = 2 // un spawner pose ses mobs à 4 blocs au plus, un étage au-dessus ou en dessous
const SETTLE = 10000 // après une arrivée, les mobs déjà là sont envoyés d'un coup : ils ne viennent pas d'apparaître
const DROP = 300 // ms entre la chute des loots et l'annonce de la mort
const LOOT_RANGE = 30 // au-delà, un serveur Spigot/Paper n'envoie plus les items au sol (32 par défaut)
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

const spawnerBlock = bot => bot.registry.blocksByName.spawner ?? bot.registry.blocksByName.mob_spawner
function nearSpawner (bot, position, name) {
  const block = spawnerBlock(bot)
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

// Noms des types de dégâts dans l'ordre du serveur : les coups reçus n'en donnent que le numéro (1.19.4+)
function damageTypes (packet) {
  const short = k => String(k).replace(/^minecraft:/, '')
  if (packet.id) return packet.id === 'minecraft:damage_type' ? packet.entries.map(e => short(e.key)) : null // 1.20.5+
  const codec = packet.codec ?? packet.dimensionCodec // avant : tous les registres d'un coup
  try {
    const list = require('prismarine-nbt').simplify(codec)['minecraft:damage_type']?.value
    return list ? list.reduce((out, e) => { out[e.id] = short(e.name); return out }, []) : null
  } catch { return null }
}

// active() : faux au lobby. take() rend les totaux depuis le dernier appel, ou null :
// { zombie: { spawned, dead, by: { wither | other: { dead, near, loot: { rotten_flesh: 12 } } } } }
// near : morts assez proches pour que le serveur nous envoie aussi leurs loots ; la moyenne se fait sur celles-là
function countMobs (bot, { active, near = nearSpawner }) {
  const seen = new Map() // identifiant unique du mob -> { at, counted } : un mob qui s'éloigne et revient ne compte qu'une fois
  const keyOf = e => e.uuid ?? e.id // pas d'identifiant unique avant la 1.9
  let totals = {}, arrived = Date.now(), last = null, types = []
  const of = name => (totals[name] ??= { spawned: 0, dead: 0, by: {} })
  const by = (name, cause) => (of(name).by[cause] ??= { dead: 0, near: 0, loot: {} })
  const arrive = () => { arrived = Date.now() }
  const onTypes = packet => { types = damageTypes(packet) ?? types }
  bot._client.setMaxListeners(20) // mineflayer est déjà à la limite de 10 qui déclenche un avertissement
  bot._client.on('registry_data', onTypes)
  bot._client.on('login', onTypes)
  bot.on('login', arrive)
  bot.on('respawn', arrive)
  bot.on('forcedMove', () => { // téléporté (/warp, /home) ; un simple recalage du serveur ne compte pas
    const p = bot.entity.position
    if (!last || p.distanceTo(last) > 16) arrive()
    last = p.clone()
  })
  bot.on('entitySpawn', e => {
    if (e.name === 'item') return newborn.set(e.id, { at: Date.now(), position: e.position.clone() })
    if (!isMob(e) || seen.has(keyOf(e))) return
    const counted = active() && Date.now() - arrived > SETTLE && near(bot, e.position, e.name)
    seen.set(keyOf(e), { at: Date.now(), counted })
    if (seen.size > REMEMBERED) seen.delete(seen.keys().next().value)
    if (counted) of(e.name).spawned++
  })
  bot._client.on('entity_status', ({ entityId, entityStatus }) => {
    const e = entityStatus === SMOKE && bot.entities[entityId], mob = e && seen.get(keyOf(e))
    if (!mob || mob.counted || Date.now() - mob.at > 2000 || !active()) return
    mob.counted = true
    of(e.name).spawned++
  })

  // Cause de la mort : le dernier coup reçu. Effet Wither (rose, crâne), crâne ou attaque du boss : « wither »
  bot._client.on('damage_event', ({ entityId, sourceTypeId, sourceCauseId, sourceDirectId }) => {
    const mob = bot.entities[entityId] && seen.get(keyOf(bot.entities[entityId]))
    if (!mob) return
    const from = [sourceCauseId, sourceDirectId].map(id => bot.entities[id - 1]?.name) // numéro + 1, 0 = personne
    mob.wither = /^wither(_skull)?$/.test(types[sourceTypeId] ?? '') || from.some(n => n === 'wither' || n === 'wither_skull')
  })

  // Loots : le serveur fait tomber les items d'un mob juste avant d'annoncer sa mort, au même endroit.
  // Chaque mort prend donc les items tout juste tombés là ; ceux qui restent vont à une mort voisine, si l'ordre était inversé.
  const newborn = new Map() // items dont on attend le contenu
  let items = [], deaths = []
  const beside = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) <= 2 && Math.abs(a.y - b.y) <= 6 // en chute, la position connue du mob a du retard
  const give = (death, item) => {
    if (!death.counted || !death.near) return // mob naturel, ou trop loin pour entrer dans la moyenne
    const { loot } = by(death.name, death.cause)
    loot[item.name] = (loot[item.name] ?? 0) + item.count
  }
  const sweep = () => {
    const now = Date.now()
    items = items.filter(item => {
      if (now - item.at <= DROP) return true
      const close = deaths.filter(d => Math.abs(d.at - item.at) <= DROP && beside(d.position, item.position))
      const death = close.find(d => !d.served) ?? close[0]
      if (death) give(death, item)
      return false
    })
    deaths = deaths.filter(d => now - d.at <= DROP * 3)
    for (const [id, n] of newborn) if (now - n.at > 2000) newborn.delete(id)
  }
  bot.on('itemDrop', e => { // envoyé aussi quand un tas grossit : seul le premier contenu compte
    const born = newborn.get(e.id)
    if (!born || !newborn.delete(e.id)) return
    let item
    try { item = e.getDroppedItem() } catch {}
    sweep()
    if (item?.name) items.push({ ...born, name: item.name, count: item.count })
  })
  // Seule la mort annoncée par le serveur compte : un mob qui disparaît ou s'éloigne n'est pas mort
  bot.on('entityDead', e => {
    const mob = seen.get(keyOf(e))
    if (!mob) return
    seen.delete(keyOf(e))
    sweep()
    const death = { at: Date.now(), position: e.position.clone(), name: e.name, counted: mob.counted, near: false, cause: mob.wither ? 'wither' : 'other' }
    if (mob.counted) {
      of(e.name).dead++
      const b = by(e.name, death.cause), me = bot.entity.position
      b.dead++
      death.near = Math.hypot(e.position.x - me.x, e.position.z - me.z) <= LOOT_RANGE
      if (death.near) b.near++
    }
    items = items.filter(item => {
      if (death.at - item.at > DROP || !beside(death.position, item.position)) return true
      give(death, item)
      death.served = true
      return false
    })
    deaths.push(death)
  })
  bot.on('entityGone', e => { if (!e.uuid) seen.delete(e.id) })
  return {
    take () {
      sweep()
      const out = Object.keys(totals).length ? totals : null
      totals = {}
      return out
    },
    // Ce que le bot a autour de lui, pour comprendre un tableau vide
    around () {
      const block = spawnerBlock(bot)
      return {
        mobs: Object.values(bot.entities).filter(isMob).length,
        spawners: bot.findBlocks({ matching: block.id, maxDistance: 64, count: 200 }).length
      }
    }
  }
}

module.exports = { countMobs, spawnerType, damageTypes }
