// Historique du chat : gardé sur disque avec ses couleurs, relu au démarrage du site.
// chat.jsonl : une ligne JSON par message, { n: numéro, time, html, alert, head }, mots de passe déjà masqués par server.js
const fs = require('fs')
const path = require('path')
const KEEP = 5000 // messages gardés ; les plus anciens restent dans logs/ et dans la recherche

function openChat (file, { keep = KEEP, seed = () => [] } = {}) {
  let lines = []
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      try { lines.push(JSON.parse(line)) } catch {} // ligne coupée par un arrêt brutal
    }
  } else lines = seed(keep)
  lines = lines.slice(-keep)
  lines.forEach((l, i) => { l.n = i })
  let next = lines.length, written = 0
  const rewrite = () => {
    fs.writeFileSync(file + '.tmp', lines.map(l => JSON.stringify(l) + '\n').join(''), { mode: 0o600 })
    fs.renameSync(file + '.tmp', file)
    written = lines.length
  }
  rewrite()
  return {
    add (line) {
      line = { n: next++, ...line }
      lines.push(line)
      if (lines.length > keep) lines.shift()
      if (++written > keep * 2) rewrite() // site ouvert des semaines
      else fs.appendFileSync(file, JSON.stringify(line) + '\n')
      return line
    },
    last: count => lines.slice(-count),
    before: (n, count) => lines.filter(l => l.n < n).slice(-count)
  }
}

// Premier lancement avec cet historique : on repart des logs texte (sans couleurs)
function fromLogs (dir, toHTML) {
  return keep => {
    let out = []
    const files = fs.readdirSync(dir).filter(f => /^\d{4}-\d\d-\d\d\.log$/.test(f)).sort().reverse()
    for (const f of files) {
      if (out.length >= keep) break
      const day = []
      for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
        const m = line.match(/^\[(\d\d:\d\d:\d\d)\] (?:\{.+?\} )?(\[!\] )?(.*)$/)
        if (!m || m[3].startsWith('[envoyé] ')) continue
        day.push({ time: new Date(`${f.slice(0, 10)}T${m[1]}`).getTime(), html: toHTML(m[3]), alert: !!m[2], head: null })
      }
      out = day.concat(out)
    }
    return out
  }
}

module.exports = { openChat, fromLogs }
