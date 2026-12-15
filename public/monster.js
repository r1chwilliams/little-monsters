/* Draws a unique cartoon monster from a colour and a seed string. Used when an item has no photo. */
(function () {
  const INK = '#2b1b4a';
  function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const f = v => Math.max(0, Math.min(255, Math.round(v + amt * (amt < 0 ? v : 255 - v))));
    return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(f).map(v => v.toString(16).padStart(2, '0')).join('');
  }
  window.monsterSVG = function (color, seed) {
    const h = hash(seed), eyes = 1 + (h % 3), body = (h >> 3) % 3, mouth = (h >> 5) % 3, horn = (h >> 7) % 3;
    const dark = shade(color, -0.18), light = shade(color, 0.45);
    const bodies = [
      'M30 150 C20 90 50 40 100 40 C150 40 180 90 170 150 C168 175 150 182 100 182 C50 182 32 175 30 150Z',
      'M25 160 C25 70 60 35 100 35 C140 35 175 70 175 160 L150 172 L125 160 L100 175 L75 160 L50 172Z',
      'M40 170 C10 110 35 45 100 45 C165 45 190 110 160 170 C140 185 60 185 40 170Z'];
    let s = `<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true" stroke="${INK}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">`;
    if (horn === 0) s += `<path d="M62 55 L52 18 L85 42Z M138 55 L148 18 L115 42Z" fill="${light}"/>`;
    if (horn === 1) s += `<path d="M100 42 L100 14" fill="none"/><circle cx="100" cy="12" r="9" fill="#ffd23f"/>`;
    if (horn === 2) s += `<path d="M70 48 Q58 20 44 22 M130 48 Q142 20 156 22" fill="none"/><circle cx="44" cy="22" r="7" fill="#ffd23f"/><circle cx="156" cy="22" r="7" fill="#ffd23f"/>`;
    s += `<path d="${bodies[body]}" fill="${color}"/>`;
    s += `<circle cx="65" cy="140" r="9" fill="${dark}" stroke="none"/><circle cx="140" cy="125" r="6" fill="${dark}" stroke="none"/><circle cx="120" cy="155" r="5" fill="${dark}" stroke="none"/>`;
    const ex = eyes === 1 ? [100] : eyes === 2 ? [74, 126] : [58, 100, 142];
    const er = eyes === 1 ? 26 : eyes === 2 ? 18 : 14, ey = eyes === 3 ? 92 : 90;
    for (const x of ex) s += `<circle cx="${x}" cy="${ey}" r="${er}" fill="#fff"/><circle cx="${x + 3}" cy="${ey + 2}" r="${er * 0.45}" fill="${INK}" stroke="none"/><circle cx="${x + 6}" cy="${ey - 3}" r="${er * 0.14}" fill="#fff" stroke="none"/>`;
    if (mouth === 0) s += `<path d="M70 130 Q100 160 130 130Z" fill="#ff5fa2"/>`;
    if (mouth === 1) s += `<path d="M72 132 Q100 156 128 132" fill="none"/><path d="M86 143 L86 154 M114 143 L114 154" stroke-width="4"/>`;
    if (mouth === 2) s += `<path d="M68 128 L132 128 Q132 160 100 160 Q68 160 68 128Z" fill="#fff"/><path d="M84 128 L84 142 M100 128 L100 146 M116 128 L116 142" stroke-width="3"/>`;
    return s + '</svg>';
  };
})();
