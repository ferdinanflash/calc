/* Hero Hub — local roster browser with remote portrait assets. */
(() => {
 'use strict';
 const $=id=>document.getElementById(id);
 const heroes=[["Hank",15,"Infantry","Legendary"],["Elif",14,"Infantry","Legendary"],["Gisela",13,"Infantry","Legendary"],["Hervor",12,"Infantry","Legendary"],["Eleonora",11,"Infantry","Legendary"],["Gregory",10,"Infantry","Legendary"],["Magnus",9,"Infantry","Legendary"],["Gatot",8,"Infantry","Legendary"],["Edith",7,"Infantry","Legendary"],["Wu Ming",6,"Infantry","Legendary"],["Hector",5,"Infantry","Legendary"],["Ahmose",4,"Infantry","Legendary"],["Logan",3,"Infantry","Legendary"],["Flint",2,"Infantry","Legendary"],["Jeronimo",1,"Infantry","Legendary"],["Natalia",1,"Infantry","Legendary"],["Sergey",0,"Infantry","Epic"],["Eugene",0,"Infantry","Rare"],["Smith",0,"Infantry","Rare"],["Estrella",15,"Lancer","Legendary"],["Dominic",14,"Lancer","Legendary"],["Flora",13,"Lancer","Legendary"],["Karol",12,"Lancer","Legendary"],["Lloyd",11,"Lancer","Legendary"],["Freya",10,"Lancer","Legendary"],["Fred",9,"Lancer","Legendary"],["Sonya",8,"Lancer","Legendary"],["Gordon",7,"Lancer","Legendary"],["Renee",6,"Lancer","Legendary"],["Norah",5,"Lancer","Legendary"],["Reina",4,"Lancer","Legendary"],["Mia",3,"Lancer","Legendary"],["Philly",2,"Lancer","Legendary"],["Molly",1,"Lancer","Legendary"],["Jessie",0,"Lancer","Epic"],["Ling Shuang",0,"Lancer","Epic"],["Patrick",0,"Lancer","Epic"],["Walis Bokan",0,"Lancer","Epic"],["Charlie",0,"Lancer","Rare"],["Viveca",15,"Marksman","Legendary"],["Cara",14,"Marksman","Legendary"],["Vulcanus",13,"Marksman","Legendary"],["Ligeia",12,"Marksman","Legendary"],["Rufus",11,"Marksman","Legendary"],["Blanchette",10,"Marksman","Legendary"],["Xura",9,"Marksman","Legendary"],["Hendrik",8,"Marksman","Legendary"],["Bradley",7,"Marksman","Legendary"],["Wayne",6,"Marksman","Legendary"],["Gwen",5,"Marksman","Legendary"],["Lynn",4,"Marksman","Legendary"],["Greg",3,"Marksman","Legendary"],["Alonso",2,"Marksman","Legendary"],["Zinman",1,"Marksman","Legendary"],["Bahiti",0,"Marksman","Epic"],["Gina",0,"Marksman","Epic"],["Jasser",0,"Marksman","Epic"],["Seo-yoon",0,"Marksman","Epic"],["Cloris",0,"Marksman","Rare"],["Beira",20,"Infantry","Legendary"],["Aiden",17,"Infantry","Legendary"],["Jordan",18,"Infantry","Legendary"],["Balor",19,"Infantry","Legendary"],["Howie",20,"Lancer","Legendary"],["Bertha",17,"Lancer","Legendary"],["Nikola",18,"Lancer","Legendary"],["Luca",19,"Lancer","Legendary"],["Zephyra",20,"Marksman","Legendary"],["Eleanor",17,"Marksman","Legendary"],["Aisha",18,"Marksman","Legendary"],["Aurora",19,"Marksman","Legendary"],["Seigel",16,"Infantry","Legendary"],["Ursar",16,"Lancer","Legendary"],["Aisling",16,"Marksman","Legendary"]].map(([name,gen,type,rarity])=>({name,gen,type,rarity}));
 const slug=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 const DATASET_IMAGE_BASE='https://raw.githubusercontent.com/chiefpansancolt/whiteout-survival-data/main';
 const folderOverrides={'Ling Shuang':'LingXue','Walis Bokan':'LumakBokan','Seo-yoon':'SeoYoon'};
 const latestPortraits={
  Balor:'https://wostools.net/images/heroes/balor.webp',
  Luca:'https://wostools.net/images/heroes/luca.webp',
  Aurora:'https://wostools.net/images/heroes/aurora.webp',
  Beira:'https://wostools.net/images/heroes/beira.webp',
  Howie:'https://wostools.net/images/heroes/howie.webp',
  Zephyra:'https://wostools.net/images/heroes/zephyra.webp'
 };
 const portrait=h=>{
  if(latestPortraits[h.name])return latestPortraits[h.name];
  const folder=folderOverrides[h.name]||h.name.replace(/[^a-z0-9]/gi,'');
  return DATASET_IMAGE_BASE+'/images/heroes/'+encodeURIComponent(folder)+'/'+encodeURIComponent(folder)+'-Bust.png';
 };
 const portraitMarkup=(h,detail=false)=>{
  const cls=detail?'hh-detail-portrait':'hh-portrait';
  return '<span class="'+cls+'"><img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="'+portrait(h)+'" alt="'+h.name.replace(/"/g,'&quot;')+'" onerror="this.onerror=null;this.parentElement.classList.add(\'is-missing\');this.remove()"></span>';
 };
 const state={selected:null};
 const filtered=()=>{
  const q=$('hhSearch').value.trim().toLowerCase(),g=$('hhGeneration').value,c=$('hhClass').value,r=$('hhRarity').value;
  return heroes.filter(h=>(!q||h.name.toLowerCase().includes(q))&&(g==='all'||String(h.gen)===g)&&(c==='all'||h.type===c)&&(r==='all'||h.rarity===r));
 };
 const detail=h=>{
  state.selected=h;
  const el=$('hhDetail');el.hidden=false;
  el.innerHTML=portraitMarkup(h,true)+'<div><strong>'+h.name+'</strong><p>Generation '+(h.gen!==null?'Gen '+h.gen:'Classic')+' · '+h.type+' · '+h.rarity+'</p><p>Portrait from the WoSTools hero image library.</p></div>';
  $('hhGrid').querySelectorAll('.hh-card').forEach(x=>x.classList.toggle('active',x.dataset.name===h.name));
 };
 const render=()=>{
  const list=filtered();$('hhCount').textContent=list.length+' / '+heroes.length+' heroes';
  $('hhGrid').innerHTML=list.map(h=>'<button type="button" class="hh-card" data-name="'+h.name.replace(/"/g,'&quot;')+'">'+portraitMarkup(h)+'<strong>'+h.name+'</strong><small>'+(h.gen!==null?'Gen '+h.gen:'Classic')+' · '+h.type+'</small></button>').join('');
  $('hhGrid').querySelectorAll('.hh-card').forEach(b=>b.addEventListener('click',()=>detail(list.find(h=>h.name===b.dataset.name))));
 };
 const init=()=>{
  if(!$('hhGrid')||$('hhGrid').dataset.ready)return;
  $('hhGrid').dataset.ready='1';
  const gens=[...new Set(heroes.map(h=>h.gen).filter(g=>g!==null))].sort((a,b)=>b-a);
  gens.forEach(g=>{const o=document.createElement('option');o.value=String(g);o.textContent='Generation '+g;$('hhGeneration').appendChild(o);});
  ['hhSearch','hhGeneration','hhClass','hhRarity'].forEach(id=>$(id).addEventListener(id==='hhSearch'?'input':'change',render));
  render();
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
