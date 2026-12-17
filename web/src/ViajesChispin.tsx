import { useId } from 'react';
import { CINTA } from './lib';
import type { Victoria } from './victorias';
import './viajes-chispin.css';

type Escena = Pick<Victoria, 'escena'>;

// El ojo de buey queda centrado en el personaje real del botón, que mira y saluda desde adentro.
function Cohete() {
  const id = useId();
  const pintura = (nombre: string) => `url(#${id}-${nombre})`;
  return <svg aria-hidden="true" className="viaje-cohete" viewBox="0 0 240 460">
    <defs>
      <linearGradient id={`${id}-ceramica`}>
        <stop stopColor="#88aeff" /><stop offset=".12" stopColor="#dbf6ff" /><stop offset=".27" stopColor="white" />
        <stop offset=".53" stopColor="#e0eaff" /><stop offset=".86" stopColor="#8392e8" /><stop offset=".97" stopColor="#6a64c4" /><stop offset="1" stopColor="#baa6ff" />
      </linearGradient>
      <linearGradient id={`${id}-lima`}>
        <stop stopColor="#4a9f37" /><stop offset=".16" stopColor="var(--color-accent)" /><stop offset=".36" stopColor="#deff83"/>
        <stop offset=".68" stopColor="var(--color-accent)" /><stop offset=".95" stopColor="#338752" /><stop offset="1" stopColor="#98f849"/>
      </linearGradient>
      <linearGradient id={`${id}-ala`} x2=".9" y2=".2">
        <stop stopColor="var(--formas-cyan)" /><stop offset=".14" stopColor="var(--formas-blurple)" />
        <stop offset=".52" stopColor="var(--color-brand)" /><stop offset=".89" stopColor="#0b0b46" /><stop offset="1" stopColor="var(--formas-blurple)" />
      </linearGradient>
      <linearGradient id={`${id}-acero`} x1=".14" x2=".8" y2="1">
        <stop stopColor="white" /><stop offset=".25" stopColor="#b0ebff" /><stop offset=".57" stopColor="#3a3c88" /><stop offset=".81" stopColor="#131663" /><stop offset="1" stopColor="#99aeff" />
      </linearGradient>
      <radialGradient id={`${id}-cristal`} cx=".35" cy=".65" r=".76">
        <stop stopColor="var(--formas-azure)" /><stop offset=".68" stopColor="#111253" /><stop offset=".87" stopColor="#17288c" /><stop offset="1" stopColor="var(--formas-cyan)" />
      </radialGradient>
      <linearGradient id={`${id}-fuego`} x2="0" y2="1">
        <stop stopColor="#fff" /><stop offset=".23" stopColor="var(--formas-yellow)" />
        <stop offset=".54" stopColor="var(--formas-coral)" /><stop offset="1" stopColor="var(--formas-fuchsia)" stopOpacity=".06" />
      </linearGradient>
    </defs>
    <g className="cohete-estela">
      <path fill={pintura('fuego')} d="M87 320Q69 361 120 460Q169 364 153 320Z" />
      <path fill="#fff68d" d="M94 324Q87 358 120 417Q151 368 145 324Z" />
      <path fill="white" d="M100 324Q97 352 120 388Q142 350 139 324Z" />
    </g>
    <path fill={pintura('ala')} d="M88 292H152L164 324Q120 342 76 324Z" />
    <path fill={pintura('acero')} d="M77 317Q120 331 163 317L164 325Q120 340 76 325Z" />
    {[false, true].map((derecha) => <g key={String(derecha)} transform={derecha ? 'translate(240 0) scale(-1 1)' : ''}>
      <path d="M53 209Q-2 256 9 348Q10 359 16 351Q43 294 83 295Z" fill={pintura('ala')} stroke="#8be2ff" strokeWidth="1.5"/>
      <path d="M12 337Q12 265 58 229L60 248Q29 269 12 337" fill="var(--color-accent)" />
    </g>)}
    <path d="M120 7C64 47 35 126 39 193Q41 258 78 303Q120 316 162 303Q199 258 201 193C205 126 176 47 120 7" fill={pintura('ceramica')} stroke="#ddfaff" strokeWidth="2"/>
    <path d="M61 83Q83 33 120 7Q157 33 179 83Q120 59 61 83" fill={pintura('lima')} />
    <path d="M59 89Q120 66 181 89" fill="none" stroke="var(--color-brand)" strokeWidth="6" />
    <path d="M89 57Q106 24 119 20Q103 41 101 52" fill="#fff" opacity=".85" />
    <path d="M58 270Q120 299 182 270L164 302Q120 318 76 302Z" fill={pintura('lima')} />
    <path d="M59 271Q120 299 181 271" fill="none" stroke="var(--color-brand)" strokeWidth="7" />
    <circle cx="120" cy="182" r="66" fill={pintura('acero')} />
    <circle cx="120" cy="182" r="61" fill={pintura('ala')} />
    <circle cx="120" cy="182" r="53" fill={pintura('cristal')} stroke="var(--formas-cyan)" strokeWidth="2" />
    <path d="M68 159Q79 131 108 127" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" />
    {Array.from({length: 10}, (_, i) => <circle key={i} cx="120" cy="124" r="2.1" transform={`rotate(${36*i} 120 182)`} fill="#b8e7ff" />)}
    <path d={CINTA} transform="translate(98 242) scale(.063)" fill="var(--color-brand)" />
  </svg>;
}

function Luna() {
  const id = useId();
  return <svg className="viaje-luna" viewBox="0 0 200 200">
    <defs>
      <radialGradient id={id} cx=".25" cy=".24" r=".8">
        <stop stopColor="#fffdf2" /><stop offset=".56" stopColor="#c9eaff" /><stop offset=".76" stopColor="#9eb6fa" />
        <stop offset=".9" stopColor="#5a5ed2" /><stop offset="1" stopColor="#7a80fc" />
      </radialGradient>
    </defs>
    <circle cx="100" cy="100" r="98" fill={`url(#${id})`} stroke="#9db7ff" strokeWidth="1.5" />
    <path d="M25 48A92 92 0 0 1 149 20" stroke="white" strokeWidth="4" strokeLinecap="round" fill="none" />
    <path d="M30 54Q63 95 95 42T160 53Q173 86 135 90T87 125Q55 152 40 115T30 54" fill="#668bd8" opacity=".1" />
    {[[52,55,21,-42],[119,55,11,10],[70,98,7,-14],[110,143,22,-3],[166,105,12,75],[40,140,11,50],[94,22,8,0],[141,82,6,0],[103,104,5,0]].map(([x,y,r,a]) =>
      <g key={x} transform={`translate(${x} ${y}) rotate(${a})`}>
        <ellipse cy="2" rx={r} ry={r*.77} fill="white" opacity=".45" />
        <ellipse rx={r} ry={r*.77} fill="#5a6ebf" opacity=".45" />
        <ellipse cy={r*.12} rx={r*.89} ry={r*.64} fill="#cbdfff" opacity=".54" />
      </g>)}
  </svg>;
}

function Planeta() {
  const id = useId();
  const anillo = "M8 112C8 76 392 76 392 112S8 148 8 112";
  return <svg className="viaje-planeta" viewBox="0 0 400 224">
    <defs>
      <clipPath id={id}><circle cx="200" cy="112" r="108" /></clipPath>
      <radialGradient id={`${id}-sombra`} cx=".32" cy=".16" r=".83">
        <stop stopColor="#fffdbd" stopOpacity=".8"/><stop offset=".55" stopColor="#ff96a3" stopOpacity="0"/>
        <stop offset=".94" stopColor="#2e075d" stopOpacity=".86"/><stop offset="1" stopColor="var(--formas-violet)" />
      </radialGradient>
    </defs>
    <path d={anillo} fill="none" stroke="var(--formas-fuchsia)" strokeWidth="9" opacity=".72" />
    <g clipPath={`url(#${id})`}>
      <path d="M90 0H310V224H90Z" fill="var(--formas-coral)" />
      {['#ffd564','#ffaf52','#ff6c74','#ff9095','#ed439d','#a73094','#e43186'].map((color,i)=>
        <path key={color} d="M71 0Q170 24 321 -8" transform={`translate(0 ${24+i*25})`} stroke={color} strokeWidth={i%2?9:26} fill="none"/>)}
      <circle cx="200" cy="112" r="108" fill={`url(#${id}-sombra)`} />
    </g>
    <path d="M8 112C8 148 392 148 392 112" fill="none" stroke="#ffdb8d" strokeWidth="10" strokeLinecap="round" />
    <path d="M1 112C1 160 399 160 399 112" fill="none" stroke="#ffa2c9" strokeWidth="3"/>
  </svg>;
}

// La tapa y el frente quedan delante de Chispín al abrirse la caja.
function Regalo() {
  return <>
    <span className="regalo-caja"><i /></span>
    <span className="regalo-tapa"><i /><svg viewBox="78 221 544 258"><path d={CINTA} fill="currentColor" /></svg></span>
  </>;
}

function Globo() {
  const id = useId();
  return <>
    <svg className="viaje-globo" viewBox="0 0 240 328">
      <defs>
        <radialGradient id={id} cx=".3" cy=".21" r=".78">
          <stop stopColor="white" stopOpacity=".65" /><stop offset=".48" stopColor="white" stopOpacity="0" />
          <stop offset=".94" stopColor="var(--formas-indigo)" stopOpacity=".6" /><stop offset="1" stopColor="var(--formas-coral)" stopOpacity=".6" />
        </radialGradient>
      </defs>
      <path d="M90 210 73 324M150 210 167 324" stroke="var(--surface-inverse)" strokeWidth="4" />
      <path d="M120 5C58 5 8 45 8 104S64 188 91 224H149C176 188 232 163 232 104S182 5 120 5Z" fill="var(--formas-fuchsia)"/>
      <path d="M120 5C79 5 44 48 44 104S79 186 98 224H142C161 186 196 160 196 104S161 5 120 5Z" fill="var(--formas-yellow)"/>
      <path d="M120 5C77 5 68 144 108 224H132C172 144 163 5 120 5Z" fill="var(--formas-blurple)" />
      <path d="M120 5C58 5 8 45 8 104S64 188 91 224H149C176 188 232 163 232 104S182 5 120 5Z" fill={`url(#${id})`}/>
      <rect x="88" y="215" width="64" height="15" rx="6" fill="var(--surface-inverse)" />
      <path d={CINTA} fill="white" transform="translate(82 69) scale(.109)" />
    </svg>
    <span className="viaje-canasta" />
  </>;
}

function Ovni() {
  const id = useId();
  return <>
    <span className="ovni-haz" />
    <svg className="viaje-ovni" viewBox="0 0 360 180">
      <defs>
        <radialGradient id={id} cx=".37" cy=".19" r=".76">
          <stop stopColor="#fff" /><stop offset=".22" stopColor="var(--formas-cyan)" /><stop offset=".66" stopColor="var(--formas-azure)" /><stop offset="1" stopColor="var(--color-brand)" />
        </radialGradient>
        <linearGradient id={`${id}-casco`} x2="0" y2="1">
          <stop stopColor="#ecf9ff"/><stop offset=".3" stopColor="#abc8ff"/><stop offset=".52" stopColor="#6e5abf" />
          <stop offset=".58" stopColor="var(--formas-cyan)"/><stop offset=".63" stopColor="#242076"/><stop offset="1" stopColor="#0e084f"/>
        </linearGradient>
      </defs>
      <ellipse cx="180" cy="115" rx="174" ry="50" fill={`url(#${id}-casco)`} stroke="#aecfff" strokeWidth="2" />
      <path d="M86 93C102 -20 258 -20 274 93Q185 138 86 93" fill={`url(#${id})`} stroke="var(--formas-cyan)" strokeWidth="3" />
      <path d="M114 59Q123 37 144 32" fill="none" stroke="white" strokeWidth="7" strokeLinecap="round" />
      <path d={CINTA} transform="translate(135 25) scale(.13)" fill="var(--surface-inverse)" />
      <ellipse cx="180" cy="159" rx="79" ry="16" fill="var(--color-accent)" /><ellipse cx="180" cy="161" rx="64" ry="11" fill="#e9ffbf" />
      {Array.from({length:9},(_,i)=><circle key={i} cx={36+i*36} cy={140-(i-4)**2*1.05} r={i%2?4:6} fill="white" style={{animationDelay:`${i*.08}s`}}/>)}
    </svg>
  </>;
}

export function Accesorio({ escena }: Escena) {
  switch (escena) {
    case 'estrella': return <svg className="victoria-estrella" viewBox="0 0 50 50" aria-hidden="true">
      <path d="M25 4 32 18 47 20 36 30 39 46 25 38 11 46 14 30 3 20 18 18Z" fill="var(--formas-yellow)" stroke="#fff7a0" strokeWidth="4" strokeLinejoin="round"/>
      <path d="M25 4 25 26 11 46 14 30 3 20 18 18Z" fill="#fff8" />
    </svg>;
    case 'foto': return <span className="victoria-foto" />;
    case 'disco': return <span className="victoria-diadema"><i /><i /></span>;
    case 'regalo': return <Regalo />;
    case 'globo': return <Globo />;
    case 'ovni': return <Ovni />;
    case 'cohete': return <Cohete />;
    default: return null;
  }
}

function Nubes() {
  return <div className="viaje-nubes"><i /><i /><i /><i /><i /></div>;
}

function Estrellas() {
  return <div className="viaje-estrellas">
    {Array.from({length: 24}, (_, i) => <i key={i} style={{
      left: `${(i * 31 + 5) % 99}%`, top: `${(i * 59 + 3) % 97}%`, animationDelay: `-${i*.23}s`,
    }} />)}
  </div>;
}

export function Paisaje({ escena }: Escena) {
  return <div className="viaje-paisaje">
    <Estrellas />
    {escena === 'regalo' && <div className="regalo-rayos" />}
    {escena === 'cohete' && <>
      <div className="viaje-tierra" />
      <Luna />
      <Planeta />
      <div className="viaje-velocidad">
        {Array.from({length: 32}, (_, i) => <i key={i} style={{left:`${i*37%100}%`, animationDelay:`-${i*.07}s`}}/>)}
      </div>
    </>}
    {(escena === 'globo' || escena === 'cohete') && <Nubes />}
    {(escena === 'globo' || escena === 'ovni') && <>
      <div className="viaje-sol" />
      <div className="viaje-sierras" />
      <div className="viaje-sierras cerca" />
    </>}
  </div>;
}
