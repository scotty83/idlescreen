const q = (s) => document.querySelector(s);
const board = q('.board'), story = q('.story'), screen = q('.screen');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v) => Math.max(0, Math.min(1, v));
const lerp = (a,b,t) => a+(b-a)*t;
const smooth = (t) => { t=clamp(t); return t*t*(3-2*t); };
const phase=(p,a,b)=>smooth((p-a)/(b-a));
const colors={1:'#ee352e',2:'#ee352e',3:'#ee352e',4:'#00933c',5:'#00933c',6:'#00933c',7:'#b933ad',A:'#0039a6',C:'#0039a6',E:'#0039a6',B:'#ff6319',D:'#ff6319',F:'#ff6319',M:'#ff6319',G:'#6cbe45',J:'#996633',Z:'#996633',L:'#a7a9ac',N:'#fccc0a',Q:'#fccc0a',R:'#fccc0a',W:'#fccc0a',S:'#808183'};
const routes=['1','2','3','4','5','6','7','A','C','E','B','D','F','M','G','J','Z','L','N','Q','R','W','S'];
q('.linechips').innerHTML=routes.map(l=>`<span class="bullet off" data-line="${l}" style="background:${colors[l]};color:${'NQRWLG'.includes(l)?'#111':'white'}">${l}</span>`).join('');
document.querySelectorAll('[data-crop]').forEach(el=>{const [x,y,w,h]=el.dataset.crop.split(',').map(Number);Object.assign(el.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px',backgroundPosition:`-${x}px -${y}px`});});
new ResizeObserver(()=>{board.style.transform=`scale(${screen.clientWidth/1920})`;}).observe(screen);
const chapters=[
{title:'Your day, at a glance.',copy:'The things you check, together on your board.',detail:'Weather, trains, markets, and a little room for something beautiful.'},
{title:'Make it yours.',copy:'Settings opens. Your subway lines are selected.',detail:'Settings → Commute → Subway. Choose your lines, then save.'},
{title:'Everything in its place.',copy:'The pencil opens the editor. A card moves into place.',detail:'Rearrange the board to put your most useful widgets within easy reach.'},
{title:'Take a closer look.',copy:'Weather opens to show the next 24 hours.',detail:'The forecast fills the board, then the demonstration returns to the dashboard.'}
];
const stops=[0,.33,.63,.90];let current=-1,frame=0,manual=0;
function setChapter(n){if(current===n)return;current=n;q('#chapter-title').textContent=chapters[n].title;q('#chapter-copy').textContent=chapters[n].copy;q('.mobile-detail').textContent=chapters[n].detail;document.querySelectorAll('[data-chapter]').forEach((b,i)=>{if(i===n)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current');});}
function marker(x,y,show,pulse=false){const el=q('.touch-marker');el.style.left=x+'px';el.style.top=y+'px';el.style.opacity=show?'1':'0';el.style.transform=`translate(-50%,-50%) scale(${pulse?.75:1})`;}
function markerAt(selector, pulse=false) { const r=q(selector).getBoundingClientRect(), b=board.getBoundingClientRect(), scale=b.width/1920; marker((r.x+r.width/2-b.x)/scale,(r.y+r.height/2-b.y)/scale,true,pulse); }
let lastRoutes='', lastDetail='';
function draw(p){
const settingsOn=p>=.13&&p<.53,subwayOn=p>=.25;const n=p<.13?0:p<.56?1:p<.78?2:3;setChapter(n);
q('.settings-scene').style.opacity=settingsOn?'1':'0';
q('.commute-items').style.display=p>=.21?'block':'none';
q('.display-pane').style.display=subwayOn?'none':'block';q('.subway-pane').style.display=subwayOn?'block':'none';
q('.display-nav').classList.toggle('active',!subwayOn);q('.subway-nav').classList.toggle('active',subwayOn);
const selected=p>=.43?['4','5','6']:p>=.37?['4','5']:['4'];
let detail=chapters[n].detail;
if(n===1){ const action=p<.21?'The gear opens Settings.':p<.25?'Commute opens, then Subway.':p<.37?'The 4 line is selected.':p<.43?'The 5 line is added.':p<.53?'The 6 line is added. Ready to save.':'Saved. The board now shows your three lines.'; detail=action+(p>=.25?'<div class="mobile-routes">'+selected.map(l=>'<span class="bullet">'+l+'</span>').join('')+'</div>':''); }
if(detail!==lastDetail){ q('.mobile-detail').innerHTML=detail;lastDetail=detail; }
q('.screen').setAttribute('aria-label',chapters[n].title+' '+detail.replace(/<[^>]*>/g,' '));
document.querySelectorAll('[data-line]').forEach(el=>{const on=selected.includes(el.dataset.line);el.classList.toggle('off',!on);el.classList.toggle('chosen',on);});
const shown=p>=.53?['4','5','6']:['4'];const key=shown.join();if(key!==lastRoutes){lastRoutes=key;q('#subway-rows').innerHTML=shown.map(l=>`<div class="subway-row"><span class="bullet">${l}</span><span>Good Service</span></div>`).join('');}
const editing=p>=.59&&p<.74;board.classList.toggle('editing',editing);
const move=phase(p,.63,.70);q('.weather').style.transform=`translateX(${930*move}px)`;q('.landscape').style.transform=`translateX(${-465*move}px)`;
const zoom=phase(p,.82,.88)*(1-phase(p,.95,.985));q('.forecast').style.opacity=String(zoom);q('.forecast').style.transform=reduced.matches?'none':`scale(${lerp(.28,1,zoom)})`;q('.forecast').style.transformOrigin='72% 36%';
marker(0,0,false);
if(!reduced.matches){
if(p>=.08&&p<.13)markerAt('.gear',p>.115);
else if(p>=.16&&p<.22)markerAt('.commute-nav',p>.20);
else if(p>=.22&&p<.27)markerAt('.subway-nav',p>.245);
else if(p>=.29&&p<.37)markerAt('[data-line="5"]',p>.345);
else if(p>=.38&&p<.44)markerAt('[data-line="6"]',p>.425);
else if(p>=.47&&p<.53)markerAt('.save',p>.515);
else if(p>=.56&&p<.60)markerAt('.pencil',p>.585);
else if(p>=.62&&p<.72)marker(lerp(255,1185,move),360,true);
else if(p>=.72&&p<.75)markerAt('.edit-label',p>.735);
else if(p>=.79&&p<.85)marker(1190,350,true,p>.815);
else if(p>=.935&&p<.96)marker(1000,600,true,p>.95);
}
}
function update(){frame=0;const rect=story.getBoundingClientRect(); if(innerWidth>700){const budget=screen.offsetTop+q('.story-footer').offsetHeight+40;screen.style.setProperty('--screen-max-width',Math.max(230,innerHeight-Math.max(0,rect.top)-budget)*16/9+'px');}else{screen.style.removeProperty('--screen-max-width');} const span=story.offsetHeight-innerHeight;draw(reduced.matches?manual:clamp(-rect.top/span));}
function schedule(){if(!frame)frame=requestAnimationFrame(update);}
addEventListener('scroll',schedule,{passive:true});addEventListener('resize',schedule);reduced.addEventListener('change',schedule);
document.querySelectorAll('[data-chapter]').forEach(b=>b.addEventListener('click',()=>{const i=Number(b.dataset.chapter);if(reduced.matches){manual=[0,.46,.71,.90][i];draw(manual);}else{const y=story.getBoundingClientRect().top+scrollY+stops[i]*(story.offsetHeight-innerHeight);scrollTo({top:y,behavior:'instant'});schedule();}}));
update();
