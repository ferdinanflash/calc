/* Hero Formation Planner — skill-aware State 3475 */
(() => {
 'use strict';
 const $=id=>document.getElementById(id);
 const roster=[
 ["Hank",15,"Infantry","Legendary"],["Elif",14,"Infantry","Legendary"],["Gisela",13,"Infantry","Legendary"],["Hervor",12,"Infantry","Legendary"],["Eleonora",11,"Infantry","Legendary"],["Gregory",10,"Infantry","Legendary"],["Magnus",9,"Infantry","Legendary"],["Gatot",8,"Infantry","Legendary"],["Edith",7,"Infantry","Legendary"],["Wu Ming",6,"Infantry","Legendary"],["Hector",5,"Infantry","Legendary"],["Ahmose",4,"Infantry","Legendary"],["Logan",3,"Infantry","Legendary"],["Flint",2,"Infantry","Legendary"],["Jeronimo",1,"Infantry","Legendary"],["Natalia",1,"Infantry","Legendary"],["Sergey",0,"Infantry","Epic"],["Eugene",0,"Infantry","Rare"],["Smith",0,"Infantry","Rare"],
 ["Estrella",15,"Lancer","Legendary"],["Dominic",14,"Lancer","Legendary"],["Flora",13,"Lancer","Legendary"],["Karol",12,"Lancer","Legendary"],["Lloyd",11,"Lancer","Legendary"],["Freya",10,"Lancer","Legendary"],["Fred",9,"Lancer","Legendary"],["Sonya",8,"Lancer","Legendary"],["Gordon",7,"Lancer","Legendary"],["Renee",6,"Lancer","Legendary"],["Norah",5,"Lancer","Legendary"],["Reina",4,"Lancer","Legendary"],["Mia",3,"Lancer","Legendary"],["Philly",2,"Lancer","Legendary"],["Molly",1,"Lancer","Legendary"],["Jessie",0,"Lancer","Epic"],["Ling Shuang",0,"Lancer","Epic"],["Patrick",0,"Lancer","Epic"],["Walis Bokan",0,"Lancer","Epic"],["Charlie",0,"Lancer","Rare"],
 ["Viveca",15,"Marksman","Legendary"],["Cara",14,"Marksman","Legendary"],["Vulcanus",13,"Marksman","Legendary"],["Ligeia",12,"Marksman","Legendary"],["Rufus",11,"Marksman","Legendary"],["Blanchette",10,"Marksman","Legendary"],["Xura",9,"Marksman","Legendary"],["Hendrik",8,"Marksman","Legendary"],["Bradley",7,"Marksman","Legendary"],["Wayne",6,"Marksman","Legendary"],["Gwen",5,"Marksman","Legendary"],["Lynn",4,"Marksman","Legendary"],["Greg",3,"Marksman","Legendary"],["Alonso",2,"Marksman","Legendary"],["Zinman",1,"Marksman","Legendary"],["Bahiti",0,"Marksman","Epic"],["Gina",0,"Marksman","Epic"],["Jasser",0,"Marksman","Epic"],["Seo-yoon",0,"Marksman","Epic"],["Cloris",0,"Marksman","Rare"],
 ["Aiden",17,"Infantry","Legendary"],["Jordan",18,"Infantry","Legendary"],["Balor",19,"Infantry","Legendary"],["Bertha",17,"Lancer","Legendary"],["Nikola",18,"Lancer","Legendary"],["Luca",19,"Lancer","Legendary"],["Eleanor",17,"Marksman","Legendary"],["Aisha",18,"Marksman","Legendary"],["Aurora",19,"Marksman","Legendary"],["Seigel",16,"Infantry","Legendary"],["Ursar",16,"Lancer","Legendary"],["Aisling",16,"Marksman","Legendary"]
 ].map(x=>({name:x[0],gen:x[1],type:x[2],rarity:x[3]}));
 const source=(window.HERO_SKILL_DATA&&window.HERO_SKILL_DATA.heroes)||[];
 const skillMap=new Map(source.map(h=>[h.name.toLowerCase(),h]));
 const key='state3475.heroFormation.v2';
 let owned={};
 try{
  owned=JSON.parse(localStorage.getItem(key)||'null')||JSON.parse(localStorage.getItem('state3475.heroFormation.v1')||'{}')||{};
 }catch(_){owned={};}
 const save=()=>{try{localStorage.setItem(key,JSON.stringify(owned));}catch(_){ }};
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const slug=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 const portraitSources={
  Seigel:'https://gacha-data.com/assets/img/whiteout-survival/50059.webp',
  Ursar:'https://gacha-data.com/assets/img/whiteout-survival/50060.webp',
  Aisling:'https://gacha-data.com/assets/img/whiteout-survival/50061.webp',
  Aiden:'https://gacha-data.com/assets/img/whiteout-survival/50062.webp',
  Bertha:'https://gacha-data.com/assets/img/whiteout-survival/50063.webp',
  Eleanor:'https://gacha-data.com/assets/img/whiteout-survival/50064.webp',
  Jordan:'https://gacha-data.com/assets/img/whiteout-survival/50065.webp',
  Nikola:'https://raw.githubusercontent.com/ferdinanflash/calc/refs/heads/main/images/%E8%8B%B1%E9%9B%84%E5%A4%B4%E5%83%8Ficon%EF%BC%8818%E4%BB%A3%E7%9F%9B%E5%85%B5%EF%BC%89.png',
  Aisha:'https://gacha-data.com/assets/img/whiteout-survival/ds/_roster/hero_bustpic_50067.webp'
 };
 const portrait=h=>portraitSources[h.name]||'https://wostools.net/images/heroes/'+slug(h.name)+'.webp';
 const dataFor=h=>skillMap.get(h.name.toLowerCase())||null;
 const skillsFor=h=>dataFor(h)?.skills||[];
 const stateFor=h=>{const s=owned[h.name]||{};return {owned:!!s.owned,stars:Math.max(0,Math.min(5,Number(s.stars)||0)),skills:s.skills&&typeof s.skills==='object'?s.skills:{}};};
 const maxSkillLevel=(h,index,stars)=>{
  const sk=skillsFor(h)[index];
  if(!sk)return 0;
  return (sk.levels||[]).filter(x=>Number(x.starRequired)<=stars).reduce((m,x)=>Math.max(m,Number(x.level)||0),0);
 };
 const skillLevel=(h,index)=>{
  const st=stateFor(h),max=maxSkillLevel(h,index,st.stars);
  if(Object.prototype.hasOwnProperty.call(st.skills,index))return Math.max(0,Math.min(max,Number(st.skills[index])||0));
  return max;
 };
 const skillInfo=(h,index)=>{
  const sk=skillsFor(h)[index];if(!sk)return null;
  const level=skillLevel(h,index),row=(sk.levels||[]).find(x=>Number(x.level)===level);
  return {skill:sk,level,effects:row?.effects||[]};
 };
 const selected=()=>roster.filter(h=>stateFor(h).owned);
 const expeditionScore=(h,mode)=>{
  const d=dataFor(h),v=d?.expedition;
  if(v)return Number(mode==='defense'?v.defense:v.attack)||0;
  return h.gen*100+stateFor(h).stars*2;
 };
 const captainLineup=mode=>['Infantry','Lancer','Marksman'].map(type=>selected().filter(h=>h.type===type).sort((a,b)=>expeditionScore(b,mode)-expeditionScore(a,mode)||b.gen-a.gen||stateFor(b).stars-stateFor(a).stars)[0]||null);
 const effectValue=(effects,mode)=>{
  const useful=mode==='defense'?['health','defense','damage taken reduction','enemy attack reduction','enemy lethality reduction']:['damage dealt','attack','lethality','enemy defense reduction','damage taken (weakened targets)','extra damage'];
  return (effects||[]).reduce((sum,e)=>{
   const n=String(e.name||'').toLowerCase();
   if(!useful.some(k=>n.includes(k)))return sum;
   const weight=n.includes('damage dealt')?5:n.includes('lethality')?4:n.includes('health')?4:n.includes('damage taken reduction')?4:n.includes('enemy attack reduction')?3:n.includes('enemy defense reduction')?3:n.includes('attack')?2:n.includes('defense')?2:1;
   return sum+(Number(e.amount)||0)*weight;
  },0);
 };
 const isConditional=description=>/chance|every\s+\d|for\s+\d+\s+turn|per\s+\d+\s+attack|when\s|while\s/i.test(description||'');
 const joinerCandidates=mode=>selected().map(h=>{
  const info=skillInfo(h,0),fallback=!info;
  const desc=info?.skill.description||'';
  const effects=info?.effects||[];
  const conditional=isConditional(desc);
  const value=effectValue(effects,mode);
  return {hero:h,level:info?.level??skillLevel(h,0),skill:info?.skill?.name||(fallback?'S1 (manual)':'—'),description:desc,effects,conditional,value,fallback,known:!!info};
 }).filter(x=>x.level>0&&x.value>0).sort((a,b)=>b.level-a.level||Number(a.conditional)-Number(b.conditional)||b.value-a.value||b.hero.gen-a.hero.gen);
 const renderCaptain=mode=>{
  const el=$('hfRally');if(!el)return;
  const arr=captainLineup(mode);
  el.innerHTML='<h3>Rally Captain <span class="hf-tag">3 heroes · all Expedition skills</span></h3>'+arr.map((h,i)=>{
   if(!h)return '<div class="hf-slot"><div><strong>'+(i+1)+'. '+['Infantry','Lancer','Marksman'][i]+'</strong><small>No owned hero for this troop type.</small></div></div>';
   const d=dataFor(h),st=stateFor(h),stat=d?.expedition;
   const skillRows=skillsFor(h).map((sk,idx)=>{
    const info=skillInfo(h,idx);
    const effectText=info.effects.map(e=>e.name+' '+e.amount+'%').join(' · ');
    return '<div class="hf-skill-summary"><b>S'+(idx+1)+' · '+esc(sk.name)+' · Lv '+info.level+'</b><small>'+esc(effectText||'Skill level not set')+'</small></div>';
   }).join('');
   return '<div class="hf-slot hf-captain-slot"><div><strong>'+(i+1)+'. '+esc(h.name)+'</strong><small>'+h.type+' · Gen '+h.gen+' · '+st.stars+'★'+(stat?' · Expedition '+(mode==='defense'?'DEF ':'ATK ')+(stat[mode==='defense'?'defense':'attack']||0)+'%':' · generation estimate only')+'</small>'+skillRows+'</div></div>';
  }).join('')+'<p class="hf-note">Captain uses all Expedition skills of the three selected heroes. Hero stats are sourced where available; skills with chance/turn conditions are shown but not treated as guaranteed bonuses.</p>';
 };
 const renderJoiners=mode=>{
  const el=$('hfJoiner');if(!el)return;
  const list=joinerCandidates(mode),top=list.slice(0,4),lead=top[0]?.hero;
  const fillers=selected().filter(h=>h!==lead).sort((a,b)=>expeditionScore(b,mode)-expeditionScore(a,mode)||b.gen-a.gen).slice(0,2);
  const slots=[lead,...fillers];
  const purpose=mode==='defense'?'Defense':'Attack';
  el.innerHTML='<h3>Joiner March <span class="hf-tag">'+purpose+' · S1 matters</span></h3>'+
   slots.map((h,i)=>h?'<div class="hf-slot"><div><strong>'+(i+1)+'. '+esc(h.name)+(i===0?' <span class="hf-flag">S1 / FLAG</span>':'')+'</strong><small>'+h.type+' · Gen '+h.gen+(i===0?' · only this hero’s first Expedition skill counts':' · filler slot; no joiner skill added')+'</small></div></div>':'').join('')+
   '<div class="hf-pool-title">Top joiner skill options <span>Top 4 by skill level, then role fit</span></div>'+
   (top.length?top.map((x,i)=>'<div class="hf-joiner-row"><div><b>'+(i+1)+'. '+esc(x.hero.name)+' · S1 Lv '+x.level+'</b><small>'+esc(x.skill)+' · '+esc(x.effects.map(e=>e.name+' '+e.amount+'%').join(' / '))+(x.conditional?' · Conditional':'')+'</small></div><span class="hf-score">'+(x.conditional?'Conditional':'Steady')+'</span></div>').join(''):'<div class="hf-empty">No owned hero has a verified '+purpose.toLowerCase()+' Expedition S1 bonus yet. Mark heroes owned and set their skill levels.</div>')+
   '<p class="hf-note">Only the first Expedition skill of the first hero in a joiner march contributes. The rally takes up to four highest-level joiner skills; skill effects and stacking rules can vary. Heroes without sourced skill data are not ranked automatically.</p>';
 };
 const render=()=>{
  const q=($('hfSearch')?.value||'').trim().toLowerCase(),g=$('hfGeneration')?.value||'all',c=$('hfClass')?.value||'all';
  const list=roster.filter(h=>(!q||h.name.toLowerCase().includes(q))&&(g==='all'||String(h.gen)===g)&&(c==='all'||h.type===c));
  $('hfRoster').innerHTML=list.map(h=>{
   const st=stateFor(h),on=st.owned,skills=skillsFor(h);
   const controls=on?skills.length?skills.map((sk,i)=>{
    const max=maxSkillLevel(h,i,st.stars),value=skillLevel(h,i);
    return '<label class="hf-skill-row" title="'+esc(sk.description)+'"><span>S'+(i+1)+' · '+esc(sk.name)+'</span><select data-skill="'+esc(h.name)+'" data-index="'+i+'" '+(max===0?'disabled':'')+'>'+Array.from({length:max+1},(_,n)=>'<option value="'+n+'" '+(value===n?'selected':'')+'>'+(n===0?'Not set':'Lv '+n)+'</option>').join('')+'</select></label>';
   }).join(''):'<small class="hf-no-skill">Skill data unavailable — excluded from automatic ranking.</small>':'';
   return '<div class="hf-hero '+(on?'owned':'')+'"><img class="hf-portrait" src="'+portrait(h)+'" alt="'+esc(h.name)+'" loading="lazy" onerror="this.onerror=null;this.classList.add(\'hf-portrait-missing\');this.removeAttribute(\'src\')"><div class="hf-hero-copy"><div class="hf-hero-name">'+esc(h.name)+'</div><div class="hf-hero-meta">Gen '+h.gen+' · '+h.type+' · '+h.rarity+(dataFor(h)?' · skill data':' · no skill data')+'</div></div><button type="button" class="hf-owned" data-own="'+esc(h.name)+'">'+(on?'✓ OWNED':'+ OWNED')+'</button>'+(on?'<label class="hf-stars">Stars<select data-star="'+esc(h.name)+'">'+[0,1,2,3,4,5].map(n=>'<option value="'+n+'" '+(st.stars===n?'selected':'')+'>'+n+'★</option>').join('')+'</select></label><div class="hf-skill-controls">'+controls+'</div>':'')+'</div>';
  }).join('');
  const count=selected().length;
  $('hfSummary').textContent=count+' / '+roster.length+' heroes owned · '+['Infantry','Lancer','Marksman'].map(t=>t+': '+selected().filter(h=>h.type===t).length).join(' · ')+' · skill data: '+selected().filter(dataFor).length;
  const mode=$('hfMode')?.value||'attack';
  renderCaptain(mode);renderJoiners(mode);
 };
 const init=()=>{
  if(!$('hfRoster')||$('hfRoster').dataset.ready)return;
  $('hfRoster').dataset.ready='1';
  [...new Set(roster.map(h=>h.gen))].sort((a,b)=>b-a).forEach(g=>{const o=document.createElement('option');o.value=String(g);o.textContent='Generation '+g;$('hfGeneration').appendChild(o);});
  ['hfSearch','hfGeneration','hfClass','hfMode'].forEach(id=>$(id).addEventListener(id==='hfSearch'?'input':'change',render));
  $('hfRoster').addEventListener('click',e=>{
   const b=e.target.closest('[data-own]');if(!b)return;
   const n=b.dataset.own;owned[n]=owned[n]||{owned:false,stars:0,skills:{}};
   owned[n].owned=!owned[n].owned;
   if(!owned[n].skills)owned[n].skills={};
   save();render();
  });
  $('hfRoster').addEventListener('change',e=>{
   const star=e.target.closest('[data-star]');
   if(star){
    const n=star.dataset.star;owned[n]=owned[n]||{owned:true,stars:0,skills:{}};
    owned[n].stars=Number(star.value);owned[n].skills=owned[n].skills||{};
    const h=roster.find(x=>x.name===n);
    Object.keys(owned[n].skills).forEach(i=>{owned[n].skills[i]=Math.min(Number(owned[n].skills[i])||0,maxSkillLevel(h,Number(i),owned[n].stars));});
    save();render();return;
   }
   const skill=e.target.closest('[data-skill]');
   if(skill){
    const n=skill.dataset.skill,i=skill.dataset.index;
    owned[n]=owned[n]||{owned:true,stars:0,skills:{}};
    owned[n].skills=owned[n].skills||{};owned[n].skills[i]=Number(skill.value);
    save();render();
   }
  });
  $('hfReset').addEventListener('click',()=>{
   if(!confirm('Reset all owned heroes and star / Expedition skill levels?'))return;
   owned={};save();render();
  });
  $('hfCopy').addEventListener('click',async()=>{
   const mode=$('hfMode')?.value||'attack',captain=captainLineup(mode),joiners=joinerCandidates(mode).slice(0,4);
   const lines=['STATE 3475 — HERO FORMATION PLANNER','RALLY CAPTAIN ('+mode.toUpperCase()+')',...captain.map((h,i)=>(i+1)+'. '+(h?h.name+' ('+h.type+')':'Not selected')),'JOINER SKILL OPTIONS',...joiners.map((x,i)=>(i+1)+'. '+x.hero.name+' — '+x.skill+' Lv '+x.level+' ('+x.effects.map(e=>e.name+' '+e.amount+'%').join(', ')+')')];
   try{await navigator.clipboard.writeText(lines.join('\n'));$('hfCopyStatus').textContent='Copied!';}catch(_){$('hfCopyStatus').textContent='Clipboard unavailable on this browser.';}
  });
  render();
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();