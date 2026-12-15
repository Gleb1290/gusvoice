import { useId, useState } from 'react';

// Keep the original head intact. All coordinates, including the hat embroidery,
// are in duelist.png's 380 × 384 frame. The two seats need separate SVG IDs.
export function CabinBird({ blue, portrait }: { blue: boolean; portrait: string }) {
  const id = 'bird' + useId().replace(/:/g, '');
  const [loaded, setLoaded] = useState(false);
  const ref = (key: string) => '#' + id + key;
  const paint = (key: string) => 'url(' + ref(key) + ')';
  return <svg className={'cabin-bird' + (blue ? ' sea' : '')} data-pending={loaded ? undefined : true} viewBox="0 0 380 384" aria-hidden="true"
    fill="none" stroke="#060e2c" strokeWidth="4.3" strokeLinejoin="round" strokeLinecap="round">
    <defs>
      <linearGradient id={id + 'gold'} x1="0" y1="0" x2=".92" y2=".38">
        <stop stopColor="#e48c1c"/><stop offset=".16" stopColor="#ffda50"/><stop offset=".32" stopColor="#faac17"/><stop offset=".51" stopColor="#fff194"/><stop offset=".64" stopColor="#ffc030"/><stop offset=".82" stopColor="#ffb222"/><stop offset="1" stopColor="#d3740e"/>
      </linearGradient>
      <linearGradient id={id + 'ivory'} x1=".1" y1=".15" x2=".7" y2=".95">
        <stop stopColor="#fff0c4"/><stop offset=".21" stopColor="#fff9ee"/><stop offset=".67" stopColor="#fffdf7"/><stop offset=".87" stopColor="#f0eef2"/><stop offset="1" stopColor="#bacdea"/>
      </linearGradient>
      <radialGradient id={id + 'down'} cx=".49" cy=".4" r=".65">
        <stop stopColor="#fffefa"/><stop offset=".56" stopColor="#fffaf0"/><stop offset=".8" stopColor="#efecf0"/><stop offset="1" stopColor="#b0c2e5"/>
      </radialGradient>
      <linearGradient id={id + 'sun'} x1=".1" y1="0" x2=".85" y2=".65">
        <stop stopColor="#fff6b8"/><stop offset=".28" stopColor="#ffbe47"/><stop offset=".7" stopColor="#ff9016"/><stop offset="1" stopColor="#df5511"/>
      </linearGradient>
      <radialGradient id={id + 'pearl'} cx=".31" cy=".21" r=".76">
        <stop stopColor="#fffacd"/><stop offset=".32" stopColor="#ffdf53"/><stop offset=".77" stopColor="#ffa719"/><stop offset="1" stopColor="#b4470b"/>
      </radialGradient>
      <pattern id={id + 'felt'} width="5" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
        <path d="M1 0V6" stroke="#90caff" strokeWidth=".8" opacity=".23"/>
      </pattern>
      <g id={id + 'pin'} strokeWidth="1.8" stroke="#582719"><circle r="5" fill={paint('pearl')}/><circle cx="-1" cy="-2" r="1.3" stroke="none" fill="#ffffcd"/></g>
      <g id={id + 'stitch'} fill="#ffe49a" stroke="none"><path d="M0 -7 Q0 -2 5 0 Q0 2 0 7 Q0 2 -5 0 Q0 -2 0 -7"/></g>
      <g id={id + 'sprig'} fill={paint('gold')} stroke="none">
        <path d="M0 0 Q20 3 39 -5 Q22 7 0 0 M3 0 Q7 -8 19 -8 Q16 -1 3 0 M16 0 Q23 -10 32 -11 Q27 -3 16 0 M4 3 Q15 3 20 9 Q10 10 4 3 M20 2 Q31 -2 37 4 Q27 7 20 2Z"/>
      </g>
      <clipPath id={id + 'portrait'}>
        <path d="M25 0H254V145L196 181H99L25 145Z"/>
      </clipPath>
      <path id={id + 'trim'} d="M44 86 C82 92 100 59 121 32 C139 9 160 9 183 34 Q210 62 235 49"/>
      <linearGradient id={id + 'silk'} x1=".2" y1=".1" x2=".6" y2="1">
        <stop stopColor={blue ? '#76ecff' : '#ff9879'}/>
        <stop offset=".37" stopColor={blue ? '#20b8fd' : '#ff4838'}/>
        <stop offset=".72" stopColor={blue ? '#1670ce' : '#e22421'}/>
        <stop offset="1" stopColor={blue ? '#163384' : '#97182d'}/>
      </linearGradient>
      <linearGradient id={id + 'wing'} x1=".15" y1=".22" x2=".5" y2="1">
        <stop stopColor="#5068ac"/><stop offset=".64" stopColor="#263d74"/><stop offset="1" stopColor="#0c163b"/>
      </linearGradient>
      <linearGradient id={id + 'silver'} x1=".44" y1=".19" x2=".87" y2=".64">
        <stop stopColor="#829ac6"/><stop offset=".4" stopColor="#fffefb"/><stop offset=".72" stopColor="#d7e3ff"/><stop offset="1" stopColor="#7d95c1"/>
      </linearGradient>
      <g id={id + 'foot'}>
        <path fill={paint('sun')} d="M92 310 Q100 340 82 349 C74 354 46 356 44 365 Q43 370 65 370 Q83 381 96 372 Q127 376 115 364 Q103 354 116 315Z"/>
        <path fill="#d55c1a" stroke="none" d="M96 320 Q101 337 93 346 L109 339 L112 322Z"/>
        <path d="M55 365 Q68 357 79 357 M73 368 L85 364 M97 366 L106 367" stroke="#ffe597" strokeWidth="2"/>
        <path d="M66 369 Q72 364 75 364 M95 371 L99 367" stroke="#b0461d" strokeWidth="1.8"/>
      </g>
    </defs>
    <use href={ref('foot')}/>
    <use href={ref('foot')} transform="translate(296 -2) scale(-1 1)"/>
    <g className="breath">
      <path fill={paint('down')} d="M128 174 C131 194 100 188 78 219 Q65 242 80 273 Q65 315 118 322 Q134 331 157 320 Q205 333 226 308 Q238 293 220 257 Q237 215 198 201 C182 196 173 186 174 174Z"/>
      <path fill="#c6d3ec" stroke="none" d="M82 282 Q92 314 142 306 L133 312 Q194 323 226 290 Q226 325 157 317 Q138 328 118 319 Q77 311 82 282Z"/>
      <path d="M139 202 Q122 220 127 239 M168 226 Q173 218 172 208" stroke="#fff" strokeWidth="4"/>
      <g className="ribbon">
        <path fill={paint('silk')} d="M103 265 C54 274 30 263 8 299 Q36 293 41 311 Q68 310 96 282 Q72 306 61 332 Q74 322 88 336 Q96 304 112 277Z"/>
        <path d="M21 291 Q42 277 72 278 M81 317 L90 298" stroke="#ffdda6" strokeWidth="2.4"/>
        <path d="M69 305 Q80 287 98 277" strokeWidth="3" opacity=".58"/>
      </g>
      <path fill={paint('silk')} d="M93 253 Q141 280 218 250 Q245 272 213 287 Q157 316 97 282Z"/>
      <path d="M121 271 Q174 288 222 260 M126 281 Q149 295 173 293" strokeWidth="3" opacity=".45"/>
      <path d="M119 265 Q165 278 210 258" stroke="#fff3ba" strokeWidth="2"/>
      <path fill={paint('silk')} d="M88 262 Q111 242 120 265 Q112 283 91 279 Q83 274 88 262Z"/>
      <path d="M98 276 Q98 265 111 262" strokeWidth="3"/>
      <path d="M91 263 Q97 255 106 256" strokeWidth="2" stroke="#ffe495"/>
      <g className="folded">
        <path fill={paint('wing')} d="M101 196 C65 195 29 215 21 239 Q18 251 32 246 Q28 272 48 261 Q54 277 66 266 Q75 268 83 255 Q103 261 107 240 L100 221Z"/>
        <path d="M32 246 L39 237 M48 261 L53 249 M66 266 L70 257 M83 255 L85 246" strokeWidth="2.4"/>
        <path d="M34 254 Q36 262 42 259 M54 264 Q57 268 62 266 M90 249 L95 247" stroke="#8fa9dc" strokeWidth="2"/>
        <path fill={paint('ivory')} d="M104 196 Q116 208 101 225 Q98 229 94 231 Q112 252 92 250 Q82 248 78 242 Q72 266 64 243 Q48 261 51 241 Q27 254 39 230 Q59 198 104 196Z" stroke="none"/>
        <path d="M25 242 Q44 210 77 203" stroke="#ffe7aa" strokeWidth="3"/>
        <path fill="#c4d2ec" stroke="none" d="M42 237 Q53 234 64 221 Q52 241 55 245 Q66 241 73 226 Q68 245 70 248 Q76 243 78 234 Q86 246 101 244 Q102 251 92 250 Q82 248 78 242 Q72 266 64 243 Q48 261 51 241 Q30 253 39 233Z"/>
        <path d="M103 196 C116 198 112 218 98 229 Q112 244 102 252" strokeWidth="3.5"/>
      </g>
      <g className="salute">
        <path fill={paint('silver')} d="M288 169 Q334 123 331 76 Q354 57 358 27 C397 78 352 149 304 179Z"/>
        <path fill="#fdfcf8" stroke="none" d="M334 77 Q356 57 358 34 Q365 65 339 104Z"/>
        <path fill="#8195bf" stroke="none" opacity=".66" d="M294 168 Q332 145 352 87 Q349 124 302 175Z"/>
        <path d="M306 175 Q381 112 362 42" stroke="#fff" strokeWidth="3.3"/>
        <path d="M264 229 C327 229 322 173 284 160 Q268 155 271 169 Q293 171 296 193 Q298 213 263 216Z" fill={paint('gold')}/>
        <path d="M276 164 Q292 164 304 184 M274 224 Q294 222 303 209" stroke="#fff9bd" strokeWidth="2.5"/>
        <path fill={paint('wing')} d="M189 198 C218 197 258 158 281 177 Q300 192 286 202 Q283 220 273 216 Q270 231 255 228 Q240 241 229 232 Q214 242 201 219Z"/>
        <path d="M286 202 L281 199 M273 216 L265 212 M255 228 L248 221 M229 232 L226 225" strokeWidth="2.8"/>
        <path d="M283 188 Q289 196 284 199 M270 211 L275 212 M240 231 L244 229" stroke="#97b1ee" strokeWidth="2.2"/>
        <circle cx="264" cy="229" r="8" fill={paint('pearl')} strokeWidth="3"/>
        <path fill={paint('ivory')} d="M190 200 C223 195 262 162 275 179 Q277 187 263 189 Q278 207 251 202 Q262 229 235 214 Q230 239 218 222 Q205 233 190 210Z" stroke="none"/>
        <path d="M191 201 Q223 194 248 180" stroke="#ffedb9" strokeWidth="3"/>
        <path fill="#bdcdeb" stroke="none" d="M193 210 Q207 219 221 211 Q228 224 232 206 Q249 216 242 199 Q256 204 263 197 L251 202 Q262 229 235 214 Q230 239 218 222 Q205 233 193 210Z"/>
        <path d="M190 200 Q185 209 198 220" strokeWidth="3.6"/>
      </g>
      <g className="head">
        <image href={portrait} onLoad={() => setLoaded(true)} width="380" height="384" clipPath={paint('portrait')}/>
        <g strokeWidth="1.5">
          <path d="M50 92 C99 100 113 27 150 22 Q164 21 180 40 Q208 66 232 55 Q227 73 207 73 Q164 55 111 80 L85 82 Q77 98 65 106Z" fill={paint('felt')} stroke="none"/>
          <path d="M43 40 Q55 37 71 47 M63 21 Q75 20 85 34 M47 62 Q54 58 61 59" stroke="#fff"/>
          <path d="M74 71 Q86 46 106 36" stroke="#92bbff" opacity=".8"/>
          <use href={ref('trim')} stroke={paint('gold')} strokeWidth="6"/>
          <use href={ref('trim')} stroke="#fff9bc" transform="translate(0 -2)" opacity=".9"/>
          <path d="M48 94 C90 97 111 56 128 38 Q149 9 177 40 Q207 70 231 57" stroke="#ffc65d" strokeDasharray="2.2 3.2"/>
          <path d="M114 81 Q151 62 195 72" stroke="#7798d2" opacity=".75"/>
          <use href={ref('sprig')} transform="translate(130 66) rotate(162) scale(.53)"/>
          <use href={ref('sprig')} transform="translate(171 60) rotate(8) scale(.53)"/>
          <use href={ref('stitch')} transform="translate(103 78) scale(.5)"/>
          <use href={ref('stitch')} transform="translate(196 62) scale(.46)"/>
          <use href={ref('pin')} transform="translate(44 86) scale(.56)"/>
          <use href={ref('pin')} transform="translate(235 49) scale(.56)"/>
        </g>
      </g>
    </g>
  </svg>;
}
