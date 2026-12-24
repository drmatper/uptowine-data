// Íconos de línea del catálogo (lienzo de 48)
const ICO = {
  vinos: '<rect x="8" y="8" width="13" height="13" rx="3"/><rect x="27" y="8" width="13" height="13" rx="3"/><rect x="8" y="27" width="13" height="13" rx="3"/><rect x="27" y="27" width="13" height="13" rx="3"/>',
  chat: '<path d="M24 7c10 0 17 7 17 16s-7 16-17 16c-3 0-6-.7-8.500-2L7 40l2.600-8C8 29.500 7 26.500 7 23 7 14 14 7 24 7z"/><path d="M17 23h.1M24 23h.1M31 23h.1" stroke-width="3.500"/>',
  queso: '<path d="M6 27 31 11c7 2 11 8 11 16z"/><path d="M6 27v11h36V27"/><circle cx="17" cy="33" r="2.500"/><circle cx="31" cy="32" r="3"/><circle cx="29" cy="20" r="2.500"/>',
  oliva: '<path d="M8 9c10 4 18 12 23 23"/><path d="M15 13c1-5 6-8 12-7-1 6-6 9-12 7z"/><path d="M20 18c-5-1-10 2-11 8 6 1 11-2 11-8z"/><ellipse cx="33" cy="37" rx="5.500" ry="7" transform="rotate(-25 33 37)"/>',
  medalla: '<circle cx="24" cy="30" r="12"/><circle cx="24" cy="30" r="7"/><path d="M17 20 11 5h9l4 9 4-9h9l-6 15"/>',
  uva: '<circle cx="15" cy="22" r="4.300"/><circle cx="24" cy="22" r="4.300"/><circle cx="33" cy="22" r="4.300"/><circle cx="19.500" cy="30" r="4.300"/><circle cx="28.500" cy="30" r="4.300"/><circle cx="24" cy="38" r="4.300"/><path d="M24 17.500V8M24 13c2-6 8-7.500 13-5.500C36 13 30 16 24 13z"/>',
  copa: '<path d="M15 6h18c1.500 10-1 19-9 19S13.500 16 15 6zM24 25v16M16 42h16M14.600 14h18.800"/>',
  flauta: '<path d="M19 5h10c1 12 0 22-5 23-5-1-6-11-5-23zM24 28v13M17 42h14M18.700 12h10.600"/><circle cx="24" cy="18" r=".8"/><circle cx="25.500" cy="22" r=".8"/>',
  barrica: '<path d="M14 8h20c5 10 5 22 0 32H14c-5-10-5-22 0-32zM11 17h26M11 31h26M20.500 8c-2.500 10-2.500 22 0 32M27.500 8c2.500 10 2.500 22 0 32"/>',
  burbujas: '<circle cx="17" cy="33" r="7"/><circle cx="32" cy="26" r="5"/><circle cx="20" cy="17" r="4"/><circle cx="31" cy="11" r="2.800"/><circle cx="34" cy="38" r="2.400"/><path d="M13.500 32a3.600 3.600 0 0 1 2.800-2.800M29.500 25a2.500 2.500 0 0 1 2-1.600"/>',
  termo: '<path d="M19.500 28V10.500a4.500 4.500 0 0 1 9 0V28a8.500 8.500 0 1 1-9 0zM24 31V17M34 12h5M34 18h3M34 24h5"/><circle cx="24" cy="35" r="3.500"/>',
  valle: '<path d="M4 38l13-21 7.500 12 5-8L44 38zM12.800 23.800l4.200 3 3.600-3.800"/><circle cx="35" cy="11" r="4.500"/>',
  ojo: '<path d="M4 24c9-13 31-13 40 0-9 13-31 13-40 0z"/><circle cx="24" cy="24" r="6.500"/><path d="M21 23a3.200 3.200 0 0 1 2.600-2.500"/>',
  flor: '<circle cx="24" cy="24" r="4"/><path d="M24 20c-6-5-4-14 0-14s6 9 0 14zM27.500 22c1-8 10-10 12-6.500S34.500 24.500 27.500 22zM27.500 26c7-2.500 14 3 12 6.500S28.500 34 27.500 26zM24 28c6 5 4 14 0 14s-6-9 0-14zM20.500 26c-1 8-10 10-12 6.500S13.500 23.500 20.500 26zM20.500 22c-7 2.500-14-3-12-6.500S19.500 14 20.500 22z"/>',
  boca: '<path d="M4 23c6-5 10-9 14.500-9 2.500 0 4 1.800 5.500 1.800s3-1.800 5.500-1.800C34 14 38 18 44 23c-6 8-12 12-20 12S10 31 4 23zM4 23c8 1.500 13-.5 20 .5 7-1 12 1 20-.5"/>',
  mesa: '<path d="M12 6v11a5 5 0 0 0 10 0V6M17 6v36M32 42V6c6 4 7 13 6 20h-6"/>',
  corcho: '<rect x="9" y="5" width="30" height="6.500" rx="3.250"/><path d="M24 11.500V17c0 2-7 2-7 5s14 0 14 3-14 1-14 4.500 13 0 13 3-12 1-12 4 9 .5 7.500 3L24 43.500"/>',
  bolsa: '<path d="M11 15h26l3 27H8zM17 20v-6a7 7 0 0 1 14 0v6"/>',
  botella: '<path d="M20.500 5h7v11c0 4 6 5 6 11v16h-19V27c0-6 6-7 6-11zM20.500 10h7M14.500 28h19M14.500 37h19"/>',
  carne: '<path d="M7 28C4 17 15 7 27 8c10 1 16 8 13 15-2 5-7 5-10 8-4 4-7 9-13 8-5-1-9-5-10-11z"/><circle cx="29" cy="18" r="4"/><path d="M14 27c0-5 3-9 8-11"/>',
  ave: '<path d="M28 7c9-2 15 6 12 14-2 7-10 9-17 8l-9 9c1 3-3 5-5 2-3-2-1-6 2-5l9-9c-1-8 1-17 8-19zM33 13c2 1 3 3 2.500 5.500"/>',
  pez: '<path d="M4 24c9-12 23-13 31-2l8-7v18l-8-7C27 37 13 36 4 24zM21 16c4 5 4 11 0 16M28 21h2M28 26h2"/><circle cx="13" cy="22" r="1"/>',
  concha: '<path d="M24 41C11 36 5 26 7 17c4-6 10-9 17-9s13 3 17 9c2 9-4 19-17 24zM24 41V8M24 41L13.500 11.500M24 41L34.500 11.500M19 42h10"/>',
  pizza: '<path d="M6 14c12-7 24-7 36 0L24 43zM9 19.500c10-5 20-5 30 0"/><circle cx="20" cy="24" r="2.500"/><circle cx="29" cy="25" r="2.500"/><circle cx="24" cy="33" r="2"/>',
  empanada: '<path d="M5 32C5 19 13 11 24 11s19 8 19 21c-1.500 4-5 4-6.300 0-1.300 4-5 4-6.300 0-1.300 4-5.100 4-6.400 0-1.300 4-5.100 4-6.400 0-1.300 4-5 4-6.300 0-1.300 4-4.800 4-6.300 0zM17 20l4-2M26 18l5 2"/>',
  hoja: '<path d="M10 37C7 19 19 7 41 7c1 22-11 34-31 30zM6 42L29 19M18 31V21M23 26h10"/>',
  choclo: '<path d="M24 5c7 7 8 21 0 36-8-15-7-29 0-36zM24 42c-8 0-14-6-14-15 6 0 10 5 14 15zM24 42c8 0 14-6 14-15-6 0-10 5-14 15zM24 7v21M19.500 14h9M18.800 20h10.400"/>'
};
const ico = (n, c = '') => `<svg class="ico ${c}" viewBox="0 0 48 48" aria-hidden="true">${ICO[n]}</svg>`;
const plato = t => { const k = t.toLowerCase(); return [['pasta', 'mesa'], ['pollo', 'ave'], ['aperitivo', 'flauta'], ['queso', 'queso'], ['brie', 'queso'], ['mediterr', 'oliva'], ['sushi', 'pez'], ['pizza', 'pizza'], ['empanad', 'empanada'], ['choclo', 'choclo'], ['jamón', 'ave'], ['charcut', 'ave'], ['chilena', 'empanada'], ['carnes blancas', 'ave'], ['ceviche', 'pez'], ['pescado', 'pez'], ['ostra', 'concha'], ['macha', 'concha'], ['marisco', 'concha'], ['loco', 'concha'], ['verdura', 'hoja'], ['berenjena', 'hoja']].find(x => k.includes(x[0]))?.[1] || 'carne'; };
const platos = v => v.maridaje ? (v.maridaje.includes(';') ? v.maridaje.split('; ') : v.maridaje.replace(/\.$/, '').split(/, | y (?=[a-z]+ (?:de|a) |locos|pescados|carnes)/)).map(x => x[0].toUpperCase() + x.slice(1)) : [];

// c1,c2 fondo; c3 disco; ct texto; ce cursiva del título; cc categoría; ac acento
const PAL = {
 "malatesta": {
  "c1": "#f7eae6",
  "c2": "#deac9c",
  "c3": "#fbf6f4",
  "ct": "#2b1007",
  "ce": "#a03b1b",
  "ac": "#b5431f"
 },
 "dichosac": {
  "c1": "#0b0902",
  "c2": "#2e2209",
  "c3": "#97701f",
  "ct": "#f2e6c8",
  "ce": "#e2c88f",
  "ac": "#8f6a1d"
 },
 "dichosam": {
  "c1": "#f2ede5",
  "c2": "#ccb698",
  "c3": "#f9f7f3",
  "ct": "#211605",
  "ce": "#825513",
  "ac": "#8a5a14"
 },
 "revoltosac": {
  "c1": "#f8e8e8",
  "c2": "#e3a1a1",
  "c3": "#fcf4f4",
  "ct": "#2e0a0a",
  "ce": "#aa2525",
  "ac": "#c02a2a"
 },
 "revoltosas": {
  "c1": "#f4e8e6",
  "c2": "#d3a39b",
  "c3": "#faf5f4",
  "ct": "#250b07",
  "ce": "#9a2f1c",
  "ac": "#9a2f1c"
 },
 "revoltosan": {
  "c1": "#f2e7e9",
  "c2": "#cc9fa7",
  "c3": "#f9f4f5",
  "ct": "#21090d",
  "ce": "#8a2436",
  "ac": "#8a2436"
 }
};
