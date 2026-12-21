// Autocomplétion : l'arbre des commandes envoyé par le serveur (paquet declare_commands) donne les mots fixes,
// et dit à quels endroits le jeu demande la suite au serveur.
const GREEDY = n => n.extraNodeData?.properties === 'GREEDY_PHRASE' // un argument qui prend tout le reste de la ligne

// tree : { nodes, rootIndex }, text : la ligne jusqu'au curseur, avec son « / »
// -> start : où commence le mot en cours ; matches : mots fixes possibles ; ask : demander au serveur ; players : un pseudo est attendu
function suggest (tree, text) {
  const words = text.slice(1).split(' ')
  const last = words.pop()
  const start = text.length - last.length
  if (!tree) return { start, matches: [], ask: true, players: true }
  const children = n => (n.redirectNode != null ? tree.nodes[n.redirectNode] : n).children.map(i => tree.nodes[i])
  const isLiteral = n => n.flags.command_node_type === 1
  const next = nodes => nodes.flatMap(n => GREEDY(n) ? [n] : children(n))
  let at = [tree.nodes[tree.rootIndex]]
  for (const w of words) {
    const options = next(at)
    const exact = options.filter(n => isLiteral(n) && n.extraNodeData.name === w)
    at = exact.length ? exact : options.filter(n => !isLiteral(n))
  }
  const options = next(at)
  const args = options.filter(n => !isLiteral(n))
  return {
    start,
    matches: options.filter(isLiteral).map(n => n.extraNodeData.name).filter(n => n.toLowerCase().startsWith(last.toLowerCase())).sort(),
    ask: args.some(n => n.extraNodeData.suggestionType === 'minecraft:ask_server'),
    players: args.some(n => ['minecraft:entity', 'minecraft:game_profile'].includes(n.extraNodeData.parser))
  }
}

module.exports = { suggest }
