// Pack de ressources envoyé par le serveur : on n'en garde que les icônes du texte (polices bitmap : grades, emojis…)
// et les icônes plates des items custom, dans cache/packs/<clé>/. Le pack lui-même n'est pas conservé.
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')
const crypto = require('crypto')

const CACHE = path.join(__dirname, 'cache', 'packs')
const MAX_PACK = 250 * 1024 * 1024 // limite du jeu
const MAX_ENTRY = 16 * 1024 * 1024 // un fichier décompressé : protège d'une « bombe zip »

// Lecture d'un zip par son répertoire central (comme le jeu)
function readZip (buf) {
  let e = buf.length - 22
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--
  if (e < 0) throw new Error('pack illisible (pas un zip)')
  const files = new Map()
  let p = buf.readUInt32LE(e + 16)
  for (let i = buf.readUInt16LE(e + 10); i > 0 && buf.readUInt32LE(p) === 0x02014b50; i--) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), off = buf.readUInt32LE(p + 42)
    const nl = buf.readUInt16LE(p + 28)
    const name = buf.toString('utf8', p + 46, p + 46 + nl).replace(/\\/g, '/').replace(/^\/+/, '')
    files.set(name, () => {
      const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28)
      const raw = buf.subarray(start, start + size)
      return method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY }) : raw
    })
    p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
  }
  return files
}

const split = id => id.includes(':') ? id.split(':', 2) : ['minecraft', id]

// Ne garde que les icônes : index.json + images numérotées 0.png, 1.png…
function extract (buf, dir) {
  const zip = readZip(buf)
  const read = name => { try { return zip.get(name)?.() ?? null } catch { return null } }
  const json = name => { try { return JSON.parse(read(name).toString('utf8').replace(/^\uFEFF/, '')) } catch { return null } }
  const images = [] // chemins dans le pack, index = nom du fichier extrait
  const imageIndex = file => {
    let i = images.indexOf(file)
    if (i < 0) {
      const png = read(file)
      if (!png || png.readUInt32BE(12) !== 0x49484452) return null // pas un PNG
      fs.writeFileSync(path.join(dir, `${images.length}.png`), png)
      i = images.push(file) - 1
      sizes[i] = [png.readUInt32BE(16), png.readUInt32BE(20)]
    }
    return i
  }
  const sizes = []
  fs.mkdirSync(dir, { recursive: true })

  // Polices : caractère -> case d'une image (bitmap) ou décalage (space)
  const fonts = {}
  const providers = (id, depth = 0) => {
    const [ns, p] = split(id)
    const list = json(`assets/${ns}/font/${p}.json`)?.providers
    if (!Array.isArray(list) || depth > 5) return []
    return list.flatMap(pr => pr?.type === 'reference' && typeof pr.id === 'string' ? providers(pr.id, depth + 1) : [pr])
  }
  for (const name of zip.keys()) {
    const m = name.match(/^assets\/([^/]+)\/font\/(.+)\.json$/)
    if (!m) continue
    const glyphs = {}
    for (const pr of providers(`${m[1]}:${m[2]}`).reverse()) { // le premier fournisseur gagne : on l'écrit en dernier
      if (pr?.type === 'space' && pr.advances) for (const [ch, adv] of Object.entries(pr.advances)) glyphs[ch] = { advance: Number(adv) || 0 }
      if (pr?.type !== 'bitmap' || typeof pr.file !== 'string' || !Array.isArray(pr.chars)) continue
      const [ns, p] = split(pr.file)
      const img = imageIndex(`assets/${ns}/textures/${p}`)
      if (img == null) continue
      const rows = pr.chars.map(r => Array.from(String(r)))
      const cols = Math.max(...rows.map(r => r.length))
      const [w, h] = sizes[img]
      rows.forEach((row, r) => row.forEach((ch, c) => {
        if (ch !== '\u0000' && ch !== ' ') glyphs[ch] = { img, c, r, cols, rows: rows.length, height: Number(pr.height ?? 8), ascent: Number(pr.ascent ?? 7), aspect: (w / cols) / (h / rows.length) }
      }))
    }
    if (Object.keys(glyphs).length) fonts[`${m[1]}:${m[2]}`] = glyphs
  }

  // Items custom (1.21.4+) : assets/<ns>/items/<id>.json -> modèle -> texture layer0 (les modèles 3D n'ont pas d'icône plate)
  const items = {}
  const pickModel = (m, depth = 0) => {
    if (!m || typeof m !== 'object' || depth > 10) return null
    if (/^(minecraft:)?model$/.test(m.type) && typeof m.model === 'string') return m.model
    for (const next of [m.fallback, m.on_false, m.on_true, m.cases?.[0]?.model, m.entries?.[0]?.model, m.models?.[0]]) {
      const found = pickModel(next, depth + 1)
      if (found) return found
    }
    return null
  }
  // Icône d'un modèle : sa texture layer0 (item plat), sinon une face qui affiche une texture entière (carte, panneau…)
  const iconOf = model => {
    const textures = {}
    let elements = null
    for (let id = model, depth = 0; typeof id === 'string' && depth < 10; depth++) {
      const [ns, p] = split(id)
      const j = json(`assets/${ns}/models/${p}.json`)
      if (!j) break
      for (const [k, v] of Object.entries(j.textures ?? {})) textures[k] ??= v // l'enfant l'emporte sur le parent
      elements ??= Array.isArray(j.elements) ? j.elements : null
      id = j.parent
    }
    const resolve = (t, n = 0) => typeof t === 'string' && t.startsWith('#') && n < 10 ? resolve(textures[t.slice(1)], n + 1) : t
    if (typeof textures.layer0 === 'string') return resolve(textures.layer0)
    for (const el of elements ?? []) {
      for (const dir of ['north', 'south', 'up', 'east', 'west', 'down']) {
        const uv = el?.faces?.[dir]?.uv
        if (Array.isArray(uv) && Math.abs(uv[2] - uv[0]) === 16 && Math.abs(uv[3] - uv[1]) === 16) {
          const t = resolve(el.faces[dir].texture)
          if (typeof t === 'string' && !t.startsWith('#')) return t
        }
      }
    }
    return null
  }
  for (const name of zip.keys()) {
    const m = name.match(/^assets\/([^/]+)\/items\/(.+)\.json$/)
    if (!m) continue
    const tex = iconOf(pickModel(json(name)?.model) ?? '')
    if (!tex || tex.startsWith('#')) continue
    const [ns, p] = split(tex)
    const img = imageIndex(`assets/${ns}/textures/${p}.png`)
    if (img != null) items[`${m[1]}:${m[2]}`] = img
  }
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ fonts, items, images: images.length }))
}

// Glyphe en HTML : 1 pixel du jeu = 1/9 em (une ligne de texte fait 9 pixels en jeu)
const u = n => +(n / 9).toFixed(4) + 'em'
function glyphHTML (key, g) {
  if (g.advance != null) return `<i class="sp" style="margin-right:${u(g.advance)}"></i>`
  const pos = (i, n) => n > 1 ? +(i / (n - 1) * 100).toFixed(4) : 0
  return `<i class="g" style="width:${u(g.height * g.aspect)};height:${u(g.height)};margin-right:${u(1)};vertical-align:${u(g.ascent - g.height)};` +
    `background-image:url(/pack/${key}/${g.img}.png);background-size:${g.cols * 100}% ${g.rows * 100}%;background-position:${pos(g.c, g.cols)}% ${pos(g.r, g.rows)}%"></i>`
}

const loaded = new Map()
function load (key) {
  if (!/^[0-9a-f]{40}$/.test(key)) return null
  if (loaded.has(key)) return loaded.get(key)
  let index
  try { index = JSON.parse(fs.readFileSync(path.join(CACHE, key, 'index.json'), 'utf8')) } catch { return null }
  const fonts = {}
  for (const [font, glyphs] of Object.entries(index.fonts)) {
    fonts[font] = {}
    for (const [ch, g] of Object.entries(glyphs)) fonts[font][ch] = glyphHTML(key, g)
  }
  const items = Object.fromEntries(Object.entries(index.items).map(([id, img]) => [id, `/pack/${key}/${img}.png`]))
  const pack = { key, fonts, items }
  loaded.set(key, pack)
  return pack
}

// Télécharge le pack (une seule fois par version : la clé est son SHA-1) et renvoie ses icônes
async function fromUrl (url, hash) {
  const key = /^[0-9a-f]{40}$/i.test(hash ?? '') ? hash.toLowerCase() : crypto.createHash('sha1').update(url).digest('hex')
  if (load(key)) return load(key)
  if (!/^https?:\/\//i.test(url)) throw new Error('adresse du pack invalide')
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) })
  if (!res.ok) throw new Error(`téléchargement refusé (${res.status})`)
  if (Number(res.headers.get('content-length')) > MAX_PACK) throw new Error('pack trop gros')
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > MAX_PACK) throw new Error('pack trop gros')
  const dir = path.join(CACHE, key)
  fs.rmSync(dir, { recursive: true, force: true })
  try { extract(buf, dir) } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e }
  return load(key)
}

// Fichier servi à la page : seulement les images extraites
function file (key, name) {
  if (!/^[0-9a-f]{40}$/.test(key) || !/^\d+\.png$/.test(name)) return null
  const f = path.join(CACHE, key, name)
  return fs.existsSync(f) ? f : null
}

// Dernier pack vu pour chaque serveur : les icônes s'affichent dès la connexion suivante et dans la recherche
const LINKS = path.join(CACHE, 'servers.json')
let links = {}
try { links = JSON.parse(fs.readFileSync(LINKS, 'utf8')) } catch {}
const forServer = id => links[id] ? load(links[id]) : null
function link (id, key) {
  if (links[id] === key) return
  links[id] = key
  fs.mkdirSync(CACHE, { recursive: true })
  fs.writeFileSync(LINKS, JSON.stringify(links))
}

module.exports = { fromUrl, file, forServer, link, extract, load, CACHE }
