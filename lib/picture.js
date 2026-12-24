/** What kind of picture is this? Looks at the bytes, not at what someone says it is; no SVG. */
function pictureType(b) {
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
/** From base64: { type, bytes }, or null if it is not a picture. */
function picture(base64) {
  const bytes = Buffer.from(String(base64 ?? ''), 'base64');
  const type = pictureType(bytes);
  return type && { type, bytes };
}
module.exports = { pictureType, picture };
