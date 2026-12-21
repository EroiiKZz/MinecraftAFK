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
