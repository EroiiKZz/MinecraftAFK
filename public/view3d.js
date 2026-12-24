/* global $, el, getJSON, getModel, getTexture, elementQuads, box, SPECIAL, FACES, parts, short, rotate, STEVE */
// Vue 3D légère, en WebGL sans bibliothèque. Elle ne dessine que quand quelque chose change : au repos, elle ne coûte rien.
// Les blocs viennent de scene.js ; leurs modèles et textures sont ceux des icônes (icons.js).
const View3D = (() => {
  const DIRS = ['up', 'down', 'north', 'south', 'west', 'east'] // même ordre que scene.js
  const NORMALS = [[0, 1, 0], [0, -1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]
  const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const canvas = $('gl')
  let gl, program, loc, atlasTex, shown = false, connected = false, queued = false
  let scene = null, list = [], solid = null, glass = null, cut = false, buildTimer = null, ask = () => {}
  let yaw = 0.7, pitch = 0.6, dist = 16, away = 16, // away : distance réelle, plus courte que dist devant un mur
    target = [0, 0, 0], view = null,
    pan = [0, 0, 0] // décalage de la caméra par rapport au bot, gardé quand il bouge

  /* ---------- Textures : toutes dans une seule image, 64 x 64 cases de 16 pixels ---------- */
  const ATLAS = 1024, CELL = 16
  const atlas = Object.assign(document.createElement('canvas'), { width: ATLAS, height: ATLAS })
  const pen = atlas.getContext('2d', { willReadFrequently: true })
  const places = new Map()
  const shelves = new Map() // hauteur -> rangée en cours : les grandes textures (coffres) ne gaspillent pas les rangées des petites
  let nextRow = 0, atlasDirty = false
  // -> { x, y, w, h, W, H, clear } dans l'atlas ; clear : la texture a des pixels translucides
  function place (src) {
    if (!places.has(src)) {
      places.set(src, getTexture(src).then(t => {
        const w = Math.ceil(t.w / CELL) * CELL, h = Math.ceil(t.h / CELL) * CELL
        let shelf = shelves.get(h)
        if (!shelf || shelf.x + w > ATLAS) {
          if (nextRow + h > ATLAS) throw new Error('atlas plein')
          shelves.set(h, shelf = { x: 0, y: nextRow })
          nextRow += h
        }
        const spot = { x: shelf.x, y: shelf.y, w: t.w, h: t.h, W: ATLAS, H: ATLAS, clear: false }
        const image = pixels(t)
        for (let i = 3; i < image.data.length; i += 4) if (image.data[i] > 25 && image.data[i] < 230) { spot.clear = true; break }
        pen.putImageData(image, spot.x, spot.y)
        shelf.x += w
        atlasDirty = true
        return spot
      }).catch(e => { if (e.network) places.delete(src); throw e }))
    }
    return places.get(src)
  }
  function pixels (t) {
    const image = new ImageData(t.w, t.h)
    image.data.set(t.data.subarray(0, t.w * t.h * 4))
    return image
  }

  /* ---------- Bloc -> faces ---------- */
  const LEAVES = { birch_leaves: 0x80A755, spruce_leaves: 0x619961 }
  function blockTint (name) {
    if (name === 'redstone_wire') return 0xC80000
    if (name === 'lily_pad') return 0x208030
    if (LEAVES[name]) return LEAVES[name]
    return /leaves|vine/.test(name) ? 0x59AE30 : 0x7CBD6B
  }
  const matches = (when, props) => Object.entries(when).every(([k, v]) =>
    k === 'OR' ? v.some(w => matches(w, props)) : k === 'AND' ? v.every(w => matches(w, props)) : String(v).split('|').includes(String(props[k])))
  function variants (def, props) {
    const first = v => Array.isArray(v) ? v[0] : v
    if (def.multipart) return def.multipart.filter(p => !p.when || matches(p.when, props)).map(p => first(p.apply))
    const key = Object.keys(def.variants).find(k => !k || k.split(',').every(p => { const [n, v] = p.split('='); return String(props[n]) === v }))
    return key == null ? [] : [first(def.variants[key])]
  }
  const turned = (pts, x, y) => pts.map(p => {
    let q = p.map(c => c - 8)
    if (x) q = rotate(q, 'x', -x)
    if (y) q = rotate(q, 'y', -y)
    return q.map(c => c + 8)
  })
  const LIQUID = { water: ['block/water_still', 0x3F76E4], lava: ['block/lava_still', 0xFFFFFF] }
  const YAW = { south: 0, west: 270, north: 180, east: 90 }
  const cubeQuads = (tex, tint, top) => Object.keys(FACES).map(d => ({ pts: FACES[d][0]([0, 0, 0], [16, top, 16]), uv: [[0, 0], [16, 0], [16, 16], [0, 16]], size: [16, 16], tex, tint, shade: FACES[d][1] }))
  async function blockQuads ({ name, props }) {
    if (LIQUID[name]) return cubeQuads(...LIQUID[name], 14)
    const def = await getJSON('blockstates/' + name)
    const quads = [], tint = { type: 'constant', value: blockTint(name) }
    for (const v of variants(def, props)) {
      const m = await getModel(v.model)
      if (!m.elements) continue
      for (const q of elementQuads(m, [tint, tint, tint, tint], {})) quads.push({ ...q, pts: turned(q.pts, v.x, v.y) })
    }
    if (quads.length) return quads
    // coffre, tête, bannière… : même forme que dans l'inventaire, tournée vers sa direction
    const item = await getJSON('items/' + name)
    for (const part of parts(item.model)) {
      const shape = part.model.type && SPECIAL[short(part.model.type)]?.(part.model, {})
      const angle = props.facing ? YAW[props.facing] ?? 0 : (Number(props.rotation) || 0) * -22.5
      if (shape) for (const q of shape) quads.push({ ...q, pts: q.pts.map(p => rotate(p.map(c => c - 8), 'y', angle).map(c => c + 8)) })
    }
    return quads
  }
  // Face collée au bord de la case : cachée si le bloc voisin la couvre. Les autres se voient toujours.
  function side (pts) {
    for (let d = 0; d < 6; d++) {
      const axis = NORMALS[d].findIndex(n => n), edge = NORMALS[d][axis] > 0 ? 16 : 0
      if (pts.every(p => Math.abs(p[axis] - edge) < 0.01)) return d
    }
    return -1
  }
  // Bloc -> ses faces prêtes à copier. null : en cours de chargement, la vue s'affiche sans lui en attendant
  const ready = new Map()
  let retryAt = 0
  function prepare (b) {
    const key = b.name + JSON.stringify(b.props)
    if (!ready.has(key)) {
      ready.set(key, null)
      blockQuads(b).then(quads => Promise.all(quads.map(async q => {
        const spot = await place(q.tex).catch(e => { if (e.network) throw e; return null })
        return spot && { ...compile({ ...q, spot }, b.name === 'water' ? 0.75 : 1), side: side(q.pts), clear: spot.clear }
      }))).then(faces => ready.set(key, faces.filter(Boolean)), e => {
        if (!e.network) return ready.set(key, []) // bloc sans modèle
        ready.delete(key) // réseau : on réessaie dans 5 s
        retryAt = Date.now() + 5000
        setTimeout(rebuild, 5100)
      }).then(rebuild)
    }
    return ready.get(key)
  }

  /* ---------- Géométrie : 4 sommets de 20 octets par face (position, texture, couleur) ---------- */
  const STRIDE = 20
  function compile (q, alpha = 1) {
    const { spot } = q, byte = n => Math.round(Math.min(1, n) * 255)
    const inset = (n, a, b) => n + Math.sign((a + b) / 2 - n) * 0.03 // au ras du bord, le pixel lu serait parfois celui d'à côté
    const uv = q.uv.map(([u, v]) => [inset(u, q.uv[0][0], q.uv[2][0]), inset(v, q.uv[0][1], q.uv[2][1])]).flatMap(([u, v]) => [(spot.x + u / q.size[0] * spot.w) / spot.W * 65535, (spot.y + v / q.size[1] * spot.h) / spot.H * 65535])
    return {
      pos: Float32Array.from(q.pts.flat(), c => c / 16),
      uv: Uint16Array.from(uv, n => Math.max(0, Math.min(65535, Math.round(n)))),
      color: (byte((q.tint & 255) / 255 * q.shade) << 16 | byte((q.tint >> 8 & 255) / 255 * q.shade) << 8 | byte((q.tint >> 16 & 255) / 255 * q.shade) | byte(alpha) << 24) >>> 0
    }
  }
  function sheet (count) {
    const data = new ArrayBuffer(count * 4 * STRIDE), floats = new Float32Array(data), shorts = new Uint16Array(data), ints = new Uint32Array(data)
    let n = 0 // en mots de 4 octets
    return {
      data,
      count,
      add ({ pos, uv, color }, x, y, z) {
        for (let i = 0; i < 4; i++, n += 5) {
          floats[n] = pos[i * 3] + x; floats[n + 1] = pos[i * 3 + 1] + y; floats[n + 2] = pos[i * 3 + 2] + z
          shorts[n * 2 + 6] = uv[i * 2]; shorts[n * 2 + 7] = uv[i * 2 + 1]
          ints[n + 4] = color
        }
      }
    }
  }
  // Regroupe les arrivées : pendant le premier chargement, la vue se complète au fil des textures
  function rebuild () {
    if (!buildTimer) buildTimer = setTimeout(() => { buildTimer = null; build() }, 250)
  }
  function build () {
    if (!scene || !gl) return
    const s = scene, b = s.blocks, shapes = s.palette.map(p => Date.now() < retryAt && !ready.has(p.name + JSON.stringify(p.props)) ? null : prepare(p))
    const each = fn => {
      for (let i = 0; i < b.length; i += 6) {
        const faces = shapes[b[i + 4] | b[i + 5] << 8]
        if (faces) for (const f of faces) if (f.side < 0 || b[i + 3] >> f.side & 1) fn(f, b[i], b[i + 1], b[i + 2])
      }
    }
    let opaque = 0, clear = 0
    each(f => { if (f.clear) clear++; else opaque++ })
    const sheets = [sheet(opaque), sheet(clear)]
    each((f, x, y, z) => sheets[f.clear ? 1 : 0].add(f, x, y, z))
    solid = upload(solid, sheets[0])
    glass = upload(glass, sheets[1])
    if (opaque + clear) $('glEmpty').hidden = true
    else message(shapes.includes(null) ? 'Chargement des textures…' : 'Aucun bloc autour du bot.')
    redraw()
  }

  /* ---------- Joueurs et mobs : une forme par skin, calculée une seule fois puis déplacée par la carte graphique ---------- */
  // [position, taille, texture, texture de la 2e couche, épaisseur du relief] ; le bras d'un skin fin fait 3 pixels
  const HAT = 0.9, CLOTHES = 0.6
  const body = arm => [
    [[-4, 24, -4], [8, 8, 8], [0, 0], [32, 0], HAT],
    [[-4, 12, -2], [8, 12, 4], [16, 16], [16, 32], CLOTHES],
    [[-4 - arm, 12, -2], [arm, 12, 4], [40, 16], [40, 32], CLOTHES],
    [[4, 12, -2], [arm, 12, 4], [32, 48], [48, 48], CLOTHES],
    [[-4, 0, -2], [4, 12, 4], [0, 16], [0, 32], CLOTHES],
    [[0, 0, -2], [4, 12, 4], [16, 48], [0, 48], CLOTHES]
  ]
  // Skin d'avant la 1.8 (64 x 32) : le chapeau seul, et les mêmes membres des deux côtés
  const OLD = [body(4)[0], ...body(4).slice(1).map(([from, dim, uv], i) => [from, dim, { 2: [40, 16], 4: [0, 16] }[i] ?? uv])]

  // 2e couche en relief : les pixels remplis dépassent du corps, avec une tranche là où le voisin est vide
  function relief (t, h, from, dim, uv, thick) {
    const filled = (x, y) => t.data[(y * t.stride + x) * 4 + 3] > 127
    const inner = box('', [64, h], from, dim, uv), outer = box('', [64, h], from, dim, uv, { grow: thick }), quads = []
    let full = true
    outer.forEach((face, f) => {
      const [[u0, v0], , [u1, v1]] = face.uv, w = u1 - u0, H = v1 - v0
      // point de la face, en pixels : en bas de la tranche (0) ou en haut (1)
      const at = (x, y, top) => {
        const [a, b, , d] = (top ? face : inner[f]).pts
        return a.map((c, i) => c + (b[i] - c) * x / w + (d[i] - c) * y / H)
      }
      const has = (x, y) => x >= 0 && y >= 0 && x < w && y < H && filled(u0 + x, v0 + y)
      let any = false
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < w; x++) {
          if (!has(x, y)) { full = false; continue }
          any = true
          const X = x + 1, Y = y + 1, u = u0 + x, v = v0 + y
          const edge = (...pts) => quads.push({ ...face, pts, uv: [[u, v], [u + 1, v], [u + 1, v + 1], [u, v + 1]], shade: face.shade * 0.8 })
          if (!has(x - 1, y)) edge(at(x, y, 0), at(x, y, 1), at(x, Y, 1), at(x, Y, 0))
          if (!has(X, y)) edge(at(X, y, 1), at(X, y, 0), at(X, Y, 0), at(X, Y, 1))
          if (!has(x, y - 1)) edge(at(x, y, 0), at(X, y, 0), at(X, y, 1), at(x, y, 1))
          if (!has(x, Y)) edge(at(x, Y, 1), at(X, Y, 1), at(X, Y, 0), at(x, Y, 0))
        }
      }
      if (any) quads.push(face)
    })
    return h === 32 && full ? [] : quads // vieux skin sans transparence : le jeu ignore ce chapeau plein
  }
  // Chaque skin a sa propre texture, libérée avec lui : des centaines de joueurs croisés ne remplissent pas l'atlas des blocs
  async function playerQuads (skin, slim) {
    let t
    try { t = await getTexture(skin) } catch (e) {
      if (skin === STEVE) throw e
      const steve = await playerQuads(STEVE, false)
      return e.network ? Object.assign(steve, { again: true }) : steve // skin introuvable, ou à redemander
    }
    const spot = { x: 0, y: 0, w: t.w, h: t.h, W: t.w, H: t.h, image: t }, old = spot.h * 2 === spot.w
    // skin haute définition : le relief suit la grille de 64, un pixel sur deux ou plus
    const step = spot.w / 64, small = step === 1 ? t : { stride: 64, data: Uint8Array.from({ length: 64 * spot.h / step * 4 }, (_, i) => t.data[(Math.floor((i >> 2) / 64) * t.stride + (i >> 2) % 64) * step * 4 + (i & 3)]) }
    const h = old ? 32 : 64
    return (old ? OLD : body(slim ? 3 : 4)).flatMap(([from, dim, uv, layer, thick]) =>
      [...box('', [64, h], from, dim, uv), ...(layer ? relief(small, h, from, dim, layer, thick) : [])])
      .map(q => ({ ...q, spot, pts: q.pts.map(p => p.map(c => c * 0.9375)) })) // taille d'un joueur en jeu
  }
  async function mobQuads (w, h) {
    const spot = await place('block/white_concrete')
    return box('', [1, 1], [-w * 8, 0, -w * 8], [w * 16, h * 16, w * 16], [0, 0], { tint: 0x6FA8A0 }).map(q => ({ ...q, spot, uv: [[0, 0], [1, 0], [1, 1], [0, 1]] }))
  }
  const shapes = new Map() // apparence -> { mesh } une fois prête
  const lookOf = e => e.player ? `${e.skin ?? STEVE}|${e.slim ?? ''}` : `${e.w}|${e.h}`
  function shapeOf (e) {
    const key = lookOf(e)
    if (!shapes.has(key)) {
      const shape = { mesh: null }
      shapes.set(key, shape)
      ;(e.player ? playerQuads(e.skin ?? STEVE, e.slim) : mobQuads(e.w, e.h)).then(quads => {
        if (shapes.get(key) !== shape) return
        const out = sheet(quads.length)
        for (const q of quads) out.add(compile(q), 0, 0, 0)
        shape.mesh = upload(null, out)
        if (shape.mesh && quads[0]?.spot.image) shape.mesh.texture = texture(pixels(quads[0].spot.image))
        redraw()
        if (quads.again) throw new Error('réseau')
      }).catch(() => setTimeout(() => { if (shapes.get(key) === shape) { free(shape.mesh); shapes.delete(key); redraw() } }, 15000)) // nouvel essai
    }
    return shapes.get(key)
  }
  function moveEntities () {
    if (!scene || !gl) return
    // ceux qui sont partis libèrent la carte graphique ; on en garde quelques-uns, ils reviennent souvent
    if (shapes.size > 80) {
      const used = new Set(list.map(lookOf))
      for (const [key, shape] of shapes) if (!used.has(key)) { free(shape.mesh); shapes.delete(key) }
    }
    const me = list.find(e => e.me)
    if (me) target = me.at.map((c, k) => c - scene.origin[k] + (k === 1 ? 1 : 0) + pan[k])
    redraw()
  }
  function drawEntities () {
    for (const e of list) {
      const { mesh } = shapeOf(e)
      if (!mesh) continue
      const a = e.yaw + Math.PI, c = Math.cos(a), s = Math.sin(a) // mineflayer : 0 = nord ; la face avant du modèle est au sud
      const [x, y, z] = e.at.map((v, k) => v - scene.origin[k])
      gl.uniformMatrix4fv(loc.o, false, [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, x, y, z, 1])
      drawMesh(mesh)
    }
    gl.uniformMatrix4fv(loc.o, false, IDENTITY)
  }

  /* ---------- WebGL ---------- */
  // « centroid » : au bord d'une face, l'anticrénelage ne lit pas la texture voisine de l'atlas
  const VERTEX = `#version 300 es
in vec3 p; in vec2 t; in vec4 c; uniform mat4 m; uniform mat4 o; centroid out vec2 u; out vec4 k; out float h;
void main() { vec4 w = o * vec4(p, 1.); gl_Position = m * w; u = t; k = c; h = w.y; }`
  const FRAGMENT = `#version 300 es
precision highp float; uniform sampler2D a; uniform float cut; uniform float low; centroid in vec2 u; in vec4 k; in float h; out vec4 color;
void main() { if (h > cut) discard; vec4 x = texture(a, u); if (x.a < low) discard; color = vec4(x.rgb * k.rgb, x.a * k.a); }`
  let indices, indexed = 0
  function init () {
    gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: true, powerPreference: 'low-power' })
    if (gl?.isContextLost()) gl = null // rendue par « webglcontextrestored »
    if (!gl) return false
    program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const s = gl.createShader(type)
      gl.shaderSource(s, source)
      gl.compileShader(s)
      gl.attachShader(program, s)
    }
    ['p', 't', 'c'].forEach((name, i) => gl.bindAttribLocation(program, i, name))
    gl.linkProgram(program)
    gl.useProgram(program)
    loc = Object.fromEntries(['m', 'o', 'cut', 'low'].map(n => [n, gl.getUniformLocation(program, n)]))
    atlasTex = texture()
    indices = gl.createBuffer()
    indexed = 0
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.CULL_FACE) // une face vue de dos disparaît : on voit l'intérieur des pièces fermées
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i)
    atlasDirty = true
    return true
  }
  function texture (image) {
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
    if (image) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    return t
  }
  function free (mesh) {
    if (!mesh || !gl) return
    gl.deleteBuffer(mesh.buffer)
    if (mesh.texture) gl.deleteTexture(mesh.texture)
  }
  function upload (old, { data, count }) {
    if (!gl) return null
    const mesh = old ?? { buffer: gl.createBuffer() }
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
    mesh.count = count
    if (count > indexed) { // les mêmes indices servent à toutes les formes : deux triangles par face
      indexed = Math.max(count, indexed * 2, 1024)
      const list = new Uint32Array(indexed * 6)
      for (let i = 0; i < indexed; i++) list.set([i * 4, i * 4 + 3, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 1], i * 6)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, list, gl.STATIC_DRAW)
    }
    return mesh
  }
  function drawMesh (mesh) {
    if (!mesh?.count) return
    gl.bindTexture(gl.TEXTURE_2D, mesh.texture ?? atlasTex)
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0)
    gl.vertexAttribPointer(1, 2, gl.UNSIGNED_SHORT, true, STRIDE, 12)
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, STRIDE, 16)
    gl.drawElements(gl.TRIANGLES, mesh.count * 6, gl.UNSIGNED_INT, 0)
  }
  // Comme en F5 : la caméra s'arrête devant le mur qui cacherait le bot.
  // Un mur vu de dos ne compte pas, il n'est pas dessiné : une pièce fermée se regarde toujours de l'extérieur.
  // Caméra déplacée à la main : plus de butée, sinon elle sauterait à chaque mur croisé.
  function freeDistance (back) {
    if (pan.some(Boolean)) return dist
    const { walls, W, H } = scene, roof = cut && scene.roof != null ? scene.roof : Infinity
    const wallAt = ([x, y, z]) => x >= 0 && y >= 0 && z >= 0 && x < W && y < H && z < W ? walls[(y * W + z) * W + x] : 0
    const flat = Math.hypot(back[0], back[2]) || 1, side = [-back[2] / flat * 0.3, back[0] / flat * 0.3]
    let best = dist
    for (const k of [0, -1, 1]) { // au centre et un peu de chaque côté
      const at = t => [target[0] + side[0] * k + back[0] * t, target[1] + back[1] * t, target[2] + side[1] * k + back[2] * t]
      let cell = at(0).map(Math.floor), wall = wallAt(cell), entered = wall ? 0 : null // distance où le rayon est entré dans un mur
      for (let t = 0.05; t < best + 0.5; t += 0.05) {
        const p = at(t)
        if (p[1] >= roof) break
        const next = p.map(Math.floor)
        if (next.every((n, i) => n === cell[i])) continue
        if (wall && NORMALS.some((n, d) => wall >> d & 1 && n.some((v, i) => v && next[i] - cell[i] === v))) { best = entered - 0.3; break } // sorti par une face visible
        cell = next
        wall = wallAt(cell)
        if (wall) entered ??= t
      }
    }
    return Math.max(1.2, Math.min(dist, best))
  }
  function axes () {
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw)
    return { back: [sy * cp, sp, cy * cp], right: [cy, 0, -sy], up: [-sy * sp, cp, -cy * sp] }
  }
  // projection x caméra, en colonnes
  function matrix (aspect) {
    const f = 1 / Math.tan(0.45), near = 0.1, far = 900
    const { back, right, up } = axes()
    away = freeDistance(back)
    const eye = target.map((c, i) => c + back[i] * away)
    const dot = v => -(v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2])
    const a = (far + near) / (near - far), b = 2 * far * near / (near - far)
    const m = new Float32Array(16)
    for (let i = 0; i < 4; i++) {
      const [r, u, k] = i < 3 ? [right[i], up[i], back[i]] : [dot(right), dot(up), dot(back)]
      m[i * 4] = r * f / aspect
      m[i * 4 + 1] = u * f
      m[i * 4 + 2] = k * a + (i === 3 ? b : 0)
      m[i * 4 + 3] = -k
    }
    return m
  }
  const redraw = () => { if (!queued && shown) { queued = true; requestAnimationFrame(draw) } }
  function draw () {
    queued = false
    if (!shown || !gl || !scene) return
    const ratio = Math.min(devicePixelRatio, 1.5), w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio)
    if (!w || !h) return
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    if (atlasDirty) { gl.bindTexture(gl.TEXTURE_2D, atlasTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas); atlasDirty = false }
    gl.viewport(0, 0, w, h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    view = matrix(w / h)
    gl.uniformMatrix4fv(loc.m, false, view)
    gl.uniform1f(loc.cut, cut && scene.roof != null ? scene.roof - 0.01 : 1e4)
    gl.uniform1f(loc.low, 0.5)
    gl.uniformMatrix4fv(loc.o, false, IDENTITY)
    drawMesh(solid)
    drawEntities()
    gl.uniform1f(loc.low, 0.02)
    gl.depthMask(false)
    drawMesh(glass) // vitres et eau par-dessus
    gl.depthMask(true)
    drawLabels()
  }
  function drawLabels () {
    const w = canvas.clientWidth, h = canvas.clientHeight
    $('labels').replaceChildren(...list.filter(e => e.player).slice(0, 12).flatMap(e => {
      const [x, y, z] = e.at.map((c, i) => c - scene.origin[i] + (i === 1 ? 2.2 : 0))
      const at = i => view[i] * x + view[4 + i] * y + view[8 + i] * z + view[12 + i], k = at(3)
      if (k <= 0) return []
      const tag = el('span', { textContent: e.player, className: e.me ? 'me' : '' })
      tag.style.transform = `translate(${(at(0) / k + 1) / 2 * w}px, ${(1 - at(1) / k) / 2 * h}px) translate(-50%, -100%)`
      return [tag]
    }))
  }

  /* ---------- Caméra ---------- */
  function move (dx, dy, zoom = 1) {
    yaw -= dx
    pitch = Math.max(-0.2, Math.min(1.5, pitch + dy))
    if (zoom !== 1) dist = Math.max(3, Math.min(Math.max(45, (scene?.radius ?? 20) * 1.8), (zoom < 1 ? Math.min(dist, away) : dist) * zoom))
    redraw()
  }
  // Déplacement en pixels : le décor suit la souris
  function slide (dx, dy) {
    if (!scene) return
    if (!pan.some(Boolean)) dist = away // part de là où la caméra se trouve, même arrêtée par un mur
    const { right, up } = axes(), unit = 2 * away * Math.tan(0.45) / (canvas.clientHeight || 1), max = scene.radius ?? 20
    pan = pan.map((c, i) => Math.max(-max, Math.min(max, c + (up[i] * dy - right[i] * dx) * unit)))
    moveEntities()
  }
  const fingers = new Map()
  canvas.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault() }) // pas de défilement automatique au clic molette
  canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]) }
  canvas.onpointerup = canvas.onpointercancel = e => fingers.delete(e.pointerId)
  canvas.onpointermove = e => {
    const old = fingers.get(e.pointerId)
    if (!old) return
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1], now = [e.clientX, e.clientY]
    fingers.set(e.pointerId, now)
    const gap = p => Math.max(10, Math.hypot(p[0] - other[0], p[1] - other[1]))
    if (other) {
      slide((now[0] - old[0]) / 2, (now[1] - old[1]) / 2)
      move(0, 0, gap(old) / gap(now))
    } else if (e.buttons & 4 || e.shiftKey) slide(now[0] - old[0], now[1] - old[1])
    else move((now[0] - old[0]) * 0.008, (now[1] - old[1]) * 0.008)
  }
  canvas.addEventListener('wheel', e => { e.preventDefault(); move(0, 0, Math.exp(e.deltaY * 0.001)) }, { passive: false })
  canvas.onkeydown = e => {
    const step = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1], '+': [0, 0, 0.85], '-': [0, 0, 1.18] }[e.key]
    if (!step) return
    e.preventDefault()
    if (e.shiftKey && !step[2]) slide(-step[0] * 200, step[1] * 300)
    else move(...step)
  }
  $('glReset').onclick = () => { yaw = 0.7; pitch = 0.6; dist = 16; pan = [0, 0, 0]; moveEntities() }
  function setCut (on) {
    cut = on
    $('roof').textContent = on ? 'Afficher le plafond' : 'Masquer le plafond'
    $('roof').setAttribute('aria-pressed', on)
    redraw()
  }
  $('roof').onclick = () => setCut(!cut)
  new ResizeObserver(redraw).observe(canvas)
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); gl = null; solid = glass = null; shapes.clear() })
  canvas.addEventListener('webglcontextrestored', () => { if (init()) { build(); moveEntities() } })

  function message (text) { $('glEmpty').hidden = false; $('glEmpty').textContent = text }
  function clear () {
    scene = null
    pan = [0, 0, 0]
    list = []
    $('labels').replaceChildren()
    $('roof').hidden = true
    gl?.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    message(connected ? 'Chargement des blocs…' : 'La vue 3D s’affiche une fois connecté.')
  }
  // Distance demandée, en blocs ; gardée dans ce navigateur
  const range = $('range')
  if ([...range.options].some(o => o.value === localStorage.range3d)) range.value = localStorage.range3d
  range.onchange = () => { localStorage.range3d = range.value; ask() }
  function showLimit () {
    const chunks = scene?.chunks, wanted = Math.floor(range.value / 16)
    $('rangeHint').textContent = chunks != null && chunks < wanted ? `Le serveur n’envoie que ${chunks} chunk${chunks > 1 ? 's' : ''} autour du bot.` : ''
  }
  clear()
  // Filet de sécurité : la vue est ouverte et rien n'est arrivé, on redemande
  setInterval(() => { if (shown && connected && !scene && !document.hidden) ask() }, 5000)
  return {
    radius: () => Number(range.value),
    onAsk (fn) { ask = fn },
    show (on) {
      if (on === shown) return
      shown = on
      if (on && !gl) {
        if (init()) { build(); moveEntities() } else if (!canvas.getContext('webgl2')) return message('Ton navigateur ne gère pas WebGL 2, la vue 3D ne peut pas s’afficher.')
      }
      redraw()
    },
    setConnected (on) {
      if (on === connected) return
      connected = on
      if (!on || !scene) clear() // les blocs peuvent arriver juste avant l'état « connecté »
    },
    setScene (s) {
      if (s.waiting) return clear() // changement de monde : les blocs arrivent
      const hadRoof = scene && scene.roof != null
      s.blocks = Uint8Array.from(atob(s.blocks), c => c.charCodeAt(0))
      const [W, H] = s.size
      s.W = W
      s.H = H
      s.walls = new Uint8Array(W * W * H) // faces visibles des blocs qui bouchent la vue
      for (let i = 0, b = s.blocks; i < b.length; i += 6) if (s.palette[b[i + 4] | b[i + 5] << 8].wall) s.walls[(b[i + 1] * W + b[i + 2]) * W + b[i]] = b[i + 3] | 64
      // parti ailleurs (/afk, /spawn…) : la caméra revient sur le bot
      if (scene && s.origin.some((c, k) => Math.abs(c - scene.origin[k]) > s.radius)) pan = [0, 0, 0]
      scene = s
      $('roof').hidden = s.roof == null
      if (hadRoof !== (s.roof != null)) setCut(s.roof != null) // sous un plafond, on le retire d'office
      showLimit()
      build()
      moveEntities()
    },
    setEntities (l) { list = l; moveEntities() }
  }
})()
