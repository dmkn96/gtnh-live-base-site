export const statusNames={done:'Выполнен',partial:'Начат',available:'Доступен',locked:'Закрыт'};
export function progressModel(data){return {completed:new Set(data.completed),claimed:new Set(data.claimed),started:new Set(data.started),tasks:data.tasks||{},status:data.status};}
export function questState(id,book,progress){
  if(progress.status==='unavailable')return 'unknown';
  if(progress.completed.has(id))return 'done';
  if(progress.started.has(id))return 'partial';
  const q=book.quests[id],checks=q.requires.map(x=>progress.completed.has(x));
  if(!checks.length)return 'available';
  const hits=checks.filter(Boolean).length;
  const ok={AND:hits===checks.length,OR:hits>0,XOR:hits===1,NAND:hits!==checks.length,NOR:hits===0}[q.logic];
  return ok?'available':'locked';
}
export function chapterStats(chapter,progress){const ids=new Set(chapter.nodes.map(n=>n.id));return {total:ids.size,done:[...ids].filter(id=>progress.completed.has(id)).length};}
export function matchesFilter(state,filter){return filter==='all'||(filter==='done'?state==='done':filter==='todo'?state!=='done':state==='available'||state==='partial');}
function itemSearchText(q,terms){
  const parts=[];
  for(const g of [...(q.tasks||[]),...(q.rewards||[])]){
    if(g.text)parts.push(g.text);
    for(const it of (g.items||[])){
      if(it.name)parts.push(it.name);
      const t=terms?.terms?.[terms?.items?.[it.item+'/'+it.damage]];
      if(t){parts.push(t.ru,t.en);}
    }
  }
  return parts.join(' ');
}
export function searchQuests(book,progress,query,filter='all',options={}){
  const words=query.trim().toLocaleLowerCase('ru').split(/\s+/).filter(Boolean);
  const terms=options?.terms||null,guides=options?.guides||null;
  return Object.entries(book.quests).filter(([id,q])=>{
    if(!matchesFilter(questState(id,book,progress),filter))return false;
    const g=guides?.[id];
    const extra=(g?` ${g.outcome} ${g.why} ${(g.tags||[]).join(' ')}`:'')+(terms||q.tasks||q.rewards?' '+itemSearchText(q,terms):'');
    const hay=(q.name+' '+q.english_name+' '+q.description+extra).toLocaleLowerCase('ru');
    return words.every(w=>hay.includes(w));
  }).map(([id])=>id);
}
export function chapterGraph(chapter,book){
  const ids=new Set((chapter?.nodes||[]).map(n=>n.id));
  const parents=new Map(),children=new Map();
  for(const id of ids){parents.set(id,[]);children.set(id,[]);}
  for(const id of ids){
    const q=book.quests[id];if(!q)continue;
    for(const req of q.requires||[]){
      if(ids.has(req)){parents.get(id).push(req);children.get(req).push(id);}
    }
  }
  function walk(start,adj){
    const seen=new Set([start]),queue=[start];
    while(queue.length){
      const cur=queue.shift();
      for(const nxt of adj.get(cur)||[])if(!seen.has(nxt)){seen.add(nxt);queue.push(nxt);}
    }
    seen.delete(start);return seen;
  }
  return {ids,parents,children,ancestors:id=>walk(id,parents),descendants:id=>walk(id,children)};
}
export function isChainEnd(id,chapter,book){
  const g=chapterGraph(chapter,book);
  return g.ids.has(id)&&(g.parents.get(id)?.length||0)>0&&(g.children.get(id)?.length||0)===0;
}
export function chainEndpoints(id,book,chapter,guides={}){
  const g=chapterGraph(chapter,book);
  const dist=new Map([[id,0]]),queue=[id],found=[];
  while(queue.length){
    const cur=queue.shift(),d=dist.get(cur);
    const nexts=g.children.get(cur)||[];
    if(cur!==id&&nexts.length===0){
      found.push({id:cur,steps:d,hasGuide:Boolean(guides?.[cur])});
      continue;
    }
    for(const nxt of nexts)if(!dist.has(nxt)){dist.set(nxt,d+1);queue.push(nxt);}
  }
  return found.sort((a,b)=>(b.hasGuide-a.hasGuide)||(a.steps-b.steps)||a.id.localeCompare(b.id));
}
export function graphBounds(chapter){
  if(!chapter.nodes.length)return {x:0,y:0,w:400,h:300};
  const x=Math.min(...chapter.nodes.map(n=>n.x))-45,y=Math.min(...chapter.nodes.map(n=>n.y))-45;
  return {x,y,w:Math.max(...chapter.nodes.map(n=>n.x+n.w))-x+45,h:Math.max(...chapter.nodes.map(n=>n.y+n.h))-y+45};
}
export function safeURL(value){try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)?u.href:null;}catch{return null;}}
export function encodeQuestId(id){
  if(typeof id!=='string'||!/^[0-9a-f]{32}$/i.test(id))return id;
  const hex=id.toLowerCase(),short=hex.replace(/^0+/,'')||'0';
  if(short.length<=21)return short;
  let bin='';
  for(let i=0;i<32;i+=2)bin+=String.fromCharCode(parseInt(hex.slice(i,i+2),16));
  return btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
export function decodeQuestId(value){
  if(typeof value!=='string'||!value)return null;
  if(/^[0-9a-f]{32}$/i.test(value))return value.toLowerCase();
  if(/^[0-9a-f]{1,21}$/i.test(value))return value.toLowerCase().padStart(32,'0');
  if(/^[A-Za-z0-9_-]{22}$/.test(value)){
    try{
      const bin=atob(value.replace(/-/g,'+').replace(/_/g,'/')+'==');
      if(bin.length!==16)return null;
      let hex='';
      for(let i=0;i<16;i++)hex+=bin.charCodeAt(i).toString(16).padStart(2,'0');
      return hex;
    }catch{return null;}
  }
  return null;
}
export function parseQuestHash(hash){
  const raw=(hash||'').replace(/^#/,'');
  if(!raw)return {quest:null,chapter:null};
  if(!raw.includes('=')&&!raw.includes('&'))return {quest:decodeQuestId(raw),chapter:null};
  const params=new URLSearchParams(raw);
  const q=params.get('quest')||params.get('q'),c=params.get('chapter')||params.get('c');
  return {quest:q?decodeQuestId(q):null,chapter:c?decodeQuestId(c):null};
}
