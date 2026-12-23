export function diagram(steps: string[]) {
  // 步驟只進入文字節點，不插入 script 或屬性。
  const rows = steps.map((s, i) => `<li><svg aria-hidden="true" width="48" height="48">
    <circle cx="24" cy="24" r="17"/><circle class="ring" cx="24" cy="24" r="22" pathLength="1"/>
    <text x="24" y="30" text-anchor="middle">${i + 1}</text></svg>
    <span>${s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</span></li>`).join("")
  return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Show Me</title><style>
:root{color-scheme:light dark;--bg:#19232c;--ink:#e6eef2;--accent:#9ce0c9;--line:#617889}
@media(prefers-color-scheme:light){:root{--bg:#f5f8fa;--ink:#213747;--accent:#146857;--line:#80949c}}
body{background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,sans-serif;margin:0 auto;max-width:36rem;padding:0 5%}
header,footer{position:sticky;z-index:1;background:var(--bg);display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;padding:16px 0}
header{top:0;font-size:18px}footer{bottom:0}ol{padding:0;margin:0}
li{display:flex;align-items:center;gap:14px;min-height:96px;position:relative;scroll-margin:80px 0 130px}
li:not(:last-child):before{content:"";position:absolute;top:50%;left:23px;height:100%;width:2px;background:var(--line)}
span{overflow-wrap:anywhere;padding:12px 0}svg{position:relative;flex:none;background:var(--bg)}
circle{fill:none;stroke:var(--line)}text{fill:var(--ink)}.ring{stroke:var(--accent);stroke-width:3;stroke-dasharray:1;stroke-dashoffset:1}
li[aria-current] .ring{stroke-dashoffset:0}li[aria-current]{font-weight:650;color:var(--accent)}
@media(prefers-reduced-motion:no-preference){.ring{transition:stroke-dashoffset .6s}}
button{font:inherit;flex:auto;min-height:42px;border-radius:7px;background:none;color:inherit;border:1px solid var(--line);cursor:pointer}
#play{background:var(--accent);color:var(--bg)}button:disabled{opacity:.5;cursor:default}
</style><header><strong>流程圖解</strong><output></output></header><ol>${rows}</ol>
<footer><button id="prev">上一步</button><button id="play">播放</button><button id="next">下一步</button><button id="again">重播</button></footer>
<script>
const rows=document.querySelectorAll('li'), [prev,play,next,again]=document.querySelectorAll('button')
let index=0, timer
function show(i, running=false){
  clearTimeout(timer)
  timer=null
  rows[index].removeAttribute('aria-current')
  index=i
  rows[i].setAttribute('aria-current','step')
  rows[i].scrollIntoView({block:'nearest'})
  prev.disabled=i===0
  next.disabled=i===rows.length-1
  if(running && !next.disabled) timer=setTimeout(()=>show(i+1,true),2000)
  play.textContent=timer?'暫停':next.disabled?'已完成':i?'繼續':'播放'
  play.disabled=next.disabled
  document.querySelector('output').textContent=(i+1)+' / '+rows.length
}
prev.onclick=()=>show(index-1)
next.onclick=()=>show(index+1)
play.onclick=()=>show(index,!timer)
again.onclick=()=>show(0,true)
document.onvisibilitychange=()=>{if(document.hidden)show(index)}
show(0,!matchMedia('(prefers-reduced-motion: reduce)').matches)
</script></html>`
}
