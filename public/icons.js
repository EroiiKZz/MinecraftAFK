// Icônes d'items comme en jeu : on lit la définition et le modèle vanilla de l'item, puis on le dessine en 64x64.
// Item plat (épée, vitre…) : ses calques. Bloc : son modèle 3D, vu avec l'angle de l'inventaire.
// Coffres, têtes, bannières… : leur forme est dans le code du jeu, pas dans un modèle ; elle est décrite dans SPECIAL.
const ASSETS = 'https://assets.mcasset.cloud/26.4/assets/minecraft/'
const SIZE = 64
const short = id => String(id).replace(/^minecraft:/, '')

// Un fichier absent (404) le reste ; une panne de réseau n'est pas retenue, le prochain appel réessaie
const memo = (fn, cache = {}) => key => (cache[key] ??= fn(key).catch(e => { if (e.network) delete cache[key]; throw e }))
// Trois essais de 10 s au plus : une requête perdue ne bloque rien
async function download (url) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) })
      if (r.status === 404) throw Object.assign(new Error(`${url} : ${r.status}`), { missing: true })
      if (!r.ok) throw new Error(`${url} : ${r.status}`)
      return await r.blob()
    } catch (e) {
      if (e.missing) throw e
      if (i === 2) throw Object.assign(new Error(`${url} : ${e.message}`), { network: true })
      await new Promise(resolve => setTimeout(resolve, 1000 * (i + 1)))
    }
  }
}
const getJSON = memo(async path => JSON.parse(await (await download(`${ASSETS}${path}.json`)).text()))
// Texture -> pixels ; une texture animée est une colonne d'images, on garde la première
const getTexture = memo(async src => {
  const img = await createImageBitmap(await download(/^https?:/.test(src) ? src : `${ASSETS}textures/${short(src)}.png`))
  const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height })
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(img, 0, 0)
  const animated = !src.startsWith('entity/') && !/^https?:/.test(src) && img.height > img.width
  return { w: img.width, h: animated ? img.width : img.height, stride: img.width, data: g.getImageData(0, 0, img.width, img.height).data }
})

async function getModel (id) {
  const m = { textures: {} }
  while (id) {
    const j = await getJSON('models/' + short(id))
    m.textures = { ...j.textures, ...m.textures }
    m.elements ??= j.elements
    m.gui ??= j.display?.gui
    id = j.parent && !j.parent.includes('builtin/') ? j.parent : null
  }
  return m
}
function textureOf (m, ref) {
  for (let i = 0; i < 10 && ref != null; i++) {
    if (typeof ref === 'object') ref = ref.sprite // 26.1+ : { sprite, force_translucent }
    const key = ref.replace(/^#/, '') // le « # » manque dans quelques modèles vanilla (heavy_core)
    if (!(key in m.textures)) return ref === key ? ref : null
    ref = m.textures[key]
  }
  return null
}

// Définition d'item -> modèles à dessiner, dans l'état « posé dans l'inventaire »
function parts (d) {
  switch (short(d?.type)) {
    case 'model': return [d]
    case 'special': return [d]
    case 'composite': return d.models.flatMap(parts)
    case 'condition': return parts(d.on_false)
    case 'select': return parts((d.cases.find(c => [c.when].flat().includes('gui')) ?? {}).model ?? d.fallback ?? d.cases[0].model)
    case 'range_dispatch': return parts(d.entries[0]?.model ?? d.fallback)
    default: return []
  }
}

const DYES = { white: 0xF9FFFE, orange: 0xF9801D, magenta: 0xC74EBD, light_blue: 0x3AB3DA, yellow: 0xFED83D, lime: 0x80C71F, pink: 0xF38BAA, gray: 0x474F52, light_gray: 0x9D9D97, cyan: 0x169C9C, purple: 0x8932B8, blue: 0x3C44AA, brown: 0x835432, green: 0x5E7C16, red: 0xB02E26, black: 0x1D1D21 }
function tintColor (t, item) {
  if (!t) return 0xFFFFFF
  const type = short(t.type)
  if (type === 'grass') return 0x7CBD6B
  if ((type === 'dye' || type === 'potion') && item.color != null) return item.color
  const v = t.value ?? t.default ?? 0xFFFFFF
  return Array.isArray(v) ? v.reduce((n, x) => n * 256 + Math.round(x * 255), 0) : v
}

/* ---------- Formes 3D ---------- */
// Coins de chaque face dans l'ordre haut-gauche, haut-droite, bas-droite, bas-gauche vus de l'extérieur, et ombrage du jeu
const FACES = {
  up: [([x, y, z], [X, Y, Z]) => [[x, Y, z], [X, Y, z], [X, Y, Z], [x, Y, Z]], 1],
  down: [([x, y, z], [X, Y, Z]) => [[x, y, Z], [X, y, Z], [X, y, z], [x, y, z]], 0.5],
  north: [([x, y, z], [X, Y, Z]) => [[X, Y, z], [x, Y, z], [x, y, z], [X, y, z]], 0.8],
  south: [([x, y, z], [X, Y, Z]) => [[x, Y, Z], [X, Y, Z], [X, y, Z], [x, y, Z]], 0.8],
  west: [([x, y, z], [X, Y, Z]) => [[x, Y, z], [x, Y, Z], [x, y, Z], [x, y, z]], 0.6],
  east: [([x, y, z], [X, Y, Z]) => [[X, Y, Z], [X, Y, z], [X, y, z], [X, y, Z]], 0.6]
}
const defaultUV = ([x, y, z], [X, Y, Z]) => ({
  up: [x, z, X, Z], down: [x, 16 - Z, X, 16 - z], north: [16 - X, 16 - Y, 16 - x, 16 - y], south: [x, 16 - Y, X, 16 - y], west: [z, 16 - Y, Z, 16 - y], east: [16 - Z, 16 - Y, 16 - z, 16 - y]
})
const rad = d => d * Math.PI / 180
function rotate (p, axis, deg) {
  const a = 'xyz'.indexOf(axis), i = (a + 1) % 3, j = (a + 2) % 3, c = Math.cos(rad(deg)), s = Math.sin(rad(deg)), q = [...p]
  q[i] = p[i] * c - p[j] * s
  q[j] = p[i] * s + p[j] * c
  return q
}

// transformation : décalage en blocs, plus un demi-tour autour de Y pour quelques modèles (lit de paille)
function elementQuads (m, tints, item, { translation = [0, 0, 0], left_rotation: turn } = {}) {
  const quads = [], sign = turn?.[1] === 1 ? [-1, 1, -1] : [1, 1, 1]
  for (const e of m.elements) {
    const auto = defaultUV(e.from, e.to)
    for (const [dir, f] of Object.entries(e.faces ?? {})) {
      const tex = textureOf(m, f.texture)
      if (!tex) continue
      const [u, v, U, V] = f.uv ?? auto[dir]
      const uv = [[u, v], [U, v], [U, V], [u, V]]
      const pts = FACES[dir][0](e.from, e.to).map(p => {
        const r = e.rotation
        if (r) {
          let q = p.map((x, i) => x - r.origin[i])
          if (r.axis) {
            q = rotate(q, r.axis, r.angle)
            if (r.rescale) q = q.map((x, i) => 'xyz'[i] === r.axis ? x : x / Math.cos(rad(r.angle)))
          } else for (const a of 'xyz') q = rotate(q, a, r[a] ?? 0)
          p = q.map((x, i) => x + r.origin[i])
        }
        return p.map((x, i) => x * sign[i] + translation[i] * 16)
      })
      quads.push({ pts, uv: uv.map((_, i) => uv[(i + 4 - (f.rotation ?? 0) / 90) % 4]), size: [16, 16], tex, shade: e.shade === false ? 1 : FACES[dir][1], tint: f.tintindex != null ? tintColor(tints?.[f.tintindex], item) : 0xFFFFFF })
    }
  }
  return quads
}

// Boîte d'une entité : dépliage standard de sa texture à partir de (u, v)
function box (tex, size, from, dim, [u, v], { upsideDown = false, tint = 0xFFFFFF, grow = 0 } = {}) {
  const [w, h, d] = dim
  const uv = { up: [u + d, v, w, d], down: [u + d + w, v, w, d], west: [u, v + d, d, h], south: [u + d, v + d, w, h], east: [u + d + w, v + d, d, h], north: [u + 2 * d + w, v + d, w, h] }
  const a = from.map(x => x - grow), b = from.map((x, i) => x + dim[i] + grow)
  const flipped = { up: 'down', down: 'up', north: 'south', south: 'north', west: 'west', east: 'east' }
  return Object.entries(uv).map(([dir, [x, y, W, H]]) => ({
    // coffre : texture rangée tête en bas, la boîte est retournée autour de X
    pts: upsideDown
      ? FACES[dir][0]([a[0], 16 - b[1], 16 - b[2]], [b[0], 16 - a[1], 16 - a[2]]).map(([X, Y, Z]) => [X, 16 - Y, 16 - Z])
      : FACES[dir][0](a, b),
    uv: [[x, y], [x + W, y], [x + W, y + H], [x, y + H]], size, tex, tint, shade: FACES[upsideDown ? flipped[dir] : dir][1]
  }))
}

const HEADS = { skeleton: ['entity/skeleton/skeleton', 32], wither_skeleton: ['entity/skeleton/wither_skeleton', 32], creeper: ['entity/creeper/creeper', 32], zombie: ['entity/zombie/zombie', 64], piglin: ['entity/piglin/piglin', 64] }
const head = (tex, h, w = 8) => box(tex, [64, h], [8 - w / 2, 0, 4], [w, 8, 8], [0, 0])
const SPECIAL = {
  chest (s) {
    const t = 'entity/chest/' + short(s.texture), o = { upsideDown: true }
    return [...box(t, [64, 64], [1, 0, 1], [14, 10, 14], [0, 19], o), ...box(t, [64, 64], [1, 9, 1], [14, 5, 14], [0, 0], o), ...box(t, [64, 64], [7, 7, 15], [2, 4, 1], [0, 0], o)]
  },
  shulker_box (s) {
    const t = 'entity/shulker/' + short(s.texture)
    return [...box(t, [64, 64], [0, 0, 0], [16, 8, 16], [0, 28]), ...box(t, [64, 64], [0, 4, 0], [16, 12, 16], [0, 0])]
  },
  player_head (s, item) {
    const t = item.skin ?? 'entity/player/wide/steve'
    return [...head(t, 64), ...box(t, [64, 64], [4, 0, 4], [8, 8, 8], [32, 0], { grow: 0.5 })]
  },
  head: s => HEADS[short(s.kind)] ? head(...HEADS[short(s.kind)], s.kind.endsWith('piglin') ? 10 : 8) : null,
  banner (s) {
    const t = 'entity/banner/banner_base', at = (p, d, uv, o) => box(t, [64, 64], p, d, uv, o).map(q => ({ ...q, pts: q.pts.map(([x, y, z]) => [8 + x * 2 / 3, y * 2 / 3, 8 + z * 2 / 3]) }))
    return [...at([-1, 0, -1], [2, 42, 2], [44, 0]), ...at([-10, 42, -1], [20, 2, 2], [0, 42]), ...at([-10, 4, 1], [20, 40, 1], [0, 0], { tint: DYES[short(s.color)] })]
  },
  shield: () => [...box('entity/shield/shield_base_nopattern', [64, 64], [-6, -11, 1], [12, 22, 1], [0, 0]), ...box('entity/shield/shield_base_nopattern', [64, 64], [-1, -3, -5], [2, 6, 6], [26, 0])],
  conduit: () => box('entity/conduit/base', [32, 16], [5, 5, 5], [6, 6, 6], [0, 0]),
  decorated_pot () {
    const side = 'entity/decorated_pot/decorated_pot_side', base = 'entity/decorated_pot/decorated_pot_base'
    const wall = { uv: [[1, 0], [15, 0], [15, 16], [1, 16]], size: [16, 16], tex: side, tint: 0xFFFFFF }
    const walls = ['north', 'south', 'west', 'east'].map(d => ({ ...wall, pts: FACES[d][0]([1, 0, 1], [15, 16, 15]), shade: FACES[d][1] }))
    const top = { ...wall, tex: base, size: [32, 32], uv: [[0, 13], [14, 13], [14, 27], [0, 27]], pts: FACES.up[0]([1, 0, 1], [15, 16, 15]), shade: 1 }
    return [...walls, top, ...box(base, [32, 32], [5, 16, 5], [6, 1, 6], [0, 5]), ...box(base, [32, 32], [4, 17, 4], [8, 3, 8], [0, 0])]
  }
}

/* ---------- Dessin ---------- */
const multiply = (c, tint, shade) => [c[0] * (tint >> 16 & 255) / 255 * shade, c[1] * (tint >> 8 & 255) / 255 * shade, c[2] * (tint & 255) / 255 * shade]

async function draw3D (out, quads, gui) {
  const { rotation = [0, 0, 0], translation = [0, 0, 0], scale = [1, 1, 1] } = gui ?? {}
  const place = p => {
    let q = p.map((x, i) => (x - 8) / 16 * scale[i])
    for (const a of 'zyx') q = rotate(q, a, rotation['xyz'.indexOf(a)])
    return [(0.5 + q[0] + translation[0] / 16) * SIZE, (0.5 - q[1] - translation[1] / 16) * SIZE, q[2]]
  }
  const faces = []
  for (const q of quads) {
    const [a, b, , d] = q.pts.map(place)
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = d[0] - a[0], vy = d[1] - a[1], det = ux * vy - uy * vx
    if (det > 0.01) faces.push({ ...q, a, ux, uy, uz: b[2] - a[2], vx, vy, vz: d[2] - a[2], det }) // face tournée vers nous
  }
  const texs = await Promise.all(faces.map(f => getTexture(f.tex)))
  faces.forEach((f, i) => { f.t = texs[i]; f.depth = f.a[2] + (f.uz + f.vz) / 2 })
  faces.sort((a, b) => a.depth - b.depth) // du fond vers l'avant, pour les blocs translucides
  const zbuf = new Float32Array(SIZE * SIZE).fill(-1e9)
  for (const { t, a, ux, uy, uz, vx, vy, vz, det, uv, size, tint, shade } of faces) {
    const xs = [a[0], a[0] + ux, a[0] + vx, a[0] + ux + vx], ys = [a[1], a[1] + uy, a[1] + vy, a[1] + uy + vy]
    const clamp = n => Math.max(0, Math.min(SIZE, n))
    for (let y = clamp(Math.floor(Math.min(...ys))); y < clamp(Math.ceil(Math.max(...ys))); y++) {
      for (let x = clamp(Math.floor(Math.min(...xs))); x < clamp(Math.ceil(Math.max(...xs))); x++) {
        const dx = x + 0.5 - a[0], dy = y + 0.5 - a[1]
        const s = (dx * vy - dy * vx) / det, r = (dy * ux - dx * uy) / det
        if (s < 0 || s >= 1 || r < 0 || r >= 1) continue
        const z = a[2] + s * uz + r * vz, k = y * SIZE + x
        if (z < zbuf[k] - 1e-4) continue
        const at = i => (uv[0][i] + s * (uv[1][i] - uv[0][i]) + r * (uv[3][i] - uv[0][i])) / size[i]
        const tx = Math.max(0, Math.min(t.w - 1, Math.floor(at(0) * t.w))), ty = Math.max(0, Math.min(t.h - 1, Math.floor(at(1) * t.h)))
        const o = (ty * t.stride + tx) * 4, alpha = t.data[o + 3] / 255
        if (alpha < 0.05) continue
        zbuf[k] = z
        blend(out.data, k * 4, multiply([t.data[o], t.data[o + 1], t.data[o + 2]], tint, shade), alpha)
      }
    }
  }
}
function blend (data, i, rgb, a) {
  const b = data[i + 3] / 255, total = a + b * (1 - a)
  for (let c = 0; c < 3; c++) data[i + c] = (rgb[c] * a + data[i + c] * b * (1 - a)) / total
  data[i + 3] = total * 255
}
async function drawFlat (out, tex, tint) {
  const t = await getTexture(tex)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const o = (Math.floor(y * t.h / SIZE) * t.stride + Math.floor(x * t.w / SIZE)) * 4
      if (t.data[o + 3]) blend(out.data, (y * SIZE + x) * 4, multiply([t.data[o], t.data[o + 1], t.data[o + 2]], tint, 1), t.data[o + 3] / 255)
    }
  }
}

async function renderIcon (item) {
  const def = await getJSON('items/' + item.name)
  const out = new ImageData(SIZE, SIZE)
  const quads = []
  let gui
  for (const part of parts(def.model)) {
    const m = await getModel(part.model.type ? part.base : part.model)
    gui ??= m.gui
    if (part.model.type) {
      const q = SPECIAL[short(part.model.type)]?.(part.model, item)
      if (q) quads.push(...q)
      else await drawFlat(out, textureOf(m, '#particle'), 0xFFFFFF)
    } else if (m.elements) quads.push(...elementQuads(m, part.tints, item, part.transformation))
    else for (let i = 0; m.textures['layer' + i]; i++) await drawFlat(out, textureOf(m, '#layer' + i), tintColor(part.tints?.[i], item))
  }
  if (quads.length) await draw3D(out, quads, gui)
  if (!out.data.some(x => x)) throw new Error('icône vide')
  const c = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE })
  c.getContext('2d').putImageData(out, 0, 0)
  return c.toDataURL()
}

// item : { name, color?, skin? } -> image (data URL), ou null si l'item est inconnu. Une seule fois par apparence.
const icons = {}
// eslint-disable-next-line no-unused-vars
function itemIcon (item) {
  const key = [item.name, item.color, item.skin].join('|')
  return (icons[key] ??= renderIcon(item).catch(e => { console.warn(`Icône ${item.name} : ${e.message}`); if (e.network) delete icons[key]; return null }))
}
