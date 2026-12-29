export const GROUPS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0–9', 'Other'];

// Letters that Unicode does not break down into a base letter plus an accent.
const SPECIAL = { Æ: 'AE', Œ: 'OE', Ø: 'O', Ł: 'L', Đ: 'D', Ð: 'D', Þ: 'TH' };

/** The title as it is sorted: no accents, opening punctuation or leading "The". */
export function sortKey(title) {
  const plain = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[ÆŒØŁĐÐÞ]/g, (c) => SPECIAL[c])
    .replace(/^[^\p{L}\p{N}]+/u, '');
  return plain.replace(/^THE\s+[^\p{L}\p{N}]*(?=[\p{L}\p{N}])/u, '');
}

export function groupOf(title) {
  const first = sortKey(title)[0] ?? '';
  if (/[A-Z]/.test(first)) return first;
  if (/[0-9]/.test(first)) return '0–9';
  return 'Other';
}

/** Map of group name to sorted albums, in A to Z order. Empty groups are kept. */
export function groupAlbums(albums) {
  const groups = new Map(GROUPS.map((name) => [name, []]));
  for (const album of albums) groups.get(groupOf(album.name)).push(album);
  const { compare } = new Intl.Collator('en', { numeric: true });
  for (const list of groups.values()) {
    list.sort((a, b) => compare(sortKey(a.name), sortKey(b.name)) || compare(a.artists, b.artists));
  }
  return groups;
}
