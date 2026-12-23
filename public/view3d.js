/* global $, el, getJSON, getModel, getTexture, elementQuads, box, SPECIAL, FACES, parts, short, rotate, STEVE */
// Vue 3D légère, en WebGL sans bibliothèque. Elle ne dessine que quand quelque chose change : au repos, elle ne coûte rien.
// Les blocs viennent de scene.js ; leurs modèles et textures sont ceux des icônes (icons.js).
const View3D = (() => {
  const DIRS = ['up', 'down', 'north', 'south', 'west', 'east'] // même ordre que scene.js
  const NORMALS = [[0, 1, 0], [0, -1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]
  const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const canvas = $('gl')
  let gl, program, loc, atlasTex, shown = false, connected = false, queued = false
  let scene = null, list = [], solid = null, glass = null, cut = false, building = 0
  let yaw = 0.7, pitch = 0.6, dist = 16, target = [0, 0, 0], view = null

  /* ---------- Textures : toutes dans une seule image, 64 x 64 cases de 16 pixels ---------- */
  const ATLAS = 1024, CELL = 16
  const atlas = Object.assign(document.createElement('canvas'), { width: ATLAS, height: ATLAS })
  const pen = atlas.getContext('2d', { willReadFrequently: true })
  const places = new Map()
  let row = 0, column = 0, rowHeight = 0, atlasDirty = false
  // -> { x, y, w, h, clear } dans l'atlas ; clear : la texture a des pixels translucides
  function place (src) {
    if (!places.has(src)) {
      places.set(src, getTexture(src).then(t => {
        if (column + t.w > ATLAS) { row += rowHeight; column = rowHeight = 0 }
        if (row + t.h > ATLAS) throw new Error('atlas plein')
        const spot = { x: column, y: row, w: t.w, h: t.h, clear: false }
        const image = new ImageData(t.w, t.h)
        image.data.set(t.data.subarray(0, t.w * t.h * 4))
        for (let i = 3; i < image.data.length; i += 4) if (image.data[i] > 25 && image.data[i] < 230) { spot.clear = true; break }
        pen.putImageData(image, column, row)
        column += Math.ceil(t.w / CELL) * CELL
        rowHeight = Math.max(rowHeight, Math.ceil(t.h / CELL) * CELL)
        atlasDirty = true
        return spot
      }).catch(() => null))
    }
    return places.get(src)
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
  const ready = new Map() // un bloc déjà vu n'est pas recalculé
  function prepare (b) {
    const key = b.name + JSON.stringify(b.props)
    if (!ready.has(key)) {
      ready.set(key, blockQuads(b).catch(() => []).then(async quads => (await Promise.all(quads.map(async q => ({ ...q, side: side(q.pts), spot: await place(q.tex) })))).filter(q => q.spot)))
    }
    return ready.get(key)
  }

  /* ---------- Géométrie : 6 sommets par face, 9 nombres par sommet (position, texture, couleur, opacité) ---------- */
  const ORDER = [0, 3, 2, 0, 2, 1]
  function pushQuad (out, q, x, y, z, alpha = 1) {
    const { spot } = q
    const r = (q.tint >> 16 & 255) / 255 * q.shade, g = (q.tint >> 8 & 255) / 255 * q.shade, b = (q.tint & 255) / 255 * q.shade
    // à peine rentré dans la case : la texture voisine de l'atlas ne bave pas
    const mu = (q.uv[0][0] + q.uv[2][0]) / 2, mv = (q.uv[0][1] + q.uv[2][1]) / 2
    for (const i of ORDER) {
      const p = q.pts[i], u = q.uv[i][0] + (mu - q.uv[i][0]) * 0.004, v = q.uv[i][1] + (mv - q.uv[i][1]) * 0.004
      out.push(x + p[0] / 16, y + p[1] / 16, z + p[2] / 16, (spot.x + u / q.size[0] * spot.w) / ATLAS, (spot.y + v / q.size[1] * spot.h) / ATLAS, r, g, b, alpha)
    }
  }
  async function build () {
    const mine = ++building, s = scene
    const shapes = await Promise.all(s.palette.map(prepare))
    if (mine !== building) return // un relevé plus récent est arrivé
    const opaque = [], clear = []
    for (let i = 0; i < s.blocks.length; i += 5) {
      const [x, y, z, p, faces] = s.blocks.slice(i, i + 5)
      for (const q of shapes[p]) {
        if (q.side >= 0 && !(faces >> q.side & 1)) continue
        pushQuad(q.spot.clear ? clear : opaque, q, x, y, z, s.palette[p].name === 'water' ? 0.75 : 1)
      }
    }
    solid = upload(solid, opaque)
    glass = upload(glass, clear)
    $('glEmpty').hidden = true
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
  async function playerQuads (skin, slim) {
    const spot = await place(skin)
    if (!spot) return skin === STEVE ? [] : playerQuads(STEVE, false) // skin introuvable
    const t = await getTexture(skin), old = spot.h * 2 === spot.w
    // skin haute définition : le relief suit la grille de 64, un pixel sur deux ou plus
    const step = spot.w / 64, small = step === 1 ? t : { stride: 64, data: Uint8Array.from({ length: 64 * spot.h / step * 4 }, (_, i) => t.data[(Math.floor((i >> 2) / 64) * t.stride + (i >> 2) % 64) * step * 4 + (i & 3)]) }
    const h = old ? 32 : 64
    return (old ? OLD : body(slim ? 3 : 4)).flatMap(([from, dim, uv, layer, thick]) =>
      [...box('', [64, h], from, dim, uv), ...(layer ? relief(small, h, from, dim, layer, thick) : [])])
      .map(q => ({ ...q, spot, pts: q.pts.map(p => p.map(c => c * 0.9375)) })) // taille d'un joueur en jeu
  }
  async function mobQuads (w, h) {
    const spot = await place('block/white_concrete')
    return !spot ? [] : box('', [1, 1], [-w * 8, 0, -w * 8], [w * 16, h * 16, w * 16], [0, 0], { tint: 0x6FA8A0 }).map(q => ({ ...q, spot, uv: [[0, 0], [1, 0], [1, 1], [0, 1]] }))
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
        const out = []
        for (const q of quads) pushQuad(out, q, 0, 0, 0)
        shape.mesh = upload(null, out)
        redraw()
      }).catch(() => {})
    }
    return shapes.get(key)
  }
  function moveEntities () {
    if (!scene) return
    // ceux qui sont partis libèrent la carte graphique ; on en garde quelques-uns, ils reviennent souvent
    if (shapes.size > 80) {
      const used = new Set(list.map(lookOf))
      for (const [key, shape] of shapes) if (!used.has(key)) { if (shape.mesh) gl.deleteBuffer(shape.mesh.buffer); shapes.delete(key) }
    }
    const me = list.find(e => e.me)
    if (me) target = me.at.map((c, k) => c - scene.origin[k] + (k === 1 ? 1 : 0))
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
  const VERTEX = 'attribute vec3 p;attribute vec2 t;attribute vec4 c;uniform mat4 m;uniform mat4 o;varying vec2 u;varying vec4 k;varying float h;void main(){vec4 w=o*vec4(p,1.);gl_Position=m*w;u=t;k=c;h=w.y;}'
  const FRAGMENT = 'precision mediump float;uniform sampler2D a;uniform float cut;uniform float low;varying vec2 u;varying vec4 k;varying float h;void main(){if(h>cut)discard;vec4 x=texture2D(a,u);if(x.a<low)discard;gl_FragColor=vec4(x.rgb*k.rgb,x.a*k.a);}'
  function init () {
    gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: true, powerPreference: 'low-power' })
    if (!gl) return false
    program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const s = gl.createShader(type)
      gl.shaderSource(s, source)
      gl.compileShader(s)
      gl.attachShader(program, s)
    }
    gl.linkProgram(program)
    gl.useProgram(program)
    loc = Object.fromEntries(['m', 'o', 'cut', 'low'].map(n => [n, gl.getUniformLocation(program, n)]))
    atlasTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, atlasTex)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.CULL_FACE) // une face vue de dos disparaît : on voit l'intérieur des pièces fermées
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    atlasDirty = true
    return true
  }
  function upload (old, numbers) {
    if (!gl) return null
    const mesh = old ?? { buffer: gl.createBuffer() }
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(numbers), gl.DYNAMIC_DRAW)
    mesh.count = numbers.length / 9
    return mesh
  }
  function drawMesh (mesh) {
    if (!mesh?.count) return
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer)
    for (const [name, size, offset] of [['p', 3, 0], ['t', 2, 12], ['c', 4, 20]]) {
      const a = gl.getAttribLocation(program, name)
      gl.enableVertexAttribArray(a)
      gl.vertexAttribPointer(a, size, gl.FLOAT, false, 36, offset)
    }
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count)
  }
  // projection x caméra, en colonnes
  function matrix (aspect) {
    const f = 1 / Math.tan(0.45), near = 0.1, far = 200
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw)
    const back = [sy * cp, sp, cy * cp], right = [cy, 0, -sy], up = [-sy * sp, cp, -cy * sp]
    const eye = target.map((c, i) => c + back[i] * dist)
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
    if (atlasDirty) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas); atlasDirty = false }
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
    dist = Math.max(3, Math.min(45, dist * zoom))
    redraw()
  }
  const fingers = new Map()
  canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]) }
  canvas.onpointerup = canvas.onpointercancel = e => fingers.delete(e.pointerId)
  canvas.onpointermove = e => {
    const old = fingers.get(e.pointerId)
    if (!old) return
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1], now = [e.clientX, e.clientY]
    fingers.set(e.pointerId, now)
    const gap = p => Math.max(10, Math.hypot(p[0] - other[0], p[1] - other[1]))
    if (other) move(0, 0, gap(old) / gap(now))
    else move((now[0] - old[0]) * 0.008, (now[1] - old[1]) * 0.008)
  }
  canvas.addEventListener('wheel', e => { e.preventDefault(); move(0, 0, Math.exp(e.deltaY * 0.001)) }, { passive: false })
  canvas.onkeydown = e => {
    const step = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1], '+': [0, 0, 0.85], '-': [0, 0, 1.18] }[e.key]
    if (step) { e.preventDefault(); move(...step) }
  }
  $('glReset').onclick = () => { yaw = 0.7; pitch = 0.6; dist = 16; redraw() }
  function setCut (on) {
    cut = on
    $('roof').textContent = on ? 'Afficher le plafond' : 'Masquer le plafond'
    $('roof').setAttribute('aria-pressed', on)
    redraw()
  }
  $('roof').onclick = () => setCut(!cut)
  new ResizeObserver(redraw).observe(canvas)
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); gl = null })
  canvas.addEventListener('webglcontextrestored', () => { solid = glass = null; shapes.clear(); if (init() && scene) { build(); moveEntities() } })

  const message = text => { $('glEmpty').hidden = false; $('glEmpty').textContent = text }
  function clear () {
    scene = null
    list = []
    building++
    $('labels').replaceChildren()
    $('roof').hidden = true
    gl?.clear(gl.COLOR_BUFFER_BIT)
    message(connected ? 'Chargement des blocs…' : 'La vue 3D s’affiche une fois connecté.')
  }
  clear()
  return {
    show (on) {
      if (on === shown) return
      shown = on
      if (on && !gl && !init()) return message('Ton navigateur ne gère pas WebGL, la vue 3D ne peut pas s’afficher.')
      redraw()
    },
    setConnected (on) { if (on !== connected) { connected = on; clear() } },
    setScene (s) {
      if (!gl) return
      const hadRoof = scene && scene.roof != null
      scene = s
      $('roof').hidden = s.roof == null
      if (hadRoof !== (s.roof != null)) setCut(s.roof != null) // sous un plafond, on le retire d'office
      build()
      moveEntities()
    },
    setEntities (l) { list = l; if (gl) moveEntities() }
  }
})()
