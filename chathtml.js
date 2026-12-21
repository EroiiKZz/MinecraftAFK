// Composant de texte Minecraft (JSON) -> HTML coloré.
// Les icônes du pack de ressources (grades, emojis…) remplacent leurs caractères,
// et un hover_event devient une bulle (data-tip) que la page affiche au survol : texte, item ou entité.
const mcData = require('minecraft-data')(require('mineflayer').testedVersions.at(-1))
const lang = mcData.language

const COLORS = {
  black: '#000000', dark_blue: '#0000AA', dark_green: '#00AA00', dark_aqua: '#00AAAA', dark_red: '#AA0000', dark_purple: '#AA00AA',
  gold: '#FFAA00', gray: '#AAAAAA', dark_gray: '#555555', blue: '#5555FF', green: '#55FF55', aqua: '#55FFFF', red: '#FF5555',
  light_purple: '#FF55FF', yellow: '#FFFF55', white: '#FFFFFF'
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const span = (style, html) => `<span style="${style}">${html}</span>`
const fontId = f => f.includes(':') ? f : 'minecraft:' + f

function style (c) {
  const s = []
  const color = COLORS[c.color] ?? (/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : null)
  if (color) s.push('color:' + color)
  if (c.bold != null) s.push('font-weight:' + (c.bold ? 'bold' : 'normal'))
  if (c.italic != null) s.push('font-style:' + (c.italic ? 'italic' : 'normal'))
  const deco = [c.underlined && 'underline', c.strikethrough && 'line-through'].filter(Boolean)
  if (deco.length) s.push('text-decoration:' + deco.join(' '))
  return s.join(';')
}

// Codes « § » hérités, encore lus par le jeu dans le texte : §a couleur, §l gras, §r remise à zéro, §x§r§r§g§g§b§b hexa
const LEGACY = '0123456789abcdef'.split('').reduce((m, c, i) => ({ ...m, [c]: Object.keys(COLORS)[i] }), {})
function legacy (s, pack, font) {
  let st = {}
  let out = ''
  for (const part of s.split(/(§x(?:§[0-9a-f]){6}|§[^])/i)) { // comme le jeu, un code inconnu (§i…) disparaît aussi
    const code = part.length > 1 && part[0] === '§' ? part.slice(1).toLowerCase() : null
    if (code == null) { if (part) out += (style(st) ? `<span style="${style(st)}">${text(part, pack, font, false)}</span>` : text(part, pack, font, false)); continue }
    if (code.length > 1) st = { color: '#' + code.replace(/[x§]/g, '') }
    else if (LEGACY[code]) st = { color: LEGACY[code] } // une couleur efface aussi gras, italique…
    else if (code === 'r') st = {}
    else if (!'klmno'.includes(code)) continue
    else st = { ...st, ...{ l: { bold: true }, o: { italic: true }, n: { underlined: true }, m: { strikethrough: true } }[code] }
  }
  return out
}

// pack : icônes du serveur ({ fonts: { 'minecraft:default': { caractère: html } } }), ou null
function text (s, pack, font, codes = true) {
  if (codes && s.includes('§')) return legacy(s, pack, font)
  const glyphs = pack?.fonts[font]
  if (!glyphs) return esc(s)
  let out = ''
  for (const ch of s) out += glyphs[ch] ?? esc(ch)
  return out
}

function render (c, pack = null, font = 'minecraft:default', depth = 0) {
  if (c == null || depth > 60) return ''
  if (typeof c !== 'object') return text(String(c), pack, font)
  if (Array.isArray(c)) return c.map(x => render(x, pack, font, depth + 1)).join('')
  if (typeof c.font === 'string') font = fontId(c.font)
  const sub = x => render(x, pack, font, depth + 1)
  let body = ''
  if (c.text != null) body = text(String(c.text), pack, font)
  else if (c[''] != null) body = text(String(c['']), pack, font) // NBT : texte seul sous la clé vide
  else if (c.translate) {
    const args = (c.with ?? c.args ?? []).map(sub)
    let i = 0
    body = esc(lang[c.translate] ?? c.fallback ?? c.translate)
      .replace(/%(?:(\d+)\$)?([sd%])/g, (m, n, t) => t === '%' ? '%' : args[n ? n - 1 : i++] ?? '')
  } else if (c.keybind) body = esc(c.keybind)
  else if (c.selector) body = esc(c.selector)
  else if (c.score) body = esc(c.score.value ?? '')
  if (Array.isArray(c.extra)) body += c.extra.map(sub).join('')
  const tip = hoverTip(c.hover_event ?? c.hoverEvent, pack)
  const click = clickAttrs(c.click_event ?? c.clickEvent)
  const st = style(c)
  if (!st && !tip && !click) return body
  const cls = [tip && 'hov', click && 'clk'].filter(Boolean).join(' ')
  return `<span${st ? ` style="${st}"` : ''}${cls ? ` class="${cls}"` : ''}${tip ? ` data-tip="${esc(tip)}"` : ''}${click}>${body}</span>`
}

// Clic comme en jeu : la page lance la commande, la met dans la saisie, ouvre le lien ou copie le texte
const CLICKS = { run_command: 'run', suggest_command: 'suggest', open_url: 'url', copy_to_clipboard: 'copy' }
function clickAttrs (ce) {
  const act = CLICKS[ce?.action]
  const value = ce?.command ?? ce?.url ?? ce?.value // 1.21.5+ : command / url ; avant : value
  if (!act || value == null) return ''
  if (act === 'url' && !/^https?:\/\//i.test(value)) return ''
  return ` data-act="${act}" data-val="${esc(value)}"`
}

function hoverTip (h, pack) {
  if (!h || typeof h !== 'object') return ''
  if (h.action === 'show_text') return render(h.value ?? h.contents, pack)
  if (h.action === 'show_item') return itemTip(h.contents && typeof h.contents === 'object' ? h.contents : h, pack)
  if (h.action === 'show_entity') {
    const e = h.contents && typeof h.contents === 'object' ? h.contents : h
    const type = String(e.type ?? e.id ?? '') // 1.21.5+ : id = type ; avant : type = type, id = uuid
    return [e.name != null && render(e.name, pack), span('color:#555555', esc(type))].filter(Boolean).map(l => `<div>${l}</div>`).join('')
  }
  return ''
}

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']
const short = id => String(id).replace(/^minecraft:/, '')

// Item d'une bulle show_item : { id, count, components } (1.20.5+). Les anciens formats (tag SNBT) n'affichent que le nom.
function itemTip (it, pack) {
  const id = short(it.id ?? '')
  const comp = it.components && typeof it.components === 'object' ? it.components : {}
  const get = k => comp['minecraft:' + k] ?? comp[k]
  const name = get('custom_name') ?? get('item_name')
  const count = Number(it.count ?? 1)
  const lines = [(name != null ? render(name, pack) : esc(lang[`item.minecraft.${id}`] ?? lang[`block.minecraft.${id}`] ?? id)) +
    (count > 1 ? ` ${span('color:#AAAAAA', 'x' + count)}` : '')]
  for (const key of ['enchantments', 'stored_enchantments']) {
    const e = get(key)
    const levels = e?.levels ?? e
    if (!levels || typeof levels !== 'object' || Array.isArray(levels)) continue
    for (const [ench, lvl] of Object.entries(levels)) {
      const n = short(ench)
      const max = mcData.enchantmentsByName?.[n]?.maxLevel
      lines.push(span('color:#AAAAAA', esc(lang[`enchantment.${ench.includes(':') ? ench.replace(':', '.') : 'minecraft.' + ench}`] ?? n) +
        (max === 1 && lvl === 1 ? '' : ' ' + (ROMAN[lvl] ?? lvl))))
    }
  }
  const lore = get('lore')
  // lore vanilla : violet italique, sauf si la ligne précise son style
  if (Array.isArray(lore)) for (const l of lore) lines.push(span('color:#AA00AA;font-style:italic', render(l, pack)))
  const attrs = get('attribute_modifiers')
  for (const m of Array.isArray(attrs) ? attrs : attrs?.modifiers ?? []) {
    const type = short(m.type ?? m.attribute_name ?? '')
    const amount = Number(m.amount ?? 0)
    const op = m.operation ?? 'add_value'
    const value = op === 'add_value' || op === 0 ? +amount.toFixed(2) : +(amount * 100).toFixed(1) + '%'
    lines.push(span(`color:${amount < 0 ? '#FF5555' : '#5555FF'}`, `${amount < 0 ? '' : '+'}${value} ${esc(lang[`attribute.name.${type}`] ?? type)}`))
  }
  if (get('unbreakable') != null) lines.push(span('color:#5555FF', esc(lang['item.unbreakable'] ?? 'Unbreakable')))
  const max = Number(get('max_damage') ?? mcData.itemsByName[id]?.maxDurability ?? 0)
  const damage = Number(get('damage') ?? 0)
  if (max && damage) lines.push(esc((lang['item.durability'] ?? 'Durability: %s / %s').replace('%s', max - damage).replace('%s', max)))
  lines.push(span('color:#555555', esc(it.id ?? '')))
  return lines.map(l => `<div>${l}</div>`).join('')
}

// Auteur d'un message : le dernier pseudo en ligne avant le séparateur (« [126] ManChild  Bob⭐ ➤ salut », « <Bob> salut », « Bob: salut »)
// heads : objet dont les clés sont les pseudos en ligne. Un message du serveur (« » Téléportation… ») n'a pas d'auteur.
function senderName (text, heads) {
  const before = String(text).match(/^([^\n]{1,80}?)[➤»›→:>]/)?.[1]
  return before?.match(/[A-Za-z0-9_]+/g)?.findLast(w => Object.hasOwn(heads, w)) ?? null
}

module.exports = { render, esc, itemTip, senderName }
