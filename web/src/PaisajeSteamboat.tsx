import type { Travesia } from './travesias';

type Escena = Travesia['escena'];
const tinta = '#222221', papel = '#fff9e6';
const indices = (n: number) => Array.from({ length: n }, (_, i) => i);

function Estrellas({ final }: { final: boolean }) {
  return <>
    {final && <g transform="translate(440 209)" stroke={papel} strokeWidth="3" strokeLinecap="round">
      {indices(40).map((i) => <g key={i} transform={`rotate(${9*i})`}>
        <path d="M180 0h65" className="sb-estela" style={{ animationDelay: (i*13%29)*-.17+'s' }} />
      </g>)}
    </g>}
    {indices(64).map((i) => <g key={i} transform={`translate(${i * 173 % 880} ${i * i * 23 % 367})`}>
      <path className="sb-estrella" style={{ animationDelay: -i * .27 + 's' }} fill={papel}
        d={i % 3 ? 'M-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0' : 'M-8 0Q0 0 0-12Q0 0 8 0Q0 0 0 12Q0 0-8 0'} />
    </g>)}
    {[0, 1, 2, 3].map((i) => <g key={i} transform={`translate(${i * 230} ${(i % 2) * 83})`}>
      <path className="sb-cometa" style={{ animationDelay: -i * 1.45 + 's' }} fill={papel} d="M-6 0Q-6-6 0-6L158-69 6 0Q0 11-6 0" />
    </g>)}
    {final && [[114, 152], [745, 237], [175, 65], [671, 81]].map(([x, y], i) =>
      <g key={i} transform={`translate(${x} ${y})`} fill="none" stroke={papel} strokeWidth="4" strokeLinecap="round">
        <g className="sb-fuegos" style={{ animationDelay: i * .73 - .5 + 's' }}>
          {indices(16).map((j) => <path key={j} transform={`rotate(${j * 22.5})`}
            d={j % 2 ? 'M0-18Q7-49 0-103' : 'M0-13V-73'} />)}
        </g>
      </g>)}
  </>;
}

function Viaje({ escena }: { escena: Escena }) {
  switch (escena) {
    case 'silbido':
      return <g className="sb-boya" transform="translate(128 282)">
        <path d="M-32 0H32L21 15H-25Z M-14 0L0-66L14 0 M-10-15L8-36M10-15L-8-36" fill={papel} />
        <circle r="9" cy="-66" fill={tinta} /><path d="M-23-74L-35-80M0-90V-103M23-74L35-80" />
      </g>;
    case 'gaviotas':
      return <g className="sb-bandada">
        {[[80,120],[186,75],[649,153],[744,77],[821,116]].map(([x,y],i) =>
          <g key={i} transform={`translate(${x} ${y}) scale(${i%2 ? .7 : 1})`}>
            <path className="sb-alas" style={{animationDelay: -i*.32+'s'}} d="M-50-17Q-12-23 0 3Q13-25 50-17Q22-10 0 14Q-19-8-50-17" fill={papel} />
          </g>)}
      </g>;
    case 'peces':
      return <>{[81,175,733,808].map((x,i) => <g key={i} transform={`translate(${x} 296)`}>
        <g className="sb-pez" style={{animationDelay: -i*.58+'s'}}>
          <path d="M-30 0Q0-35 33 0Q0 36-30 0L-46 15V-16Z" fill={papel} />
          <circle cx="14" cy="-3" r="3"/><path d="M20 6Q25 12 31 2M-12-9Q-2 0-12 9" fill="none" />
        </g>
        <path d="M-31 1L-43-10M0 0V-15M28 0L46-13" stroke={papel} strokeWidth="5"/>
      </g>)}</>;
    case 'faro':
      return <g>
        <path d="M0 282Q79 230 224 281" />
        <path d="M78 265L99 119H128L154 265Z" fill={papel}/>
        <path d="M90 179L132 149L138 181L84 220Z M87 118V108H138V118Z M86 74L113 51L140 74Z"/>
        <rect x="96" y="76" width="34" height="31" fill={papel}/>
        <path d="M112 91L1030-94V219Z" className="sb-haz" fill={papel} stroke="none" />
      </g>;
    case 'regata':
      return <g className="sb-regata">
        {[0,1,2,3,4].map((i) => <g key={i} transform={`translate(${i*244-179} 290) scale(${i%2 ? .72 : 1})`}>
          <path d="M-83-12H83L39 12H-61Z M0-10V-173 M1-173L48-161L1-146"/>
          <path d="M-6-147Q-68-100-69-27H-6ZM8-130L65-28H8Z" fill={papel}/>
          <path d="M-8-100H-42L-52-82H-8Z"/>
        </g>)}
      </g>;
    case 'tren':
      return <g>
        <path d="M-5 292V212H886V292 M0 220H880" strokeWidth="8" fill="none"/>
        {indices(9).map((i) => <path key={i} transform={`translate(${i*110} 216)`} d="M0 76V0H110V76H101C101 0 8 0 8 76Z"/>)}
        <g className="sb-tren">
          {indices(7).map((i) => <circle key={i} cx={55+i*33} cy={84-i*7} r={8+i*3} stroke="none" fill={papel} />)}
          <path d="M0 194L20 167H42V123L32 104H77L65 123V154H113V108H177V194ZM104 98H184V108H104Z"/>
          {[0,1,2].map((i) => <g key={i} transform={`translate(${i*166+193})`}>
            <rect y="124" width="155" height="69" rx="8" />
            {[0,1,2,3].map((j) => <rect key={j} x={12+j*36} y="136" width="23" height="26" fill={papel}/>)}
          </g>)}
          {indices(13).map((i) => <circle key={i} cx={31+51*i} cy="194" r="13" strokeWidth="6" fill={papel} />)}
        </g>
      </g>;
    case 'ballena':
      return <g transform="translate(14 57) scale(.77)"><g className="sb-ballena">
        <path d="M18 264C-10 129 163 137 163 220Q167 254 198 255Q165 199 205 191Q215 216 207 240Q228 211 252 214Q243 256 214 259C161 322 55 320 18 264Z" />
        <path d="M15 241Q48 262 94 234 M107 218Q112 206 124 219" fill="none" stroke={papel} strokeWidth="5" />
        <path className="sb-chorro" d="M91 166Q75 55 28 114M91 166Q110 40 165 108M92 152L84 56" strokeWidth="12" stroke={papel} fill="none"/>
      </g></g>;
    case 'avion':
      return null; // Pasa por delante del barco.
    case 'tormenta':
      return <g>
        <path d="M161 20L40 166H111L54 257L218 111H142Z M735 16L814 122H774L847 224L695 94H747Z" fill={papel} className="sb-relampago" />
        <g className="sb-lluvia" stroke={papel} opacity=".7">
          {indices(72).map((i) => <path key={i} transform={`translate(${i*53%1040} ${i*79%522-130})`} d="M0 0L-22 42"/>)}
        </g>
      </g>;
    case 'globos':
      return <>{[48,149,762,876,670,229].map((x,i) =>
        <g key={i} transform={`translate(${x} 0) scale(${i%2 ? 1 : .68})`}>
          <g className="sb-globo" style={{ animationDelay: -i*1.7+'s' }}>
            <path d="M0 91C-145-32-14-143 59-55Q102 2 0 91Z" fill={papel}/>
            <path d="M-14 80C-65-55-11-77 4-80Q-33-12-5 81Z M11 81Q48-49 4-80Q78-55 20 72Z"/>
            <path d="M-25 67L-12 115H12L25 67" fill="none"/><path d="M-17 111H17L13 136H-13Z"/>
          </g>
        </g>)}</>;
    case 'saturno':
      return <g className="sb-saturno" transform="rotate(-28 133 165)">
        <circle cx="133" cy="165" r="78" fill={papel}/>
        <path d="M51 147C-139 216 374 215 212 147C441 238-197 232 51 147Z" fill={papel}/>
        <path d="M61 133Q117 158 204 128 M82 108Q130 125 178 103" fill="none" strokeWidth="7" opacity=".45"/>
      </g>;
    case 'luna':
      return <g transform="translate(34 0)"><g className="sb-luna">
        <circle cx="743" cy="115" r="84" fill={papel} />
        <path d="M674 107Q690 84 708 105M725 98Q740 78 760 95M689 132Q724 163 766 122Q737 199 689 132Z" strokeWidth="5" fill="none"/>
        <circle cx="773" cy="67" r="12" opacity=".2"/><circle cx="797" cy="110" r="8" opacity=".2" />
      </g></g>;
  }
}

export function Avion() {
  return <svg viewBox="0 0 880 448" className="sb-fondo" stroke={tinta} strokeWidth="3" fill={tinta}>
    <g className="sb-avion">
      <g transform="scale(.73)">
        <path d="M17 71Q20 43 93 50L161 44Q196-4 196 69L75 95Q20 104 17 71Z M96 72L150 116H104L65 72Z"/>
        <ellipse className="sb-helice" cx="13" cy="69" rx="7" ry="54" fill={papel} />
        <path d="M196 54L258 24V97Z" fill="none" />
        <path d="M254 24H493L466 62L493 97H254Z" fill={papel} />
        <text x="273" y="79" fontSize="46" fontFamily="Georgia, serif" fontWeight="bold" stroke="none">¡MILI!</text>
      </g>
    </g>
  </svg>;
}

export function Paisaje({ escena }: { escena: Escena }) {
  const espacio = escena === 'luna' || escena === 'saturno';
  const noche = espacio || escena === 'faro' || escena === 'tormenta';
  return <svg className="sb-fondo" viewBox="0 0 880 448">
    <defs>
      <linearGradient id="sb-cielo" x2="0" y2="1">
        <stop stopColor={noche ? '#141416' : '#98988f'}/><stop offset=".8" stopColor={noche ? '#746f65' : '#f4efdd'}/>
      </linearGradient>
      <path id="sb-nube" d="M0 35Q-13 12 19 15Q24-7 49 0C66-44 139-37 138 12Q174 1 183 28Q224 26 216 35Z" />
      <path id="sb-olas" d="M0 0q36 20 72 0t72 0t72 0t72 0t72 0t72 0t72 0t72 0t72 0t72 0t72 0t72 0t72 0t72 0t72 0t72 0v180H0Z" />
    </defs>
    <rect width="880" height="448" fill="url(#sb-cielo)" />
    {noche && <Estrellas final={escena === 'luna'}/>}
    {!noche && <g transform="translate(749 103)" fill={papel}>
      {indices(24).map((i) => <path key={i} opacity=".16" transform={`rotate(${15*i})`} d="M0 0L-32-420H32Z" />)}
      <circle r="54" />
    </g>}
    {!espacio && <g fill={noche ? '#65645f' : papel} className="sb-nubes">
      <use href="#sb-nube" transform="translate(-112 100) scale(.9)"/>
      <use href="#sb-nube" transform="translate(71 173) scale(.7)"/>
      <use href="#sb-nube" transform="translate(539 86) scale(.63)"/>
      <use href="#sb-nube" transform="translate(648 165) scale(1.14)"/>
    </g>}
    {!espacio && <path fill="#53544f" d="M0 266Q64 212 114 247Q133 216 161 232Q220 139 321 253L532 262Q582 160 707 237Q767 190 828 243L880 234V324H0Z"/>}
    <rect y="278" width="880" height="170" fill={espacio ? '#413f3b' : '#9c9a8e'}/>
    <g stroke={tinta} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" fill={tinta}>
      <Viaje escena={escena} />
    </g>
    {indices(4).map((i) => <g key={i} transform={`translate(-154 ${298+39*i})`}>
      <use href="#sb-olas" className="sb-olas" style={{animationDuration: 2.6-i*.4+'s'}} stroke={papel}
        strokeWidth={i===0?4:2} fill={['#696966','#464642','#343431',tinta][i]}/>
    </g>)}
  </svg>;
}

// Las coordenadas son las del metraje sin estirar. La mano alcanza la cuerda
// a los 7304 ms y la baja en los dos últimos cuadros.
export function Cubierta({ larga, coro }: { larga: boolean; coro: boolean }) {
  return <>
    <svg viewBox="0 0 880 448" stroke={tinta} strokeLinejoin="round" strokeWidth="3" fill={papel}>
      <defs>
        <linearGradient id="sb-madera" x2="0" y2="1">
          <stop stopColor="#d4cfc0"/><stop offset="1" stopColor="#958f80"/>
        </linearGradient>
        <radialGradient id="sb-luz">
          <stop stopColor="#fffbe9"/><stop offset="1" stopColor="#e6e1d2"/>
        </radialGradient>
      </defs>
      <path d="M126 364Q121 327 155 326H726Q751 326 751 364M145 327V368M184 327V361M692 326V368M731 326V368" strokeWidth="6" fill="none"/>
      <path d="M201 352V121Q218 15 440-9Q660 13 679 121V352" fill="#77756e" strokeWidth="6"/>
      <path d="M217 344V127Q233 32 440 6Q648 32 662 127V344Z" fill="url(#sb-luz)" />
      {[208,671].map((x) => <g key={x} fill={tinta} stroke="none">{indices(7).map((i) => <circle key={i} cx={x} cy={133+i*32} r="3" />)}</g>)}
      <path d="M218 308H662V355H218Z" fill="#b5b1a4"/>
      <path d="M217 319H663 M228 338H648" strokeWidth="2" opacity=".5" />
      <path d="M44 480L201 341H677L839 480Z" fill="url(#sb-madera)"/>
      {indices(11).map((i) => <path key={i} d={`M${215+i*45} 343L${81+i*72} 480`} strokeWidth="1.5" opacity=".4" />)}
      <ellipse cx="433" cy="395" rx="166" ry="15" stroke="none" fill={tinta} opacity=".24"/>
      {coro ? <g>
        <path d="M253 367H628V480H253Z" fill="#545451"/>
        <path d="M255 390H626V399H255Z" fill="#b5b1a4"/>
        {indices(10).map((i) => <circle key={i} cx={278+i*36} cy="421" r="4" fill="#bebdb5"/>)}
      </g> : <g>
        <path d="M212 475V266H309V475" fill="#4d4c47"/>
        <path d="M220 276V427H297V276Z" fill="#777469"/>
        <path d="M231 300V402 M287 300V402" stroke="#a19e95" />
      </g>}
      {larga && !coro && <g className="sb-cuerda" fill={tinta}>
        <path d="M559-166V65" strokeWidth="5" />
        <path d="M557 47L549 67Q559 80 569 67L561 47Z"/>
      </g>}
    </svg>
    {indices(coro ? 4 : 10).map((i) => <span className="sb-nota" key={String(coro)+i}
      style={{ animationDelay: (coro ? .24+i*.93 : .1+i*.54)+'s',
        left: coro ? [65, 54, 41, 61][i]+'%' : undefined }}>{i % 3 ? '♪' : '♫'}</span>)}
  </>;
}
