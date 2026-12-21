// Java écrit les chaînes NBT en « UTF-8 modifié » : un caractère hors du plan de base (emoji, icône de pack)
// y devient deux demi-caractères de 3 octets, que Node décode en « ������ ».
// À charger avant mineflayer : les chaînes NBT (longueur sur 2 octets) sont alors décodées à la manière de Java.
function decode (buf, start, end) {
  const s = buf.toString('utf8', start, end)
  if (!s.includes('\uFFFD')) return s
  let out = ''
  for (let i = start; i < end;) {
    const a = buf[i]
    if (a < 0x80) { out += String.fromCharCode(a); i++ } else if ((a & 0xE0) === 0xC0) {
      out += String.fromCharCode(((a & 0x1F) << 6) | (buf[i + 1] & 0x3F)); i += 2
    } else if ((a & 0xF0) === 0xE0) {
      out += String.fromCharCode(((a & 0x0F) << 12) | ((buf[i + 1] & 0x3F) << 6) | (buf[i + 2] & 0x3F)); i += 3
    } else { // UTF-8 standard sur 4 octets (pas Java, mais toléré)
      out += String.fromCodePoint(((a & 0x07) << 18) | ((buf[i + 1] & 0x3F) << 12) | ((buf[i + 2] & 0x3F) << 6) | (buf[i + 3] & 0x3F)); i += 4
    }
  }
  return out
}
globalThis.__javaUtf8 = decode

const read = require('protodef/src/datatypes/compiler-utils').Read
const original = read.pstring[1]
read.pstring[1] = (compiler, string) => {
  const code = original(compiler, string)
  return string.countType === 'u16' ? code.replace('buffer.toString("utf8", offset, offset + count)', 'globalThis.__javaUtf8(buffer, offset, offset + count)') : code
}

module.exports = decode
