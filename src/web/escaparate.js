// Original cut-paper prints. Input only selects a plate. No catalog text enters SVG or CSS.
const repeat = (n, paint) => Array.from({length:n}, (_, i) => paint(i)).join("");
const star = (x,y,s,c) => `<path transform="translate(${x} ${y}) scale(${s})" fill="${c}" d="M0-40Q3-3 35 0Q3 3 0 40Q-3 3-35 0Q-3-3 0-40"/>`;
const flower = (x,y,r,c,eye) => `<g transform="translate(${x} ${y}) scale(${r})" fill="${c}">
${repeat(10,i=>`<ellipse cy="-41" rx="18" ry="33" transform="rotate(${i*36})"/>`)}
<circle r="25" fill="${eye}"/></g>`;
const cream="#fff1cf", ink="#192932";
function shopFacade(sky = "#ffb99d", ground = "#146357", awning = "") {
  return `<rect width="600" height="440" fill="${sky}"/>
    <circle cx="313" cy="215" r="202" fill="#ffdf80"/>
    <path d="M0 339L600 310V440H0Z" fill="${ground}"/>
    <ellipse cx="298" cy="382" rx="245" ry="32" fill="#0c413e"/>
    <path d="M121 103H490V384H121Z" fill="${cream}"/>
    <path d="M147 200H340V339H147ZM365 200H466V384H365Z" fill="#164b54"/>
    <path d="M379 214H452V310H379Z" fill="#78cabb"/>
    <path d="M147 200H340V216H147Z" fill="#102e3c"/>
    <path d="M407 220L388 246M430 222L390 274" stroke="${cream}" stroke-width="6"/>
    <circle cx="381" cy="333" r="6" fill="#f4c33c"/>
    <path d="M114 346H355" stroke="#f45b38" stroke-width="13"/>
    ${repeat(4,i=>`<path d="M${157+i*44} 330v-${39+i%2*19}h37V330Z" fill="${["#fe7252","#ffd565","#6cb9a8","#ff94af"][i]}"/>`)}
    ${awning || repeat(8,i=>`<path d="M${121+i*46} 72h46L${143+i*54} 158a27 27 0 0 1-54 0Z" fill="${i%2?"#fff5dd":"#e34b32"}"/>`)}
    ${flower(510,289,.55,"#ff7564",cream)}${star(71,250,.88,cream)}${star(533,80,1.25,cream)}`;
}
const plates = {
  shop: shopFacade(),
  coffee: `<rect width="600" height="440" fill="#ffa58b"/>
    <circle cx="315" cy="205" r="179" fill="#ffdb73"/>
    <path fill="#f65c33" d="M0 242Q240 191 600 297V440H0Z"/>
    <path fill="#c23029" d="M0 356L600 285V440H0Z"/>
    <g transform="rotate(-9 300 320)">
    <ellipse cx="312" cy="334" rx="205" ry="50" fill="#852531"/>
    <ellipse cx="290" cy="311" rx="202" ry="54" fill="${cream}"/>
    <ellipse cx="289" cy="310" rx="161" ry="37" fill="#fa9360"/>
    <path d="M397 195C539 126 515 284 387 271" fill="none" stroke="#083e41" stroke-width="36"/>
    <path d="M399 185C534 121 504 272 383 261" fill="none" stroke="#30958b" stroke-width="17"/>
    <path d="M140 166C142 360 430 397 434 166Z" fill="#075353"/>
    <path d="M147 165C168 313 339 356 370 179Z" fill="#16877c"/>
    ${repeat(6,i=>`<path d="M${161+i*34} 178q8 89 63 109" stroke="#094847" stroke-width="8" fill="none"/>`)}
    <ellipse cx="287" cy="163" rx="147" ry="48" fill="${cream}"/>
    <ellipse cx="287" cy="168" rx="132" ry="37" fill="#522123"/>
    <ellipse cx="286" cy="174" rx="115" ry="29" fill="#ca6837"/>
    <path d="M215 176Q248 149 287 173Q339 148 361 173Q349 196 287 197Q228 193 215 176" fill="${cream}"/>
    <path d="M267 133Q219 92 274 73T281 14M319 123Q284 93 331 68" stroke="${cream}" stroke-width="11" stroke-linecap="round" fill="none"/></g>
    ${star(105,100,1.1,cream)}${star(480,82,.76,cream)}${flower(489,343,.88,"#ffcf54","#8d2424")}${flower(94,359,.54,"#ff9f8a",ink)}`,
  garden: `<rect width="600" height="440" fill="#ffd4e0"/>
    <path fill="#ffac69" d="M90 440V221a210 210 0 01420 0V440Z"/>
    <path d="M0 342H600V440H0Z" fill="#135849"/>
    <ellipse cx="323" cy="395" rx="147" ry="17" fill="#082f35"/>
    <g fill="#085542"><path d="M303 281Q58 249 75 126Q219 146 303 281M305 270Q449 78 538 130Q500 243 305 270M280 238Q200 68 219 22Q310 72 280 238"/></g>
    <path d="M300 306L163 142M304 279L389 98M303 293L474 192" stroke="#123a2f" stroke-width="10"/>
    ${flower(153,145,1.13,"#f24929",ink)}${flower(373,110,1.34,"#fff3cb","#f44218")}${flower(461,212,.77,"#ffd338",ink)}${flower(265,189,.9,"#ed4974","#ffd441")}
    <path d="M208 235H395L366 279Q431 324 361 394H239Q173 324 238 279Z" fill="#3035a7"/>
    <path d="M225 263H380M228 298H375M211 334H390M223 369H379" stroke="#87ccff" stroke-width="13"/>
    ${star(64,278,.8,cream)}${star(492,61,.7,cream)}`,
  orbit: `<rect width="600" height="440" fill="#252358"/>
    <path fill="#6250dd" d="M0 0H360L0 370ZM600 120L260 440H600Z"/>
    <g transform="rotate(-24 300 220)">
    <circle cx="300" cy="222" r="191" fill="#101328"/>
    ${repeat(14,i=>`<circle cx="300" cy="222" r="${86+i*7.1}" stroke="#7770ac" opacity=".58" fill="none"/>`)}
    <path d="M300 222L222 54Q281 20 337 42ZM300 222L381 390Q321 410 271 407Z" fill="#b1aaff" opacity=".3"/>
    <circle cx="300" cy="222" r="76" fill="#dafa63"/><circle cx="300" cy="222" r="9" fill="#101328"/>
    <path d="M88 137C-49 227 151 254 300 254S681 211 506 139" stroke="#ff8469" stroke-width="18" fill="none"/></g>
    ${star(121,81,1.18,cream)}${star(487,344,1.3,"#dcff6a")}${star(550,257,.61,cream)}`,
  tacos: `<rect width="600" height="440" fill="#ffb53d"/>
    ${repeat(10,i=>`<path d="M${i*80-200} 0l300 440" stroke="#ff8432" stroke-width="34"/>`)}
    <ellipse cx="307" cy="251" rx="252" ry="163" fill="#a13b24"/>
    <ellipse cx="300" cy="227" rx="253" ry="168" fill="#fff2cb"/>
    <ellipse cx="300" cy="227" rx="229" ry="148" fill="none" stroke="#184991" stroke-width="9" stroke-dasharray="18 8"/>
    ${repeat(2,i=>`<g transform="translate(${i?166:113} ${i?319:224}) rotate(-10)">
    <path d="M0 0Q126-233 306-30L310 10Z" fill="#ce6123"/>
    ${repeat(19,j=>`<rect x="${j*14+12}" y="${-53-31*Math.sin(j/6)-j%4*7}" width="36" height="52" rx="14" fill="${["#803321","#218345","#dd4223","#992441","#fff4d9"][j%5]}"/>`)}
    <path d="M0 0Q118-133 305-38Q340 13 290 28Q157 64 0 0" fill="#ffd761"/>
    ${repeat(8,j=>`<circle cx="${50+32*j}" cy="${-11-22*Math.sin(j/3)+j%3*8}" r="5" fill="#dc8030"/>`)}</g>`)}
    <path d="M388 96a71 71 0 00135 44Z" fill="#d4ed58" stroke="#185c39" stroke-width="10"/>
    ${star(81,95,1,cream)}${star(489,367,1.2,cream)}`
};
export function printKey(theme, subject="") {
  if (/tacos?|taquer[ií]a|pastor|suadero/i.test(subject)) return "tacos";
  if (/caf[eé]|panader|reposter|chocolate|bebida|concha/i.test(subject)) return "coffee";
  if (/flor|plantas|jacaranda|jard[ií]n/i.test(subject)) return "garden";
  if (/vinilo|discos|m[uú]sica|lado b/i.test(subject)) return "orbit";
  return theme === "technical-dark" || theme === "dark" ? "orbit" : theme === "editorial-luxury" ? "coffee" : "shop";
}
export const MARKET_COVER_ART = Object.freeze({
  "mercado-local": "Tienda local",
  "mercado-futurista": "Tienda futurista",
  "mercado-moderna": "Tienda moderna",
  "mercado-antigua": "Tienda antigua",
  "mercado-clasica": "Tienda clásica",
});
export const STYLE_COVER_ART = "fachada-del-estilo";
export const COVER_ART = Object.freeze({
  ...MARKET_COVER_ART,
  [STYLE_COVER_ART]: "Fachada del estilo",
  shop: "Local", coffee: "Café", garden: "Flores", tacos: "Tacos", orbit: "Discos",
});
const marketFacades = {
  "mercado-local": () => printSvg(plates.shop),
  "mercado-futurista": () => marketVariant("#30345b", "#66d6c4", "#795888",
    "M93 168Q107 77 226 69H402Q491 69 526 154L496 184H114Z"),
  "mercado-moderna": () => marketVariant("#f2b79c", "#c77a4d", "#24695d",
    "M100 108H514V180H100Z"),
  "mercado-antigua": () => marketVariant("#edb98b", "#b95b47", "#64775d",
    "M93 177v-35h83q29 0 50-35q29-49 79-49q50 0 79 49q21 35 49 35h77v35Z"),
  "mercado-clasica": () => marketVariant("#f6b5a0", "#2c6382", "#386c57",
    "M86 145L301 62L516 145V174H86Z"),
};

function marketVariant(sky, roof, ground, roofShape) {
  const awning = '<path d="' + roofShape + '" fill="' + roof + '"/>' +
    '<path d="M130 175H477" stroke="#fff1cf" stroke-width="8" stroke-linecap="round"/>';
  return printSvg(shopFacade(sky, ground, awning));
}

export function marketCoverUrl(choice) {
  return Object.hasOwn(marketFacades, choice)
    ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(marketFacades[choice]())
    : "";
}
function printSvg(art) {
  return '<svg class="local-print" aria-hidden="true" focusable="false" viewBox="0 0 600 440" xmlns="http://www.w3.org/2000/svg">' + art + "</svg>";
}

export function paperPrint(theme, subject="", choice="") {
  if (choice === STYLE_COVER_ART) return styleStorefrontPrint(theme);
  const cover = marketCoverUrl(choice);
  if (cover) return `<img class="local-print" src="${cover}" alt="">`;
  const key = typeof choice === "string" && Object.hasOwn(COVER_ART, choice) ? choice : printKey(theme,subject);
  return printSvg(plates[key]);
}

// Tarjetas del selector de estilos. Comparten la fachada del mercado; las
// variantes no cambian las ilustraciones de las tiendas ya guardadas.
const STYLE_SHOP_PALETTES = {
  "editorial-luxury": {
    "#ffb99d": "#efb780", "#ffdf80": "#ffe1a4", "#146357": "#855342",
    "#0c413e": "#5b3630", "#fff1cf": "#ffedc7", "#164b54": "#326760",
    "#78cabb": "#9dd1b4", "#102e3c": "#204641", "#f4c33c": "#c9893f",
    "#f45b38": "#b8573a", "#e34b32": "#ad5339", "#fff5dd": "#ffe1aa",
    "#fe7252": "#ef8256", "#ffd565": "#ebba63", "#6cb9a8": "#8fbb87",
    "#ff94af": "#eeb694", "#ff7564": "#e58c52",
  },
  "technical-dark": {
    "#ffb99d": "#282b4b", "#ffdf80": "#eac275", "#146357": "#184649",
    "#0c413e": "#102b34", "#fff1cf": "#d7d9cb", "#164b54": "#173c4e",
    "#78cabb": "#64b6a7", "#102e3c": "#1c2542", "#f4c33c": "#f8c567",
    "#f45b38": "#efa25d", "#e34b32": "#225685", "#fff5dd": "#f4e6bf",
    "#fe7252": "#f88066", "#ffd565": "#ffcb65", "#6cb9a8": "#72bdad",
    "#ff94af": "#e298ac", "#ff7564": "#dc7c91",
  },
};

export function styleStorefrontPrint(style) {
  const palette = Object.hasOwn(STYLE_SHOP_PALETTES, style) ? STYLE_SHOP_PALETTES[style] : null;
  if (!palette) return paperPrint("clean-commerce", "", "shop");
  const facade = plates.shop.replace(/#[0-9a-f]{6}/g, (color) => palette[color] ?? color);
  // Azulejos en la parte baja del mostrador.
  const tile = style === "technical-dark" ? "#225685" : "#326760";
  const tiles = repeat(8, (i) => `<path d="M${151 + i * 23} 364l6-6 6 6-6 6Z" fill="${tile}"/>`);
  return printSvg(facade + tiles);
}

// Shared by the Modo Fácil iframe and the server-side Studio compiler.
export function storefrontCss(theme) {
  const dark = theme === "technical-dark" || theme === "dark";
  const craft = theme === "editorial-luxury";
  return `
.local-print{width:100%;height:auto;display:block}
[data-shop-hero]>figure:not(.print-cover){align-self:stretch}
[data-shop-hero]>figure img{height:100%;object-fit:cover}
:is(.hero,.ism-hero)[data-shop-hero]{display:grid;grid-template-columns:${craft?"1fr 1.07fr":"1.1fr 1fr"};align-items:center;overflow:hidden;gap:0;padding:0;border:none;border-radius:${dark?"0":"22px"};background:${craft?"#fff0d6":dark?"#191933":"#e4f1e9"};color:${dark?"#fff":"#143932"}}
[data-shop-hero]>figure{margin:0;min-width:0;align-self:center;overflow:hidden}
:is(.hero,.ism-hero)[data-shop-hero]>div:first-child{min-width:0;padding:clamp(24px,4vw,62px);overflow-wrap:anywhere}
:is(.hero,.ism-hero)[data-shop-hero] h1{font-family:${craft?"Georgia,serif":"system-ui,sans-serif"};font-weight:${craft?600:850};color:inherit;font-size:clamp(2rem,5.4vw,5.4rem);letter-spacing:-.055em;line-height:1.01;text-wrap:balance;margin:0 0 .33em}
:is(.hero,.ism-hero)[data-shop-hero] :is(.ism-eyebrow,.ism-lead,.lead,.btn-ghost,.ism-btn-ghost){color:inherit}
:is(.hero,.ism-hero)[data-shop-hero] :is(.btn-ghost,.ism-btn-ghost){background:transparent;border-color:currentColor}
:is(.hero,.ism-hero)[data-shop-hero] :is(.lead,.ism-lead){max-width:37ch;margin-bottom:1.45em}
:is(.card,.ism-card):has(.menu-index){border-radius:0;border:none;border-top:2px solid currentColor;background:transparent;box-shadow:none}
:is(.card-media,.ism-card-media):has(.menu-index){aspect-ratio:auto;background:none;padding:14px 14px 0}
.menu-index{font:italic 2.25rem Georgia,serif;letter-spacing:-.05em;line-height:1}
:is(.card,.ism-card) h3,.ism-brand,.brand,.ism-card-body,.card-body{overflow-wrap:anywhere;min-width:0}
@media(min-width:780px){
.ism-page:has([data-shop-hero]) .ism-grid:has(>.ism-card:nth-child(2):last-child){grid-template-columns:repeat(min(2, var(--ism-grid-cols, 3)), minmax(0,1fr))}
}
${craft?`
[data-shop-hero]>figure{border-radius:50% 50% 8px 8px;margin:6% 7% 0;align-self:end}
:is(.card,.ism-card):has(.menu-index){display:grid;grid-template-columns:auto 1fr}
:is(.grid,.ism-grid):has(.menu-index){grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr))}
`:dark?`
:is(.hero,.ism-hero)[data-shop-hero] h1{text-transform:uppercase}
[data-shop-hero]>figure{order:-1}
.menu-index{font:700 1.4rem monospace;letter-spacing:0}
`:`
[data-shop-hero]>figure{border-radius:50% 0 0 50%}
:is(.hero,.ism-hero)[data-shop-hero] h1{font-weight:760}
`}
@media(max-width:700px){
:is(.hero,.ism-hero)[data-shop-hero]{grid-template-columns:minmax(0,1fr)}
[data-shop-hero]>figure{order:-1;margin:0;border-radius:0}
.print-cover .local-print{width:100%;height:auto;margin:-4% 0}
:is(.hero,.ism-hero)[data-shop-hero]>div:first-child{padding:22px}
:is(.hero,.ism-hero)[data-shop-hero] h1{font-size:clamp(2rem,9vw,3.5rem)}
}
`;
}
