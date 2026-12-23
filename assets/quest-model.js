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
    const extra=(g?` ${g.outcome} ${g.why} ${(g.uses||[]).join(' ')} ${(g.tags||[]).join(' ')}`:'')+(terms||q.tasks||q.rewards?' '+itemSearchText(q,terms):'');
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

// --- Material usage & cross-chapter future-quest finder ---
const IGNORE_ITEM_RE=/^(?:dreamcraft:coin|enhancedlootbags:|harvestcraft:)/i;
const TRIVIAL_NAME_RE=/^(?:mold\s*\(|shape\s*\(|форма\s*\(|мерная колба|volumetric flask|programmed circuit|запрограммированная схема|empty cell|пустая капсула)/i;
const TRIVIAL_EXACT=new Set([
  'minecraft:chest/0','minecraft:stick/0','minecraft:glass/0','minecraft:glass_pane/0','minecraft:book/0',
  'minecraft:crafting_table/0','minecraft:cobblestone/0','minecraft:stone/0','minecraft:water_bucket/0',
  'minecraft:bucket/0','minecraft:paper/0','minecraft:string/0','minecraft:iron_ingot/0','minecraft:gold_ingot/0',
  'gregtech:gt.metaitem.01/32762','gregtech:gt.metaitem.01/30000','gregtech:gt.metaitem.01/32405',
  'ic2:itemfluidcell/0','minecraft:redstone/0','minecraft:coal/0','minecraft:diamond/0'
]);
const UBIQUITOUS_GT_MATS=new Set([1,10,12,13,19,22,32,35,57,86,89,299,300,304,305,500,535,705,809,810,880,890]);
const STEM_STOP=new Set([
  'dust','ingot','plate','double','dense','small','tiny','pile','cell','fluid','bucket','ore','raw','crushed',
  'purified','impure','washed','wire','cable','rod','bolt','screw','foil','ring','gear','rotor','sheet','bar',
  'block','casing','frame','box','hatch','bus','pipe','tank','chest','basic','advanced','universal','elite',
  'steam','high','pressure','machine','controller','circuit','board','battery','empty','large','medium',
  'пыль','слиток','пластина','стержень','винт','болт','фольга','капсула','ячейка','руда','блок','корпус',
  'базовый','продвинутый','паровой','малый','большой','средний','провод','кабель','труба','схема','чистый',
  'измельчённая','промытая','очищенная','сырая','малая','крошечная','двойная','плотная','ведро','жидкость',
  'iron','steel','copper','tin','bronze','gold','wood','stone','glass','water','oxygen','hydrogen','carbon','coal',
  'железо','сталь','медь','олово','бронза','золото','дерево','камень','стекло','вода','кислород','водород'
]);

function gtMatId(it){
  if(!it)return null;
  const id=(it.item||'').toLowerCase();
  if((id==='gregtech:gt.metaitem.01'||id==='gregtech:gt.metaitem.02')&&typeof it.damage==='number'&&it.damage>=0&&it.damage<32000){
    return it.damage%1000;
  }
  return null;
}

function itemLabels(it,terms){
  const out=[];
  if(it?.name)out.push(it.name);
  const t=terms?.terms?.[terms?.items?.[it.item+'/'+it.damage]];
  if(t){if(t.en)out.push(t.en);if(t.ru)out.push(t.ru);}
  return out;
}

function extractMaterialStems(it,terms){
  const stems=new Set();
  for(const raw of itemLabels(it,terms)){
    const clean=String(raw).toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ');
    for(const w of clean.split(/\s+/)){
      if(w.length<4||/^\d+$/.test(w)||STEM_STOP.has(w))continue;
      if(/^[a-z]+$/.test(w))stems.add(w);
      else if(w.length>=5)stems.add(w.slice(0,-1));
    }
  }
  return [...stems];
}

export function primaryQuestItems(q,terms=null){
  if(!q)return [];
  const taskItems=[];
  for(const g of (q.tasks||[])){
    for(const it of (g.items||[])){
      if(it.item&&!IGNORE_ITEM_RE.test(it.item))taskItems.push(it);
    }
  }
  if(!taskItems.length)return [];
  const specific=taskItems.filter(it=>!TRIVIAL_EXACT.has((it.item||'').toLowerCase()+'/'+it.damage)&&!TRIVIAL_NAME_RE.test(it.name||''));
  const pool=specific.length?specific:taskItems;
  if(pool.length<=1)return pool;

  const titleWords=new Set(
    ((q.name||'')+' '+(q.english_name||'')).toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ')
      .split(/\s+/).filter(w=>w.length>=4&&!STEM_STOP.has(w))
  );
  if(titleWords.size){
    const matched=pool.filter(it=>{
      const hay=itemLabels(it,terms).join(' ').toLowerCase().replace(/ё/g,'е');
      for(const tw of titleWords){
        const probe=tw.length>=6?tw.slice(0,tw.length-1):tw;
        if(hay.includes(probe))return true;
      }
      return false;
    });
    if(matched.length)return matched;
  }

  const nonUbiq=pool.filter(it=>{
    const m=gtMatId(it);
    return m===null||!UBIQUITOUS_GT_MATS.has(m);
  });
  return nonUbiq.length?nonUbiq:pool;
}

export function matchMaterialUses(id,book,materials={},terms=null){
  if(!materials||!book?.quests?.[id])return [];
  const q=book.quests[id];
  const primary=primaryQuestItems(q,terms);
  const found=[];
  const seen=new Set();
  const push=key=>{
    const entry=materials[key];
    if(entry&&!seen.has(key)&&!seen.has(entry.label)){seen.add(key);seen.add(entry.label);found.push({key,label:entry.label,uses:entry.uses});}
  };
  const titleHay=((q.name||'')+' '+(q.english_name||'')).toLowerCase().replace(/ё/g,'е');

  // 1. Exact GT material IDs from primary items (skip ultra-generic base metals unless single-item or in title)
  for(const it of primary){
    const m=gtMatId(it);
    if(m===null)continue;
    const key='gt:'+m;
    if(!materials[key])continue;
    if(UBIQUITOUS_GT_MATS.has(m)&&primary.length>1){
      const lbl=materials[key].label.toLowerCase().replace(/ё/g,'е');
      const words=lbl.replace(/[^a-zа-я0-9]+/g,' ').split(/\s+/).filter(w=>w.length>=4);
      if(!words.some(w=>titleHay.includes(w.slice(0,Math.max(4,w.length-1)))))continue;
    }
    push(key);
    if(found.length>=2)return found;
  }

  // 2. Keyword fallback against primary item labels + quest title
  const hay=(primary.flatMap(it=>itemLabels(it,terms)).join(' ')+' '+titleHay).toLowerCase().replace(/ё/g,'е');
  for(const key of Object.keys(materials)){
    if(!key.startsWith('kw:'))continue;
    const kw=key.slice(3);
    if(hay.includes(kw)){
      push(key);
      if(found.length>=2)return found;
    }
  }
  return found;
}

export function buildUsageIndex(book,terms=null){
  const chapterOf=new Map(),chapterIndex=new Map();
  for(let ci=0;ci<(book?.chapters||[]).length;ci++){
    const ch=book.chapters[ci];
    chapterIndex.set(ch.id,ci);
    for(const n of ch.nodes||[]){
      if(!chapterOf.has(n.id))chapterOf.set(n.id,ch);
    }
  }
  const byExact=new Map(),byMat=new Map(),byStem=new Map(),directChildren=new Map();
  const add=(map,k,qid)=>{let set=map.get(k);if(!set){set=new Set();map.set(k,set);}set.add(qid);};

  for(const [qid,q] of Object.entries(book?.quests||{})){
    if(!chapterOf.has(qid))continue; // never index hidden/trigger quests
    for(const req of q.requires||[])add(directChildren,req,qid);
    for(const g of q.tasks||[]){
      for(const it of g.items||[]){
        if(!it.item||IGNORE_ITEM_RE.test(it.item))continue;
        const ex=(it.item).toLowerCase()+'/'+it.damage;
        if(!TRIVIAL_EXACT.has(ex))add(byExact,ex,qid);
        const m=gtMatId(it);
        if(m!==null&&!UBIQUITOUS_GT_MATS.has(m))add(byMat,m,qid);
        for(const st of extractMaterialStems(it,terms)){
          if(st.length>=5)add(byStem,st,qid);
        }
      }
    }
  }
  return {chapterOf,chapterIndex,byExact,byMat,byStem,directChildren};
}

export function futureQuestUsages(id,book,index,terms=null){
  if(!book?.quests?.[id]||!index)return [];
  const q=book.quests[id];
  const curCh=index.chapterOf.get(id);
  const curIdx=curCh?(index.chapterIndex.get(curCh.id)??99):99;
  const curGraph=curCh?chapterGraph(curCh,book):null;
  const ancestors=curGraph?curGraph.ancestors(id):new Set();
  const primary=primaryQuestItems(q,terms);

  const hits=new Map(); // qid -> { id, chapterId, chapterName, chapterIdx, reason, prio }
  const consider=(otherId,reason,prio)=>{
    if(otherId===id||ancestors.has(otherId))return;
    const ch=index.chapterOf.get(otherId);
    if(!ch)return;
    const oIdx=index.chapterIndex.get(ch.id)??99;
    // Allow direct unlocks anywhere outside current chapter, later progression chapters,
    // thematic chapters (>=17) when different from current, or non-ancestor quests in same chapter for exact/material matches
    const isDirect=reason==='direct';
    const isLaterMain=oIdx>curIdx&&oIdx<17;
    const isThematic=oIdx>=17&&ch.id!==curCh?.id;
    const isSameExact=ch.id===curCh?.id&&(reason==='exact'||reason==='material');
    if(!isDirect&&!isLaterMain&&!isThematic&&!isSameExact)return;
    const prev=hits.get(otherId);
    if(!prev||prio<prev.prio){
      hits.set(otherId,{id:otherId,chapterId:ch.id,chapterName:ch.name,chapterIdx:oIdx,reason,prio});
    }
  };

  // 1. Direct cross-chapter prerequisites
  for(const childId of (index.directChildren.get(id)||[])){
    const ch=index.chapterOf.get(childId);
    if(ch&&ch.id!==curCh?.id)consider(childId,'direct',0);
  }

  // 2. Exact item matches in tasks (skip ubiquitous items that appear in >45 quests)
  for(const it of primary){
    const ex=(it.item||'').toLowerCase()+'/'+it.damage;
    const set=index.byExact.get(ex);
    if(set&&set.size<=45){
      for(const oid of set)consider(oid,'exact',1);
    }
  }

  // 3. Same GT material family (gt.metaitem.01/02 damage%1000)
  for(const it of primary){
    const m=gtMatId(it);
    if(m===null||UBIQUITOUS_GT_MATS.has(m))continue;
    const set=index.byMat.get(m);
    if(set&&set.size<=45){
      for(const oid of set)consider(oid,'material',2);
    }
  }

  // 4. Specific material stem match (e.g., Cadmium -> Small Cadmium Battery, Mica -> Mica Insulator)
  for(const it of primary){
    const stems=extractMaterialStems(it,terms);
    for(const st of stems){
      const set=index.byStem.get(st);
      if(set&&set.size<=20){
        for(const oid of set)consider(oid,'stem',3);
      }
    }
  }

  return [...hits.values()].sort((a,b)=>{
    if(a.prio!==b.prio)return a.prio-b.prio;
    const aCross=a.chapterId!==curCh?.id?0:1;
    const bCross=b.chapterId!==curCh?.id?0:1;
    if(aCross!==bCross)return aCross-bCross;
    if(a.chapterIdx!==b.chapterIdx)return a.chapterIdx-b.chapterIdx;
    return (book.quests[a.id]?.name||'').localeCompare(book.quests[b.id]?.name||'','ru');
  });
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
