/* Hero Formation Planner — State 3475 */
(() => {
 'use strict';
 const $=id=>document.getElementById(id);
 const roster=[
 ["Hank",15,"Infantry","Legendary"],["Elif",14,"Infantry","Legendary"],["Gisela",13,"Infantry","Legendary"],["Hervor",12,"Infantry","Legendary"],["Eleonora",11,"Infantry","Legendary"],["Gregory",10,"Infantry","Legendary"],["Magnus",9,"Infantry","Legendary"],["Gatot",8,"Infantry","Legendary"],["Edith",7,"Infantry","Legendary"],["Wu Ming",6,"Infantry","Legendary"],["Hector",5,"Infantry","Legendary"],["Ahmose",4,"Infantry","Legendary"],["Logan",3,"Infantry","Legendary"],["Flint",2,"Infantry","Legendary"],["Jeronimo",1,"Infantry","Legendary"],["Natalia",1,"Infantry","Legendary"],["Sergey",0,"Infantry","Epic"],["Eugene",0,"Infantry","Rare"],["Smith",0,"Infantry","Rare"],
 ["Estrella",15,"Lancer","Legendary"],["Dominic",14,"Lancer","Legendary"],["Flora",13,"Lancer","Legendary"],["Karol",12,"Lancer","Legendary"],["Lloyd",11,"Lancer","Legendary"],["Freya",10,"Lancer","Legendary"],["Fred",9,"Lancer","Legendary"],["Sonya",8,"Lancer","Legendary"],["Gordon",7,"Lancer","Legendary"],["Renee",6,"Lancer","Legendary"],["Norah",5,"Lancer","Legendary"],["Reina",4,"Lancer","Legendary"],["Mia",3,"Lancer","Legendary"],["Philly",2,"Lancer","Legendary"],["Molly",1,"Lancer","Legendary"],["Jessie",0,"Lancer","Epic"],["Ling Shuang",0,"Lancer","Epic"],["Patrick",0,"Lancer","Epic"],["Walis Bokan",0,"Lancer","Epic"],["Charlie",0,"Lancer","Rare"],
 ["Viveca",15,"Marksman","Legendary"],["Cara",14,"Marksman","Legendary"],["Vulcanus",13,"Marksman","Legendary"],["Ligeia",12,"Marksman","Legendary"],["Rufus",11,"Marksman","Legendary"],["Blanchette",10,"Marksman","Legendary"],["Xura",9,"Marksman","Legendary"],["Hendrik",8,"Marksman","Legendary"],["Bradley",7,"Marksman","Legendary"],["Wayne",6,"Marksman","Legendary"],["Gwen",5,"Marksman","Legendary"],["Lynn",4,"Marksman","Legendary"],["Greg",3,"Marksman","Legendary"],["Alonso",2,"Marksman","Legendary"],["Zinman",1,"Marksman","Legendary"],["Bahiti",0,"Marksman","Epic"],["Gina",0,"Marksman","Epic"],["Jasser",0,"Marksman","Epic"],["Seo-yoon",0,"Marksman","Epic"],["Cloris",0,"Marksman","Rare"],
 ["Aiden",17,"Infantry","Legendary"],["Jordan",18,"Infantry","Legendary"],["Balor",19,"Infantry","Legendary"],["Bertha",17,"Lancer","Legendary"],["Nikola",18,"Lancer","Legendary"],["Luca",19,"Lancer","Legendary"],["Eleanor",17,"Marksman","Legendary"],["Aisha",18,"Marksman","Legendary"],["Aurora",19,"Marksman","Legendary"],["Seigel",16,"Infantry","Legendary"],["Ursar",16,"Lancer","Legendary"],["Aisling",16,"Marksman","Legendary"]
 ].map(([name,gen,type,rarity])=>({name,gen,type,rarity}));
 const key='state3475.heroFormation.v1';
 let owned={};
 try{owned=JSON.parse(localStorage.getItem(key)||'{}')||{};}catch(_){owned={};}
 const save=()=>{try{localStorage.setItem(key,JSON.stringify(owned));}catch(_){}};
 const score=(h,mode)=>mode==='joiner'?(Number(owned[h.name]?.stars||0)*100)+(h.gen*3)+(h.rarity==='Legendary'?12:h.rarity==='Epic'?5:0):(h.gen*100)+(Number(owned[h.name]?.stars||0)*18)+(h.rarity==='Legendary'?12:h.rarity==='Epic'?5:0);
 const selected=()=>roster.filter(h=>owned[h.name]?.owned);
 const lineup=(mode)=>{
  const list=selected();
  const chosen=['Infantry','Lancer','Marksman'].map(type=>list.filter(h=>h.type===type).sort((a,b)=>score(b,mode)-score(a,mode))[0]).filter(Boolean);
  const extras=list.filter(h=>!chosen.includes(h)).sort((a,b)=>score(b,mode)-score(a,mode));
  while(chosen.length<3&&extras.length)chosen.push(extras.shift());
  return chosen.slice(0,3).map(h=>({...h,score:score(h,mode)}));
 };
 const renderForm=(id,title,arr)=>{
  const el=$(id);if(!el)return;
  el.innerHTML='<h3>'+title+'</h3>'+(arr.length?arr.map((h,i)=>'<div class="hf-slot"><div><strong>'+(i+1)+'. '+h.name+'</strong><small>'+h.type+' · Gen '+h.gen+' · '+(owned[h.name]?.stars||0)+'★</small></div><span class="hf-score">Power '+Math.round(h.score).toLocaleString('en-US')+'</span></div>').join(''):'<div class="hf-empty">No owned heroes yet. Mark heroes as OWNED to build this formation.</div>');
 };
 const render=()=>{
  const q=($('hfSearch')?.value||'').trim().toLowerCase(),g=$('hfGeneration')?.value||'all',c=$('hfClass')?.value||'all';
  const list=roster.filter(h=>(!q||h.name.toLowerCase().includes(q))&&(g==='all'||String(h.gen)===g)&&(c==='all'||h.type===c));
  $('hfRoster').innerHTML=list.map(h=>{
   const state=owned[h.name]||{owned:false,stars:0},on=!!state.owned;
   return '<div class="hf-hero '+(on?'owned':'')+'"><div><div class="hf-hero-name">'+h.name+'</div><div class="hf-hero-meta">Gen '+h.gen+' · '+h.type+' · '+h.rarity+'</div></div><button type="button" class="hf-owned" data-own="'+h.name+'">'+(on?'✓ OWNED':'+ OWNED')+'</button><label class="hf-stars">Star level <select data-star="'+h.name+'" '+(!on?'disabled':'')+'>'+[0,1,2,3,4,5].map(n=>'<option value="'+n+'" '+(Number(state.stars)===n?'selected':'')+'>'+n+' Star'+(n===1?'':'s')+'</option>').join('')+'</select></label></div>';
  }).join('');
  const count=selected().length;
  $('hfSummary').textContent=count+' / '+roster.length+' heroes owned · '+['Infantry','Lancer','Marksman'].map(t=>t+': '+selected().filter(h=>h.type===t).length).join(' · ');
  renderForm('hfRally','Rally Formation',lineup('rally'));
  renderForm('hfJoiner','Joiner Formation',lineup('joiner'));
 };
 const init=()=>{
  if(!$('hfRoster')||$('hfRoster').dataset.ready)return;
  $('hfRoster').dataset.ready='1';
  [...new Set(roster.map(h=>h.gen))].sort((a,b)=>b-a).forEach(g=>{const o=document.createElement('option');o.value=String(g);o.textContent='Generation '+g;$('hfGeneration').appendChild(o);});
  ['hfSearch','hfGeneration','hfClass'].forEach(id=>$(id).addEventListener(id==='hfSearch'?'input':'change',render));
  $('hfRoster').addEventListener('click',e=>{const b=e.target.closest('[data-own]');if(!b)return;const n=b.dataset.own;owned[n]=owned[n]||{owned:false,stars:0};owned[n].owned=!owned[n].owned;save();render();});
  $('hfRoster').addEventListener('change',e=>{const s=e.target.closest('[data-star]');if(!s)return;const n=s.dataset.star;owned[n]=owned[n]||{owned:true,stars:0};owned[n].stars=Number(s.value);save();render();});
  $('hfReset').addEventListener('click',()=>{if(!confirm('Reset all owned heroes and star levels?'))return;owned={};save();render();});
  $('hfCopy').addEventListener('click',async()=>{
   const text=['STATE 3475 — HERO FORMATIONS','RALLY',...lineup('rally').map((h,i)=>(i+1)+'. '+h.name+' ('+h.type+', '+owned[h.name].stars+'★)'),'JOINER',...lineup('joiner').map((h,i)=>(i+1)+'. '+h.name+' ('+h.type+', '+owned[h.name].stars+'★)')].join('\n');
   try{await navigator.clipboard.writeText(text);$('hfCopyStatus').textContent='Copied!';}catch(_){$('hfCopyStatus').textContent='Clipboard unavailable on this browser.';}
  });
  render();
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
