// Decorative invitation artwork. Repeated motifs share SVG definitions.
const arch = "M30 520V238Q30 86 219 59Q270 51 300 15Q330 51 381 59Q570 86 570 238V520Z";

export function WeddingGarden() {
  return (
    <svg className="wedding-garden" viewBox="-22 0 644 565" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id="garden-window"><path d={arch} /></clipPath>
        <linearGradient id="dusk" x2="0" y2="1">
          <stop stopColor="#dca58d" /><stop offset=".53" stopColor="#ffdfa5" /><stop offset="1" stopColor="#fff1ce" />
        </linearGradient>
        <linearGradient id="linen-fold" x2="1" y2="0" spreadMethod="reflect" gradientTransform="scale(.07 1)">
          <stop stopColor="#eed4ae" /><stop offset="1" stopColor="#ffefcf" />
        </linearGradient>
        <g id="rose">
          {Array.from({length:8},(_,i)=><ellipse key={i} cy="-4" rx="3.5" ry="5" fill="currentColor" transform={`rotate(${i*45})`} />)}
          <circle r="4.6" fill="none" stroke="#e7ac75" /><circle r="2.4" fill="#ffcf75" />
        </g>
        <g id="frond">
          <path d="M0 0Q-2 -42 10 -88" fill="none" stroke="currentColor" strokeWidth="2" />
          {[0,1,2,3,4].map(i=><g key={i} transform={`translate(${i*i*.34} ${-i*15}) scale(${1-i*.08})`} fill="currentColor">
            <path d="M0 -7Q-29 -5 -31 -34Q-6 -32 0 -7M0 -1Q27 0 32 -29Q10 -28 0 -1" />
            <path d="M0 -7L-27 -29M0 -1L28 -25" stroke="#e1c790" opacity=".6" />
          </g>)}
          <path d="M7 -70Q-4 -88 16 -108Q26 -87 7 -70" fill="currentColor" />
        </g>
        <g id="posy">
          {[-70,-40,-12,23,60,82].map(a=><use key={a} href="#frond" transform={`rotate(${a}) scale(.28)`} color="#536444" />)}
          <use href="#rose" x="-17" y="-6" color="#fff5d5" />
          <use href="#rose" x="-5" y="-18" color="#aa3140" />
          <use href="#rose" x="9" y="-12" color="#e18a69" />
          <use href="#rose" x="19" y="-3" color="#ffedd0" />
          <use href="#rose" y="-4" color="#86192f" />
        </g>
        <g id="tower">
          <path d="M-31 0V-80H31V0M-37 -80H37L30 -86H-30Z" fill="currentColor" />
          <path d="M-28 -87C-33 -115 -3 -112 0 -134C3 -112 33 -115 28 -87Z" fill="currentColor" />
          <path d="M0 -134V-145" stroke="currentColor" strokeWidth="2" />
          {[-18,0,18].map(x=><path key={x} transform={`translate(${x} 0)`} d="M-6 -42V-62Q-6 -69 0 -73Q6 -69 6 -62V-42Z" fill="#ffe4ae" />)}
          <path d="M-31 -38H31M-31 -34H31" stroke="#ffe4ae" />
        </g>
        <g id="chair" stroke="#9e623a" strokeWidth="3" fill="#d4a264">
          <path d="M-17 42V-7Q-17 -23 0 -23Q17 -23 17 -7V42M-17 12H17" />
          <rect x="-12" y="-17" width="24" height="26" rx="10" fill="#fff1d2" strokeWidth="1.5"/>
        </g>
        <g id="banquet">
          <ellipse cy="62" rx="99" ry="15" fill="#6f3323" opacity=".2"/>
          {[-60,-20,20,60].map(x=><use key={x} href="#chair" x={x} y="-15" />)}
          <path d="M-83 0L-89 57Q-84 76 0 76T89 57L83 0" fill="url(#linen-fold)" stroke="#cda77e"/>
          <ellipse rx="84" ry="20" fill="#fff4d7" stroke="#cda77e" />
          {[-60,-36,36,60].map(x=><g key={x} transform={`translate(${x} ${Math.abs(x)===60?0:10})`}>
            <ellipse rx="12" ry="3.5" fill="#fff" stroke="#ce9755"/>
            <path d="M-6 0H6" stroke="#902738" strokeWidth="3"/>
            <path d="M8 -4V-13M4 -16H12Q12 -8 8 -9Q4 -8 4 -16" fill="#ffe7ad" stroke="#b0783a"/>
          </g>)}
          <path d="M-11 -15H11L6 1H-6Z" fill="#ba7e39"/>
          <use href="#posy" y="-13"/>
          {[-74,-30,30,74].map(x=><use key={x} href="#chair" x={x} y={Math.abs(x)===74?29:46} />)}
        </g>
        <g id="border-garden">
          <use href="#tower" transform="translate(92 302) scale(1.22)" color="#b97559"/>
          <use href="#tower" transform="translate(156 306) scale(.74)" color="#cb875f"/>
          <path d="M0 309V182Q72 163 85 257Q147 231 169 309" fill="#7d8254" />
          {[45,100,145,180].map((x,i)=><path key={x} d="M0 0C-31 -7 -7 -106 0 -136C7 -106 31 -7 0 0" transform={`translate(${x} 321) scale(${1.2-i*.19})`} fill="#455b40" />)}
          <path d="M0 309Q95 294 220 316V340H0" fill="#273f32" />
        </g>
        <g id="foreground">
          {[-14,0,15,33,61,75].map((a,i)=><use key={a} href="#frond" transform={`translate(53 519) rotate(${a}) scale(${i%2?1.14:1.55})`} color={i%2?"#244438":"#657046"}/>)}
          <use href="#posy" transform="translate(73 517) rotate(13) scale(1.9)"/>
          <use href="#posy" transform="translate(44 467) rotate(55) scale(1.3)"/>
        </g>
      </defs>
      <path d={arch} fill="var(--paper)" stroke="var(--gold)" strokeWidth="15" />
      <path d={arch} fill="none" stroke="var(--ivory)" strokeWidth="12" />
      <g clipPath="url(#garden-window)">
        <rect width="600" height="550" fill="url(#dusk)" />
        <circle cx="300" cy="151" r="52" fill="#fff7cf" />
        <path d="M0 223Q94 167 178 204L290 241Q454 140 600 214V307H0" fill="#d79770" opacity=".5"/>
        <path d="M0 245L143 239Q261 184 396 248L600 194V312H0" fill="#b97463" opacity=".44"/>
        <use href="#border-garden"/><use href="#border-garden" transform="translate(600) scale(-1 1)"/>
        <path d="M0 322H600V550H0" fill="#deb17d"/>
        {Array.from({length:17},(_,i)=><path key={i} d={`M300 274L${i*92-436} 540`} stroke="#c79665"/>)}
        <path d="M0 351H600M0 386H600M0 441H600M0 516H600" stroke="#c79665" />
        <path d="M266 343H334L406 540H194Z" fill="#a33a39"/>
        <path d="M269 343L206 540M331 343L394 540" stroke="#eebb72" strokeWidth="3" />
        {[1,-1].map(side=><g key={side} transform={side===1?"":"translate(600) scale(-1 1)"}>
          <path d="M0 59Q140 220 300 55" stroke="#95613d" fill="none"/>
          {Array.from({length:15},(_,i)=>{
            const t=i/15;
            return <circle key={i} cx={280*t+20*t*t} cy={59+322*t-326*t*t} r="3.2" fill="#fffad0" stroke="#d8a158"/>;
          })}
          <path d="M0 29Q136 98 198 199L170 209Q65 172 0 95" fill="#91223b" />
          <path d="M0 55Q66 142 186 202" fill="none" stroke="#dda65d" strokeWidth="3"/>
        </g>)}
        <path d="M185 204H415V328H185Z" fill="#ffedc8"/>
        <path d="M230 327V265Q230 228 300 204Q370 228 370 265V327" fill="#e0a077" stroke="#c78843" strokeWidth="4"/>
        <path d="M246 321V269Q246 238 300 220Q354 238 354 269V321" fill="#fce3bb" stroke="#ffefcd" strokeWidth="4"/>
        <path d="M179 198H421V328H388Q378 285 406 267Q356 259 300 210Q244 259 194 267Q222 285 212 328H179Z" fill="#801c33"/>
        <path d="M185 203H415M188 265Q244 252 300 203Q356 252 412 265" fill="none" stroke="#d9a563" strokeWidth="3"/>
        {Array.from({length:9},(_,i)=><use key={i} href="#posy" transform={`translate(${184+i*29} 213) scale(.78)`}/>)}
        {[188,412].map(x=><use key={x} href="#posy" x={x} y="276"/>)}
        <rect x="164" y="324" width="272" height="13" fill="#aa653b"/>
        <rect x="157" y="337" width="286" height="9" fill="#c17d49"/>
        <rect x="149" y="346" width="302" height="6" fill="#f2c488"/>
        <use href="#chair" x="278" y="293"/><use href="#chair" x="322" y="293"/>
        <path d="M236 295H364V326H236Z" fill="url(#linen-fold)" />
        {[250,275,300,325,350].map(x=><use key={x} href="#posy" transform={`translate(${x} 302) scale(.55)`}/>)}
        <use href="#banquet" transform="translate(103 337) scale(.8)"/>
        <use href="#banquet" transform="translate(497 337) scale(.8)"/>
        <use href="#banquet" transform="translate(123 429) scale(1.18)"/>
        <use href="#banquet" transform="translate(477 429) scale(1.18)"/>
      </g>
      <path d={arch} stroke="var(--gold)" strokeWidth="3" fill="none"/>
      <use href="#foreground"/><use href="#foreground" transform="translate(600) scale(-1 1)"/>
    </svg>
  );
}
