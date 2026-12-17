import { useEffect, useId, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { CINTA, Icon } from './lib';
import './chispin-marca.css';
import './festejo-eros.css';

const DURACION = 5600;
const TINTAS = {
  oro: ['#fff9ae', 'var(--formas-yellow)', '#ec781f'],
  piel: ['#ffe7b3', '#ffb578', 'var(--formas-coral)'],
  pelo: ['var(--formas-blurple)', '#241a97', '#110950'],
  seda: ['#fff', '#edefff', '#a592ff'],
  pluma: ['#fff9ec', '#fff', '#bcb5ff'],
  corazon: ['#ffa482', '#ff4168', 'var(--formas-magenta)'],
  cinta: ['var(--formas-cyan)', 'var(--formas-azure)', 'var(--color-brand)'],
};
type Tinta = keyof typeof TINTAS;
type Pintar = (tinta: Tinta) => string;
const destello = 'M0-11Q1-1 9 0Q1 1 0 11Q-1 1-9 0Q-1-1 0-11Z';
const corazon = 'M0 28C-8 20-34 7-34-11C-34-29-12-36 0-21C12-36 34-29 34-11C34 7 8 20 0 28Z';

function Alas({ pintar }: { pintar: Pintar }) {
  return <g stroke="#7361d5" strokeWidth="2">
    <g className="eros-ala-lejana">
      <path fill={pintar('seda')} d="M187 173Q99 156 91 16Q119 50 157 67Q184 84 187 173Z" />
      <path fill="none" d="M99 57Q117 80 140 83M107 87L142 104" />
    </g>
    <g className="eros-ala">
      <path fill={pintar('pluma')} d="M179 184C165 123 135 106 95 94Q49 81 27 46Q20 86 52 112Q37 108 25 99Q29 133 62 146Q45 146 35 141Q47 170 80 173Q68 179 55 178Q74 196 103 193Q98 200 88 204Q136 213 179 184Z" />
      <path stroke="#aaa0ef" fill="none" d="M51 111Q72 128 103 130M59 145Q84 157 107 155M79 173Q98 174 117 168M101 193L130 180" />
      <path fill={pintar('seda')} d="M172 178Q159 128 111 119Q86 114 69 102Q75 125 98 137L79 133Q84 150 109 155L88 158Q104 176 130 172L113 182Q139 193 172 178Z" />
      <path fill="none" stroke="#fff" strokeWidth="6" d="M159 171Q152 144 124 137Q111 134 115 146Q118 155 129 152" />
    </g>
  </g>;
}

function Rostro({ pintar }: { pintar: Pintar }) {
  const pelo = pintar('pelo'), oro = pintar('oro');
  return <g className="eros-cabeza" stroke="#21105e" strokeWidth="3">
    <path fill={pelo} d="M185 146Q159 162 147 143Q119 142 127 116Q100 97 120 78Q106 47 138 43Q140 13 171 23Q188-4 215 15Q243 2 253 25C281 19 293 54 273 68Q288 88 267 100Z" />
    <path fill={pintar('piel')} d="M183 147L184 171Q198 186 212 158L210 142Z" />
    <path fill={pintar('piel')} d="M161 74C183 41 227 38 257 65Q273 82 270 108C284 143 240 164 200 155Q173 150 164 131C137 142 126 102 155 104Z" />
    <path d="M149 116Q157 111 160 123M226 119Q235 123 227 125" fill="none" stroke="#cb5e44" />
    <g fill="#ff7768" stroke="none">
      <ellipse cx="187" cy="126" rx="14" ry="7" /><ellipse cx="258" cy="121" rx="11" ry="6" />
      <path d="M181 125h1m6 1h1m65-5h1m5-1h1" stroke="#ffca99" />
    </g>
    <path d="M214 134Q225 138 239 131Q236 144 227 144Q220 145 214 134Z" fill="#942453" />
    <path d="M219 136L235 134Q228 140 219 136Z" fill="white" stroke="none" />
    <path d="M182 90Q191 82 202 86M238 82Q247 76 255 82" strokeWidth="5" fill="none" />
    {[199, 246].map((x, i) => <g key={x} transform={`translate(${x} ${i ? 102 : 106})`}>
      <g className={i ? 'eros-ojo' : 'eros-ojo eros-guino'}>
        <ellipse rx="12" ry="15" fill="white" />
        <g className="eros-mirada" stroke="none">
          <ellipse cx="4" cy="1" rx="9" ry="12" fill="#180e59" />
          <path d="M1 9Q7 11 10 5" fill="none" stroke="var(--formas-azure)" />
          <circle cx="6" cy="-4" r="4" fill="white" />
          <circle cx="1" cy="2" r="1.8" fill="white" />
        </g>
      </g>
      {!i && <path className="eros-parpado" d="M-11 3Q0-6 11 3" strokeWidth="5" fill="none" />}
    </g>)}
    <path fill={pelo} d="M147 104C115 102 117 69 140 68C134 35 174 32 183 47C191 16 225 14 240 32C267 16 287 51 268 70Q249 86 234 62C227 91 187 92 182 72Q183 92 168 99Q174 112 164 117Q159 103 147 104Z" />
    <g fill="none" strokeWidth="5">
      <path stroke="#8d84ff" d="M151 56Q157 44 170 50M196 42Q212 23 230 39M252 36Q267 34 269 50M131 81L134 78" />
      <path stroke="#432bcc" d="M183 33Q189 15 206 22M205 72Q223 71 221 55M257 68Q269 62 260 53" />
    </g>
    <g fill={oro} stroke="#963e38" strokeWidth="1.5">
      <path d="M148 107Q125 52 196 28" stroke="#ffcd42" fill="none" strokeWidth="5" />
      <path d="M147 102Q125 94 123 71Q146 76 147 102ZM146 74Q124 56 137 36Q154 48 146 74ZM151 60Q145 34 164 17Q172 43 151 60ZM173 37Q176 16 204 14Q199 36 173 37ZM159 53Q185 32 203 47Q188 62 159 53ZM148 79Q153 57 179 58Q173 79 148 79Z" />
    </g>
    <path d={destello} transform="translate(145 91) scale(1.3)" fill="#fff" stroke="none" />
  </g>;
}

function Arquero({ pintar }: { pintar: Pintar }) {
  const oro = pintar('oro'), piel = pintar('piel');
  return <g className="eros-arquero" stroke="#201057" strokeWidth="3">
    <Alas pintar={pintar} />
    {/* Sandalias aladas y túnica */}
    <path fill={piel} d="M167 218Q167 251 132 261L126 274Q116 285 113 267L110 249Q109 240 122 240L139 208Z" />
    <path fill={oro} d="M131 239L137 258L125 262Q120 285 113 270L108 249Q106 237 120 240L124 253Z" />
    <g className="eros-pie">
      <path fill={piel} d="M144 203Q122 192 105 209L76 224C63 211 51 218 54 229L61 255Q68 269 79 249L119 236Q148 236 144 203Z" />
      <path fill={oro} d="M81 218L94 246L82 251L77 239Q78 262 65 261L53 234Q47 210 68 218L78 228Z" />
      <path fill={pintar('pluma')} d="M75 227Q69 204 43 204L53 215L44 214Q52 229 75 227Z" />
    </g>
    <path fill={pintar('cinta')} d="M172 178Q119 216 74 185Q75 201 92 210L74 214Q123 231 166 198Z" />
    <path fill={piel} d="M198 152Q210 145 231 159L304 163L305 184L212 187Z" />
    <path fill={pintar('seda')} d="M171 149Q145 160 149 187L109 214Q123 250 171 257Q167 231 203 212Q221 191 223 158L210 150Q194 171 171 149Z" />
    <path d="M176 178Q190 176 214 167Q204 190 176 198M141 229L162 209L152 237L162 226L161 238Z" fill="#a992f6" stroke="none" />
    <path d="M118 211Q127 235 167 248M143 192L188 219" fill="none" stroke="#a74925" strokeWidth="10" />
    <path d="M118 210Q127 234 167 247M143 191L188 218" fill="none" stroke="#ffcf39" strokeWidth="7" />
    <path fill={pintar('cinta')} d="M166 150Q162 168 190 178L214 204L201 218Q141 188 152 167Z" />
    {/* Arco y cuerda. Las dos mitades pivotan en las puntas y comparten el culatín con la flecha. */}
    <path className="eros-cuerda-sup" d="M282 94L260 174" stroke="#fff6bd" strokeWidth="2.5" />
    <path className="eros-cuerda-inf" d="M282 254L260 174" stroke="#fff6bd" strokeWidth="2.5" />
    <Rostro pintar={pintar} />
    <path fill={oro} d="M282 94C299 121 335 124 318 174C335 224 299 227 282 254C285 215 317 222 304 174C317 126 285 133 282 94Z" />
    <path stroke="#fffacf" strokeWidth="3" fill="none" d="M300 119Q322 138 315 158M315 191Q322 210 300 229" />
    <path fill={oro} d="M282 102L273 92L279 78L289 91ZM282 246L273 256L279 270L289 257Z" />
    <path d="M305 158L319 158V192H305Z" fill="var(--color-brand)" />
    <path fill={oro} d="M272 158L288 157L287 190L269 189Z" />
    <path fill={piel} d="M288 165Q297 151 307 158L318 155Q327 155 323 165Q328 169 324 175Q328 183 321 185Q319 195 304 190L287 183Z" />
    <path d="M324 165L314 166M324 175H315M321 185H313" strokeWidth="2" />
    <g className="eros-flecha">
      <path d="M260 174H377" stroke="#8f412f" strokeWidth="8" />
      <path d="M260 173H377" stroke="#ffed89" strokeWidth="5" />
      <path d="M252 160L272 162L286 174L272 186L252 188L260 174Z" fill="var(--color-accent)" />
      <g transform="translate(378 174) rotate(-90) scale(.56)">
        <path d={corazon} stroke="#fff4bb" strokeWidth="6" fill={pintar('corazon')} />
        <path d="M-24-10Q-23-21-13-18" stroke="white" fill="none" strokeWidth="5" />
      </g>
    </g>
    <g className="eros-brazo">
      <path fill={piel} d="M173 169C152 165 126 202 162 206L246 188L245 164L175 179Z" />
      <path fill={oro} d="M215 166L236 162L242 191L221 195Z" />
    </g>
    <g className="eros-mano">
      <path fill={piel} d="M238 166L248 158Q266 154 263 165Q272 170 267 176Q271 183 260 188Q250 192 241 188Z" />
      <path d="M263 165L255 167M267 176L257 177" strokeWidth="2" />
    </g>
    <circle cx="158" cy="169" r="23" fill={oro} />
    <circle cx="158" cy="169" r="18" fill="var(--color-brand)" stroke="none" />
    <path d={CINTA} transform="translate(158 169) scale(.055) translate(-350 -350)" stroke="none" fill="var(--color-accent)" />
  </g>;
}

function Carta({ pintar }: { pintar: Pintar }) {
  return <g transform="translate(468 174) rotate(-9)">
    <g className="eros-carta">
      <rect x="-55" y="-36" width="110" height="72" rx="10" fill="var(--formas-blurple)" stroke="#372087" strokeWidth="4" />
      <g className="eros-tapa">
        <path d="M-55-26Q-55-36-44-36H44Q55-36 55-26L9 8Q0 15-9 8Z" fill={pintar('seda')} stroke="#9d8adb" strokeWidth="2" />
      </g>
      <g className="eros-amor">
        <path d={corazon} fill={pintar('corazon')} stroke="#ffb48b" strokeWidth="2" />
        <path d="M-25-10Q-24-21-14-20" fill="none" stroke="white" strokeWidth="5" />
      </g>
      <path d="M-55-26L0 11L55-26V26Q55 36 44 36H-44Q-55 36-55 26Z" fill={pintar('seda')} />
      <path d="M-53 32L-10 1Q0-6 10 1L53 32Q52 36 42 36H-42Q-53 36-53 32Z" fill={pintar('pluma')} stroke="#ada1ef" strokeWidth="1.5" />
      <circle cy="7" r="17" fill="var(--color-brand)" />
      <path d={CINTA} transform="translate(0 7) scale(.052) translate(-350 -350)" fill="var(--color-accent)" />
    </g>
    <g className="eros-chispas">
      <path d={destello} transform="translate(-53 -89) scale(1.5)" fill="var(--formas-yellow)" />
      <path d={destello} transform="translate(51 -68)" fill="white" />
      <path d={destello} transform="translate(32 -111) scale(.75)" fill="var(--color-accent)" />
      <path d="M-66-55L-80-63M-15-110L-18-121M60-44L75-48" stroke="white" strokeWidth="4" />
    </g>
    <g className="eros-impacto">
      <circle r="39" fill="none" stroke="#fffbb1" strokeWidth="2" />
      <path d={destello} transform="scale(3)" fill="white" />
      <path d={destello} transform="translate(-38 -28)" fill="var(--formas-yellow)" />
      <path d={destello} transform="translate(42 24)" fill="var(--color-accent)" />
    </g>
  </g>;
}

function Escena() {
  const id = useId();
  const pintar: Pintar = tinta => `url(#${id}-${tinta})`;
  return <svg className="eros-escena" viewBox="0 0 560 292" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      {Object.entries(TINTAS).map(([tinta, colores]) => <linearGradient key={tinta} id={`${id}-${tinta}`} x1="30%" y1="0%" x2="60%" y2="100%">
        {colores.map((color, i) => <stop key={i} offset={i * .5} stopColor={color} />)}
      </linearGradient>)}
    </defs>
    <g fill="none" stroke="white" opacity=".24">
      <ellipse cx="203" cy="152" rx="177" ry="126" transform="rotate(-29 203 152)" />
      <path d="M-10 248Q58 228 110 158T282 38Q436 9 580 111M305 268Q465 270 573 192" strokeDasharray="3 9" />
    </g>
    {[[34,18,5],[86,53,10],[101,8,4],[21,192,8],[50,277,4],[208,244,7],[270,30,5],[331,69,11],[370,114,6],[403,15,4],[521,34,9],[539,140,6],[351,218,7],[393,260,12],[501,243,5],[541,201,7]].map(([x,y,s], i) => (
      <g key={x} transform={`translate(${x} ${y}) scale(${s/10})`}>
        <path d={destello} className="eros-estrella" fill={i%3 ? 'white' : 'var(--formas-yellow)'} style={{ animationDelay: `-${i * .37}s` }} />
      </g>
    ))}
    <path d="M-4 212Q25 208 28 239Q53 232 58 257Q79 245 96 279Q40 254-4 272ZM441 281Q445 253 473 259Q485 222 523 239Q534 210 565 221V260Q520 253 441 281Z" fill={pintar('pelo')} opacity=".5" />
    <Carta pintar={pintar} />
    <Arquero pintar={pintar} />
  </svg>;
}

export default function FestejoEros({ nombre, duplicada }: { nombre: string; duplicada?: boolean }) {
  const [visible, mostrar] = useState(true);
  useEffect(() => {
    if (!visible) return;
    const cerrar = () => mostrar(false);
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    const alEditar = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, [role="combobox"]')) cerrar();
    };
    const timer = window.setTimeout(cerrar, DURACION);
    document.addEventListener('keydown', tecla);
    document.addEventListener('focusin', alEditar);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', tecla);
      document.removeEventListener('focusin', alEditar);
    };
  }, [visible]);

  if (!visible) return null;
  return createPortal(
    <div className="eros-campana" style={{ '--eros-duracion': DURACION + 'ms' } as CSSProperties}>
      <div role="status" aria-atomic="true">
        <div className="eros-estado">
          <svg viewBox="78 221 544 258" width="30" aria-hidden="true"><path d={CINTA} fill="currentColor" /></svg>
          {duplicada ? 'Campaña duplicada' : 'Borrador creado'}
        </div>
        <Escena />
        <strong>¡Flechazo, Eros!</strong>
        <div className="eros-nombre">{nombre}</div>
      </div>
      <button type="button" aria-label="Cerrar festejo" aria-keyshortcuts="Escape" onClick={() => mostrar(false)}>
        <span><Icon name="x" size={18} /></span>
      </button>
    </div>, document.body,
  );
}
