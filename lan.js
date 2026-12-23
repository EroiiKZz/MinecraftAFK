const net = require('net')

// Adresses de cette machine et des réseaux privés (box, wifi) : jamais une adresse d'Internet
const local = new net.BlockList()
for (const [ip, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]]) local.addSubnet(ip, bits, 'ipv4')
for (const [ip, bits] of [['::1', 128], ['fc00::', 7], ['fe80::', 10]]) local.addSubnet(ip, bits, 'ipv6')

function isLocal (address) {
  const ip = String(address ?? '').replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '') // IPv4 vue en IPv6, zone « %eth0 »
  const version = net.isIP(ip)
  return version > 0 && local.check(ip, version === 6 ? 'ipv6' : 'ipv4')
}

module.exports = { isLocal }
