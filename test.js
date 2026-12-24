// Vérifs du rendu du chat : npm test
const assert = require('assert')
const { render } = require('./chathtml')

// Le texte et les couleurs venus du serveur ne peuvent pas injecter de HTML
assert.strictEqual(render({ text: '<b>"x"</b>' }), '&lt;b&gt;&quot;x&quot;&lt;/b&gt;')
assert.strictEqual(render({ text: 'a', color: 'red;background:url(x)' }), 'a')
assert.strictEqual(render({ text: 'a', color: '#12ab34', bold: true }), '<span style="color:#12ab34;font-weight:bold">a</span>')

// Traduction avec arguments
assert.strictEqual(render({ translate: 'chat.type.text', with: ['Bob', { text: 'salut' }] }), '&lt;Bob&gt; salut')

// Bulle d'un item partagé (format 1.21.5+) : nom, enchantement, lore, attribut, id
const html = render({
  text: '[épée]',
  hover_event: {
    action: 'show_item',
    id: 'minecraft:diamond_sword',
    count: 1,
    components: {
      'minecraft:custom_name': { text: 'Lame <3', color: 'gold' },
      'minecraft:enchantments': { 'minecraft:sharpness': 5, 'minecraft:mending': 1 },
      'minecraft:lore': [{ text: 'Forgée au lobby' }],
      'minecraft:attribute_modifiers': [{ type: 'minecraft:attack_damage', amount: 7, operation: 'add_value', id: 'x', slot: 'mainhand' }]
    }
  }
})
const tip = html.match(/data-tip="([^"]*)"/)[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
for (const part of ['Lame &lt;3', 'Sharpness V', 'Mending<', 'Forgée au lobby', '+7 Attack Damage', 'minecraft:diamond_sword']) {
  assert(tip.includes(part), `bulle sans « ${part} » : ${tip}`)
}

// Bulle de texte (ancien format) et icône du pack
assert(render({ text: 'Pseudo', hoverEvent: { action: 'show_text', contents: 'Niveau 12' } }).includes('data-tip="Niveau 12"'))
const pack = { fonts: { 'minecraft:default': { '\uE001': '<i class="g"></i>' } } }
assert.strictEqual(render({ text: '\uE001 Admin' }, pack), '<i class="g"></i> Admin')
assert.strictEqual(render({ text: '\uE001', font: 'autre:police' }, pack), '\uE001')

console.log('rendu du chat : OK')

// Codes § hérités : appliqués, jamais affichés
assert.strictEqual(render({ text: '§f§a§i§r§x§a§e§r§o' }), '') // marqueur de mod de minimap : invisible en jeu
assert.strictEqual(render({ text: '§aVert §lgras§r fin' }), '<span style="color:#55FF55">Vert </span><span style="color:#55FF55;font-weight:bold">gras</span> fin')
assert.strictEqual(render({ text: '§x§f§f§0§0§0§0rouge' }), '<span style="color:#ff0000">rouge</span>')

// Chaînes NBT de Java (UTF-8 modifié) : un emoji hors plan de base n'est pas cassé
const javaUtf8 = require('./mutf8')
assert.strictEqual(javaUtf8(Buffer.from([0x41, 0xED, 0xA0, 0xBD, 0xED, 0xB8, 0x80]), 0, 7), 'A😀')

console.log('codes § et chaînes Java : OK')

// Clics : commande (format 1.21.5+ et ancien), lien http seulement
assert(render({ text: '[Elytra]', click_event: { action: 'run_command', command: '/invshare abc' } }).includes('class="clk" data-act="run" data-val="/invshare abc"'))
assert(render({ text: 'x', clickEvent: { action: 'suggest_command', value: '/msg Bob ' } }).includes('data-act="suggest" data-val="/msg Bob "'))
assert(!render({ text: 'x', click_event: { action: 'open_url', url: 'javascript:alert(1)' } }).includes('data-act'))
console.log('clics : OK')

// Auteur d'un message (tête affichée dans le chat)
const { senderName } = require('./chathtml')
const online = { Bob: null, Alice_1: null, constructor2: null }
for (const [text, expected] of [
  ['[126] ManChild  Bob⭐ ➤  Alice_1: salut', 'Bob'], ['<Alice_1> salut', 'Alice_1'], ['[Bob -> moi] coucou', 'Bob'], ['Bob: ok', 'Bob'],
  ['» Bob est arrivé', null], ['Vote » Bob vient de voter', null], ['Bob a atteint le palier 52 !', null], ['constructor: x', null]
]) assert.strictEqual(senderName(text, online), expected, text)
console.log('auteurs : OK')

// Autocomplétion : mots fixes, pseudos, demande au serveur, argument qui prend toute la ligne
const { suggest } = require('./complete')
const node = (type, name, children, extra) => ({ flags: { command_node_type: type }, children, extraNodeData: { name, ...extra } })
const tree = {
  rootIndex: 0,
  nodes: [node(0, undefined, [1, 2, 4, 6]), node(1, 'warp', [3]), node(1, 'gamemode', [5]),
    node(2, 'args', [], { parser: 'brigadier:string', properties: 'GREEDY_PHRASE', suggestionType: 'minecraft:ask_server' }),
    node(1, 'WarpList', []), node(1, 'creative', [7]), { ...node(1, 'gm', []), redirectNode: 2 }, node(2, 'target', [], { parser: 'minecraft:entity' })]
}
assert.deepStrictEqual(suggest(tree, '/wa'), { start: 1, matches: ['WarpList', 'warp'], ask: false, players: false })
assert.deepStrictEqual(suggest(tree, '/gm c'), { start: 4, matches: ['creative'], ask: false, players: false })
assert.deepStrictEqual(suggest(tree, '/gamemode creative B'), { start: 19, matches: [], ask: false, players: true })
assert.strictEqual(suggest(tree, '/warp a b c').ask, true)
assert.deepStrictEqual(suggest(tree, '/inconnu x'), { start: 9, matches: [], ask: false, players: false })
console.log('autocomplétion : OK')

// Reconnexion : quand s'arrêter, et à quel rythme
const { finalKick, retryDelay, findItem, autopilot } = require('./auto')
for (const [text, expected] of [
  ['Vous êtes banni(e) : triche', true], ['You are banned from this server', true], ['Expulsé pour inactivité', true], ['Mot de passe incorrect', true],
  ['You logged in from another location', true], ['Le serveur redémarre', false], ['Server closed', false], ['Vous êtes déjà connecté(e) à ce proxy !', false], ['Bannière mise à jour', false]
]) assert.strictEqual(finalKick(text), expected, text)
assert.deepStrictEqual([retryDelay(0, 0), retryDelay(1, 1), retryDelay(50, 1000), retryDelay(50, 3600001)], [15000, 30000, 60000, null])
const named = n => ({ name: 'emerald', customName: n })
assert.strictEqual(findItem([null, { name: 'glass' }, named('Déconnexion'), named('§aCONNEXION À VIKINGCRAFT')], 'connexion', String), 3)
assert.strictEqual(findItem([named('Connexion')], ' ', String), -1)

// Lobby : /login seulement sur demande et 2 fois au plus, clic seulement si on n'est pas venu exprès
const { mock } = require('node:test')
const EventEmitter = require('events')
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1e12 })
const chats = [], clicks = []
let refused = 0
const fake = Object.assign(new EventEmitter(), {
  _client: new EventEmitter(), currentWindow: null, inventory: { slots: [] }, chat: t => chats.push(t), clickWindow: async s => { clicks.push(s) }
})
const auto = autopilot(fake, { server: () => ({ password: 'secret', menuItem: 'Connexion' }), alive: () => true, plain: String, say: t => assert(!t.includes('secret')), onRefused: () => refused++ })
const menu = () => { fake.currentWindow = { inventoryStart: 2, slots: [null, named('Connexion')] }; fake.emit('windowOpen'); mock.timers.tick(500) }
fake._client.emit('login')
mock.timers.tick(2000)
assert.strictEqual(chats.length, 0) // session encore valide : rien n'est envoyé
auto.prompt('» /login VotreMotDePasse'); auto.prompt('» /login VotreMotDePasse')
mock.timers.tick(1000)
assert.deepStrictEqual(chats, ['/login secret'])
for (let i = 0; i < 5; i++) { mock.timers.tick(9000); auto.prompt('» /login VotreMotDePasse') }
assert.deepStrictEqual([chats.length, refused], [2, 1])
menu()
assert.deepStrictEqual(clicks, [1])
fake._client.emit('login') // arrivé en jeu après le clic : on ne touche plus à rien
menu()
assert.strictEqual(clicks.length, 1)
mock.timers.tick(60000)
fake._client.emit('login') // renvoyé au lobby par un redémarrage
menu()
mock.timers.tick(60000) // jeu encore fermé : nouveaux essais
assert(clicks.length > 2)
fake._client.emit('login')
mock.timers.tick(60000)
const before = clicks.length
auto.moved() // /hub tapé à la main
fake._client.emit('login')
menu()
assert.strictEqual(clicks.length, before)
fake.emit('end')
mock.timers.reset()
console.log('reconnexion et lobby : OK')

// Journal d'activité : frise, coupures, mentions, gains nets, trous quand le site est éteint
const { summarize, absences, lastSession, countItems, readSidebar } = require('./activity')
{
  const min = 60e3, s = 'a'
  const states = [[0, 'jeu'], [2, 'jeu'], [4, 'coupe'], [5, 'lobby'], [6, 'jeu'], [8, 'jeu'], [20, 'jeu']].map(([t, v]) => ({ t: t * min, s, k: 'state', v }))
  const inv = (t, n) => ({ t: t * min, s, k: 'inv', v: { iron_ingot: { name: 'iron_ingot', count: n }, ...(t ? {} : { bread: { name: 'bread', count: 2 } }) } })
  const entries = [...states, inv(0, 10), inv(20, 74), { t: 4 * min, s, k: 'cut', text: 'x' }, { t: 7 * min, s: 'autre', k: 'cut', text: 'y' }, { t: 7 * min, s, k: 'mention', text: 'z' }].sort((a, b) => a.t - b.t)
  const r = summarize(entries, s, 1 * min, 21 * min)
  assert.deepStrictEqual(r.segments.map(x => [x.state, x.from / min, x.to / min]), [['jeu', 1, 4], ['coupe', 4, 5], ['lobby', 5, 6], ['jeu', 6, 10], ['ferme', 10, 20], ['jeu', 20, 21]])
  assert.deepStrictEqual([r.cuts, r.mentions, r.level], [1, 1, null])
  assert.deepStrictEqual(r.items.map(i => [i.name, i.count]), [['iron_ingot', 64], ['bread', -2]])
  assert.deepStrictEqual(summarize([], s, 0, 1).segments, [])
  const p = (t, k) => ({ t: t * min, k })
  // un rechargement de page n'est pas une absence, même suivi d'une longue présence
  assert.deepStrictEqual(absences([p(0, 'away'), p(30, 'back'), p(31, 'away'), p(31.01, 'back'), p(90, 'away'), p(91, 'back')]), [{ from: 0, to: 30 * min }])
  assert.deepStrictEqual(Object.values(countItems([{ name: 'a', count: 3 }, null, { name: 'a', count: 4 }, { name: 'a', label: 'Clé', count: 1 }])).map(i => i.count), [7, 1])
}
{ // tableau de la Zone AFK de VikingCraft, puis solde : gains, achat, gain fait hors du site
  const board = ['EroiiKZz', '$ Argent 254M', '★ Niveau 127 /niveau', '💎 Perles 40 /buy', 'Zone AFK', '☄ Tickets 5763 /afk', '⌚ Prochain ticket 10s']
  assert.deepStrictEqual(readSidebar(board), { zone: true, tickets: 5763 })
  assert.deepStrictEqual(readSidebar(board.map(l => l + ' | 7')), { zone: true, tickets: 5763 }) // score affiché à droite
  assert.deepStrictEqual(['Tickets 14.4K', 'Tickets 5 763', 'Tickets : 12,345 /afk', 'Prochain ticket 10s'].map(l => readSidebar([l]).tickets), [14400, 5763, 12345, null])
  const k = (t, v) => ({ t, s: 'a', k: 'tickets', v })
  const list = [k(1, 90), k(5, 100), k(6, 130), k(7, 30), k(8, 45)]
  assert.deepStrictEqual(summarize(list, 'a', 3, 9).tickets, { won: 55, spent: 100, balance: 45 })
  assert.deepStrictEqual(summarize(list, 'a', 0, 9).tickets, { won: 55, spent: 100, balance: 45 })
  assert.strictEqual(summarize(list, 'a', 9, 10).tickets, null)
}
console.log('journal : OK')

// Vue 3D : dans une pièce fermée, seules les faces intérieures partent, et rien de l'extérieur
const { scan, entities, RADIUS, below } = require('./scene')
{
  const registry = require('prismarine-registry')('1.21.4'), id = n => registry.blocksByName[n].defaultState
  const stone = id('stone'), air = id('air')
  const room = (x, y, z) => Math.abs(x) <= 2 && Math.abs(z) <= 2 && y >= 0 && y <= 2 ? air : stone
  const s = scan(registry, room, { x: 0, y: 0, z: 0 })
  const DOWN = below(RADIUS)
  assert.strictEqual(s.blocks.length / 6, 25 * 2 + 4 * 5 * 3)
  assert.strictEqual(s.roof, DOWN + 3)
  for (let i = 0; i < s.blocks.length; i += 6) if (s.blocks[i + 1] === DOWN - 1) assert.strictEqual(s.blocks[i + 3], 1) // sol : face du haut
  assert.deepStrictEqual(s.palette, [{ name: 'stone', props: {}, wall: true }])
  assert.strictEqual(s.origin[0], -RADIUS)
  // au plus loin, les coordonnées et les faces tiennent encore sur un octet
  const far = scan(registry, (x, y) => y < 0 ? stone : air, { x: 0, y: 0, z: 0 }, 96)
  assert.strictEqual(far.blocks.length / 6, 193 * 193)
  assert.deepStrictEqual([...far.blocks.slice(-6)], [192, below(96) - 1, 192, 1, 0, 0])
}
// Le bot est toujours dans la liste, même dans une foule de zone AFK ou retiré des entités par le serveur
const spot = { x: 0, y: 64, z: 0 }, crowd = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, type: 'player', username: `J${i}`, position: spot }))
const self = { id: 99, type: 'player', username: 'Moi', position: spot }
for (const known of [[...crowd, self], crowd]) {
  const seen = entities({ entity: self, entities: Object.fromEntries(known.map(e => [e.id, e])) }, {}, 20)
  assert.deepEqual(seen.filter(e => e.me).map(e => e.player), ['Moi'])
  assert.equal(seen.length, 41)
}
console.log('vue 3D : OK')

// Mobs des spawners : apparitions et morts, sans les mobs naturels, déjà là, revenus ou simplement disparus
const { countMobs, spawnerType } = require('./mobs')
{
  mock.timers.enable({ apis: ['Date'], now: 1e12 })
  const { Vec3 } = require('vec3')
  const farm = new Vec3(5, 0, 0), far = new Vec3(50, 0, 0), wild = new Vec3(0, 0, 9)
  const bot = Object.assign(new EventEmitter(), { _client: new EventEmitter(), entities: {}, entity: { position: new Vec3(0, 0, 0) } })
  let game = true
  const counter = countMobs(bot, { active: () => game, near: (_, p) => p === farm || p === far })
  const spawn = (id, name, position, type = 'hostile') => bot.emit('entitySpawn', bot.entities[id] = { id, uuid: 'u' + id, name, type, position })
  const smoke = id => bot._client.emit('entity_status', { entityId: id, entityStatus: 20 })
  const die = id => bot.emit('entityDead', bot.entities[id])
  const hit = (id, sourceTypeId, cause = 0) => bot._client.emit('damage_event', { entityId: id, sourceTypeId, sourceCauseId: cause, sourceDirectId: cause })
  const drop = (id, name, count, position) => {
    const e = bot.entities[id] = { id, name: 'item', type: 'other', position, getDroppedItem: () => ({ name, count }) }
    bot.emit('entitySpawn', e); bot.emit('itemDrop', e); bot.emit('itemDrop', e) // un tas qui grossit renvoie son contenu
  }
  bot._client.emit('registry_data', { id: 'minecraft:damage_type', entries: ['fall', 'wither', 'mob_attack'].map(k => ({ key: 'minecraft:' + k })) })
  bot._client.emit('registry_data', { id: 'minecraft:chat_type', entries: [] })
  bot.emit('login')
  spawn(1, 'zombie', farm); die(1) // déjà là à l'arrivée
  mock.timers.tick(11000)
  assert.strictEqual(counter.take(), null)
  spawn(2, 'zombie', farm); smoke(2) // les deux indices : compté une fois
  bot.emit('entityGone', bot.entities[2]); spawn(2, 'zombie', farm) // sorti de portée puis revenu
  hit(2, 0); hit(2, 1); drop(100, 'rotten_flesh', 2, farm); die(2); die(2) // tombé, puis achevé par l'effet Wither
  spawn(3, 'blaze', wild); smoke(3); bot.emit('entityGone', bot.entities[3]) // spawner caché ; disparu sans mourir
  spawn(4, 'creeper', wild); drop(101, 'gunpowder', 1, wild); die(4) // naturel : ni lui ni son loot
  spawn(5, 'zombie', farm); hit(5, 1); hit(5, 0); die(5); drop(102, 'rotten_flesh', 1, farm) // ordre inversé
  spawn(7, 'skeleton', far); spawn(8, 'wither', wild, 'boss'); hit(7, 2, 9); die(7) // boss, trop loin pour voir le loot
  mock.timers.tick(1000)
  drop(103, 'dirt', 64, farm) // jeté par un joueur
  game = false; spawn(6, 'zombie', farm); smoke(6) // lobby
  mock.timers.tick(1000)
  assert.deepStrictEqual(counter.take(), {
    zombie: { spawned: 2, dead: 2, by: { wither: { dead: 1, near: 1, loot: { rotten_flesh: 2 } }, other: { dead: 1, near: 1, loot: { rotten_flesh: 1 } } } },
    blaze: { spawned: 1, dead: 0, by: {} },
    skeleton: { spawned: 1, dead: 1, by: { wither: { dead: 1, near: 0, loot: {} } } }
  })
  assert.strictEqual(counter.take(), null)
  mock.timers.reset()
  assert.strictEqual(spawnerType({ SpawnData: { entity: { id: 'minecraft:zombie' } } }), 'zombie')
  assert.strictEqual(spawnerType(undefined), null)
  const e = (t, v, s = 'a') => ({ t, s, k: 'mobs', v })
  const kill = (dead, bone) => ({ wither: { dead, near: dead, loot: { bone } } })
  const list = [e(1, { zombie: { spawned: 9, dead: 9 } }), e(5, { zombie: { spawned: 2, dead: 1 } }), e(6, { zombie: { spawned: 1, dead: 2, by: kill(2, 3) }, blaze: { spawned: 4, dead: 0, by: {} } }), e(7, { zombie: { spawned: 0, dead: 1, by: kill(1, 1) } }), e(6, { pig: { spawned: 1, dead: 0 } }, 'b')]
  assert.deepStrictEqual(summarize(list, 'a', 2, 10).mobs, [{ name: 'blaze', spawned: 4, dead: 0, by: {} }, { name: 'zombie', spawned: 3, dead: 4, by: kill(3, 4) }])
  { // rythme : 20 min de farm, une heure d'arrêt, 2 min de farm ; un loot lointain est estimé (2 morts, 1 vue)
    const min = 60e3, jeu = [...Array(46).keys()].map(i => ({ t: i * 2 * min, s: 'a', k: 'state', v: 'jeu' }))
    const one = (dead, near, bone) => ({ skeleton: { spawned: dead, dead, by: { other: { dead, near, loot: { bone } } } } })
    const r = summarize([...jeu, ...[2, 8, 14, 20].map(t => e(t * min, one(1, 1, 1))), e(82 * min, one(4, 0, 0))].sort((a, b) => a.t - b.t), 'a', 0, 90 * min)
    assert.strictEqual(r.farm, 22 * min)
    assert.deepStrictEqual(r.drops, [{ t: 0, dead: 3, loot: { bone: 6 } }, { t: 15 * min, dead: 1, loot: { bone: 2 } }, { t: 75 * min, dead: 4, loot: { bone: 0 } }])
  }
  const m = 60e3, st = (t, v) => ({ t: t * m, s: 'a', k: 'state', v })
  assert.deepStrictEqual(lastSession([st(0, 'coupe'), st(1, 'lobby'), st(2, 'jeu')], 'a', 3 * m), { from: m, to: null })
  assert.deepStrictEqual(lastSession([st(1, 'jeu'), st(2, 'arret'), st(4, 'arret')], 'a', 5 * m), { from: m, to: 2 * m })
  assert.deepStrictEqual(lastSession([st(1, 'jeu'), st(20, 'jeu')], 'a', 21 * m), { from: 20 * m, to: null }) // site éteint entre-temps
  assert.strictEqual(lastSession([], 'a', 0), null)
}
console.log('mobs des spawners : OK')

// Accès : cette machine et le réseau local seulement
{
  const { isLocal } = require('./lan')
  for (const ip of ['127.0.0.1', '::1', '192.168.1.20', '10.0.0.4', '172.16.0.1', '172.31.255.254', '::ffff:192.168.1.20', 'fe80::1', 'fd12::1']) assert(isLocal(ip), ip)
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '::ffff:8.8.8.8', '2a02:a03f::1', '', undefined]) assert(!isLocal(ip), String(ip))
  console.log('accès local : OK')
}

// Historique du chat : relu après un redémarrage, repris des logs la première fois, et de taille bornée
const { openChat, fromLogs } = require('./chatlog')
{
  const fs = require('fs'), path = require('path')
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'chat-')), file = path.join(dir, 'chat.jsonl')
  fs.writeFileSync(path.join(dir, '2026-12-23.log'), '[23:59:58] {Viking} <Bob> a\n[23:59:59] {Viking} [envoyé] /spawn\n')
  fs.writeFileSync(path.join(dir, '2026-12-24.log'), '[00:00:01] {Viking} [!] <Bob> b\n[00:00:02] » c\n')
  const seed = fromLogs(dir, t => t.toUpperCase())
  const chat = openChat(file, { keep: 4, seed })
  assert.deepStrictEqual(chat.last(9).map(l => [l.n, l.html, l.alert]), [[0, '<BOB> A', false], [1, '<BOB> B', true], [2, '» C', false]])
  for (let i = 0; i < 20; i++) chat.add({ html: 'm' + i, alert: false, head: null, time: i })
  assert(fs.readFileSync(file, 'utf8').split('\n').length <= 9)
  fs.appendFileSync(file, '{"coup')
  const again = openChat(file, { keep: 4, seed })
  assert.deepStrictEqual(again.last(9).map(l => l.html), ['m16', 'm17', 'm18', 'm19'])
  assert.deepStrictEqual(again.before(2, 1).map(l => l.html), ['m17'])
  assert.strictEqual(again.add({ html: 'x' }).n, 4)
  fs.rmSync(dir, { recursive: true })
}
console.log('historique du chat : OK')
