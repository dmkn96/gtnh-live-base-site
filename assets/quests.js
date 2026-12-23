import {setUpdateInfo} from './update-info.js?v=1';
import {statusNames,progressModel,questState,chapterStats,matchesFilter,searchQuests,chapterGraph,isChainEnd,chainEndpoints,matchMaterialUses,buildUsageIndex,futureQuestUsages,graphBounds,safeURL,encodeQuestId,parseQuestHash} from './quest-model.js?v=4';
import {bindQuestViewport,zoomAt,preserveViewportCenter} from './quest-viewport.js?v=1';
import {createTermMatcher,appendTerms,termButton} from './quest-terms.js?v=1';
import {firstCompletion,formatQuestTime,actorLabel,timeNote} from './quest-history.js?v=1';
const $=id=>document.getElementById(id),map=$('quest-map'),world=$('quest-world'),dialog=$('quest-dialog');
let book,rawProgress,progress,chapter,selected=null,scale=1,pan={x:0,y:0},opener=null,viewportSize=null;
let terms=createTermMatcher(null);
let guides={};
let materials={};
let usageIndex=null;
let questHistory=null;
let activeGraph=null;
const questByTitle=new Map(),chapterByTitle=new Map();
const termOptions={notice:text=>{$('copy-notice').textContent=text;}};
function namedText(target,text){target.replaceChildren();appendTerms(target,text,terms,termOptions);}
const chapterOf=new Map(),nodeElements=new Map(),chapterElements=new Map();
let edgeElements=[];
const create=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
const icon=(path,cls='')=>{if(!path)return create('span','fallback-icon','✦');const i=create('img',cls);i.src=path;i.alt='';i.draggable=false;i.decoding='async';return i;};
const stateOf=id=>questState(id,book,progress),stateName=id=>statusNames[stateOf(id)]||'Статус неизвестен';
const seoul=value=>value?new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'}).format(new Date(value))+' · Сеул':'';
const normTitle=s=>String(s||'').replace(/§./g,'').trim().toLocaleLowerCase('ru').replace(/\s+/g,' ');
function indexTitles(){
  questByTitle.clear();chapterByTitle.clear();
  for(const c of book.chapters)chapterByTitle.set(normTitle(c.name),c.id);
  for(const [id,q] of Object.entries(book.quests)){
    if(q.name)questByTitle.set(normTitle(q.name),id);
    if(q.english_name)questByTitle.set(normTitle(q.english_name),id);
  }
}
function route(quest=null,push=false){const h=quest?encodeQuestId(quest):'c='+encodeQuestId(chapter.id);history[push?'pushState':'replaceState'](null,'','#'+h);}
function drawTransform(){world.style.transform=`translate(${pan.x}px,${pan.y}px) scale(${scale})`;}
function fit(){if(!chapter||!map.clientWidth||!map.clientHeight)return;viewportSize={w:map.clientWidth,h:map.clientHeight};const b=graphBounds(chapter);scale=Math.max(.12,Math.min(1.8,Math.min(map.clientWidth/(b.w*1.5),map.clientHeight/(b.h*1.5))*.94));pan={x:(map.clientWidth-b.w*1.5*scale)/2-b.x*1.5*scale,y:(map.clientHeight-b.h*1.5*scale)/2-b.y*1.5*scale};drawTransform();}
function zoom(factor,x=map.clientWidth/2,y=map.clientHeight/2){const next=zoomAt({scale,...pan},factor,{x,y});scale=next.scale;pan={x:next.x,y:next.y};drawTransform();hideTip();}
function clearChainHighlight(){
  if(!world.classList.contains('chain-focus'))return;
  world.classList.remove('chain-focus');
  for(const e of nodeElements.values())e.classList.remove('chain-active','chain-related');
  for(const line of edgeElements)line.classList.remove('chain-edge');
}
function highlightChain(id){
  if(!activeGraph||!activeGraph.ids.has(id))return;
  const related=new Set([id,...activeGraph.ancestors(id),...activeGraph.descendants(id)]);
  if(related.size<=1){clearChainHighlight();return;}
  world.classList.add('chain-focus');
  for(const [nid,el] of nodeElements){
    el.classList.toggle('chain-active',nid===id);
    el.classList.toggle('chain-related',nid!==id&&related.has(nid));
  }
  for(const line of edgeElements){
    const hit=related.has(line.dataset.from)&&related.has(line.dataset.to);
    line.classList.toggle('chain-edge',hit);
  }
}
function showTip(id,e){
  const tip=$('quest-tooltip'),q=book.quests[id],g=guides[id];
  tip.replaceChildren(create('strong','',q.name),create('small','',stateName(id)+' · Нажми, чтобы открыть'));
  if(g?.outcome)tip.append(create('span','tip-outcome','★ '+g.outcome));
  tip.hidden=false;
  const rect=e.currentTarget.getBoundingClientRect();
  tip.style.left=Math.min(window.innerWidth-320,Math.max(12,rect.right+10))+'px';
  tip.style.top=Math.min(window.innerHeight-130,Math.max(12,rect.top))+'px';
  highlightChain(id);
}
function hideTip(){$('quest-tooltip').hidden=true;clearChainHighlight();}
function openChapter(id,{updateRoute=true,reset=true}={}){
  viewportControls.cancel();clearChainHighlight();
  chapter=book.chapters.find(c=>c.id===id)||book.chapters[0];
  activeGraph=chapterGraph(chapter,book);
  for(const [key,button] of chapterElements)button.setAttribute('aria-current',String(key===chapter.id));
  $('chapter-title').textContent=chapter.name;
  const descEl=$('chapter-desc');
  const chDesc=(chapter.description||'').replace(/§./g,'').replace(/\s+/g,' ').trim();
  if(descEl){descEl.textContent=chDesc;descEl.hidden=!chDesc;descEl.title=chDesc;}
  updateCounts();
  $('quest-search').value='';$('clear-search').hidden=true;$('search-results').hidden=true;map.hidden=false;
  document.body.classList.remove('chapters-open');hideTip();
  const svg=$('quest-links'),nodes=$('quest-nodes');svg.replaceChildren();nodes.replaceChildren();nodeElements.clear();edgeElements=[];
  const layout=new Map(chapter.nodes.map(n=>[n.id,n]));
  const ns='http://www.w3.org/2000/svg';
  for(const n of chapter.nodes){
    const q=book.quests[n.id];
    for(const reqId of q.requires){const from=layout.get(reqId);if(!from)continue;
      const line=document.createElementNS(ns,'line');
      line.setAttribute('x1',String((from.x+from.w/2)*1.5));line.setAttribute('y1',String((from.y+from.h/2)*1.5));
      line.setAttribute('x2',String((n.x+n.w/2)*1.5));line.setAttribute('y2',String((n.y+n.h/2)*1.5));
      line.dataset.from=reqId;line.dataset.to=n.id;
      line.setAttribute('class','quest-edge'+(progress.completed.has(reqId)&&progress.completed.has(n.id)?' complete':''));
      svg.append(line);edgeElements.push(line);
    }
    const button=create('button','quest-node'+(q.main?' main':'')+(guides[n.id]?' has-guide':''));button.type='button';button.dataset.quest=n.id;
    Object.assign(button.style,{left:n.x*1.5+'px',top:n.y*1.5+'px',width:n.w*1.5+'px',height:n.h*1.5+'px'});
    button.append(icon(q.icon));
    if(guides[n.id])button.append(create('span','node-guide','★'));
    button.addEventListener('click',()=>openQuest(n.id,button));
    button.addEventListener('pointerenter',e=>{if(!viewportControls.active)showTip(n.id,e);});button.addEventListener('pointerleave',hideTip);
    button.addEventListener('focus',e=>showTip(n.id,e));button.addEventListener('blur',hideTip);
    nodes.append(button);nodeElements.set(n.id,button);
  }
  updateNodes();if(updateRoute)route();if(reset)fit();
}
function updateCounts(){
  if(!chapter)return;const {done,total}=chapterStats(chapter,progress);$('chapter-count').textContent=progress.status==='unavailable'?`${total} квестов · прогресс недоступен`:`${done} / ${total} выполнено · ${Math.round(done/Math.max(total,1)*100)}%`;
  const count=Object.keys(book.quests).length,n=progress.completed.size;
  $('team-total').textContent=progress.status==='unavailable'?'Прогресс недоступен':`${n.toLocaleString('ru-RU')} / ${count.toLocaleString('ru-RU')} квестов`;
  $('team-percent').textContent=progress.status==='unavailable'?'':`${Math.round(n/count*100)}%`;$('team-bar').max=count;$('team-bar').value=n;
  $('saved-date').textContent=rawProgress.saved_at?'Сохранение: '+seoul(rawProgress.saved_at):'Дата сохранения неизвестна';
  for(const c of book.chapters){const el=chapterElements.get(c.id),stats=chapterStats(c,progress);el.querySelector('small').textContent=progress.status==='unavailable'?`${stats.total} квестов`:`${stats.done} / ${stats.total}`;el.querySelector('i').style.width=100*stats.done/Math.max(stats.total,1)+'%';}
}
function updateNodes(){
  const filter=$('quest-filter').value;
  for(const [id,e] of nodeElements){const state=stateOf(id);for(const cls of ['done','partial','available','locked','unknown'])e.classList.toggle(cls,state===cls);e.classList.toggle('filtered',!matchesFilter(state,filter));e.setAttribute('aria-label',book.quests[id].name+' — '+stateName(id));e.title=book.quests[id].name+' — '+stateName(id);e.querySelector('.node-check')?.remove();if(state==='done')e.append(create('span','node-check','✓'));}
}
function renderChapters(){
  $('chapters').replaceChildren();chapterElements.clear();chapterOf.clear();
  for(const c of book.chapters){
    for(const n of c.nodes){if(!chapterOf.has(n.id))chapterOf.set(n.id,c);}
    const b=create('button','chapter-button');b.type='button';b.append(icon(c.icon));const text=create('span');text.append(create('span','chapter-name',c.name),create('small'));const meter=create('span','chapter-meter');meter.append(create('i'));b.append(text,meter);b.addEventListener('click',()=>openChapter(c.id));$('chapters').append(b);chapterElements.set(c.id,b);
  }
}
function searchByTag(tag){
  if(dialog.open)dialog.close();
  $('quest-search').value=tag;search();$('quest-search').focus();
}
function search(){
  const query=$('quest-search').value.trim();$('clear-search').hidden=!query;
  if(!query){$('search-results').hidden=true;map.hidden=false;return;}
  viewportControls.cancel();hideTip();map.hidden=true;$('search-results').hidden=false;
  const results=searchQuests(book,progress,query,$('quest-filter').value,{terms,guides});$('search-count').textContent=`Найдено: ${results.length}`;$('search-list').replaceChildren();
  for(const id of results){
    const q=book.quests[id],g=guides[id],b=create('button','search-quest '+stateOf(id));
    b.append(icon(q.icon));
    const text=create('span');
    text.append(create('b','',q.name),create('small','',(chapterOf.get(id)?.name||'Другая глава')+' · '+stateName(id)));
    if(g?.outcome)text.append(create('em','search-outcome','★ '+g.outcome));
    b.append(text);b.addEventListener('click',()=>openQuest(id,b));$('search-list').append(b);
  }
}
// Format only the game's known markup; never interpret quest text as HTML.
function richText(text,target){
  target.replaceChildren();const token=/\[url(?:=([^\]]+))?\]([\s\S]*?)\[\/url\]|\[quest\]([\s\S]*?)\[\/quest\]|§([0-9a-fklmnor])|\[(\/?)(b|i|u|s|warn|note|color)(?:=([^\]]+))?\]|\[img\]([\s\S]*?)\[\/img\]|%n/gi;
  let last=0,parent=target,stack=[],styles=[];
  function append(value){if(!value)return;const span=create('span',styles.join(' '));appendTerms(span,value,terms,termOptions);parent.append(span);}
  for(const m of text.matchAll(token)){
    append(text.slice(last,m.index));last=m.index+m[0].length;
    if(m[2]!==undefined){const url=safeURL(m[1]||m[2]);if(url){const a=create('a','',m[2]);a.href=url;a.target='_blank';a.rel='noopener noreferrer';parent.append(a);}else append(m[2]);}
    else if(m[3]!==undefined){
      const label=m[3].trim(),norm=normTitle(label);
      const qid=questByTitle.get(norm),cid=chapterByTitle.get(norm);
      if(qid){const btn=create('button','quest-inline-link',label+' ↗');btn.type='button';btn.addEventListener('click',()=>openQuest(qid,btn));parent.append(btn);}
      else if(cid){const btn=create('button','quest-inline-link',label+' ↗');btn.type='button';btn.addEventListener('click',()=>{if(dialog.open)dialog.close();openChapter(cid);});parent.append(btn);}
      else parent.append(create('span','quest-inline-ref',label));
    }
    else if(m[4]){const code=m[4].toLowerCase();if(code==='r')styles=[];else if(/[0-9a-f]/.test(code))styles=['mc-'+code];else if(code==='l')styles.push('b');else if(code==='o')styles.push('i');else if(code==='n')styles.push('u');else if(code==='m')styles.push('s');}
    else if(m[6]){if(m[5]){const prev=stack.pop();if(prev)parent=prev;}else{const span=create('span',m[6].toLowerCase());stack.push(parent);parent.append(span);parent=span;}}
    else if(m[8])append('[Иллюстрация: '+m[8]+']');else append('\n');
  }
  append(text.slice(last));
}
const typeNames={retrieval:'Предметы',optional_retrieval:'Предметы · необязательно',crafting:'Изготовить',checkbox:'Подтвердить в квестбуке',hunt:'Охота',location:'Посетить место',fluid:'Жидкости',meeting:'Встретить',item:'Все предметы',choice:'Выбрать одну награду',xp:'Опыт',questcompletion:'Связанные квесты'};
function itemLabel(item){
  const term=terms.terms[terms.items[item.item+'/'+item.damage]];
  return term?term.ru:item.name;
}
function renderGroups(groups,target,reward,id){
  target.replaceChildren();
  if(!groups.length){target.append(create('p','empty-group',reward?'Наград нет.':'Дополнительных условий нет.'));return;}
  const taskDone=new Set(progress.tasks[id]||[]);
  for(const g of groups){
    const card=create('div','quest-group'),heading=create('div','quest-group-heading');heading.append(create('span','',typeNames[g.type]||g.type));
    if(!reward&&taskDone.has(g.index))heading.append(create('span','task-done','✓ Выполнено'));
    card.append(heading);
    for(const item of g.items){
      const row=create('div','quest-item'),slot=create('span','item-slot');slot.append(icon(item.icon));
      const name=create('span','item-name'),term=terms.terms[terms.items[item.item+'/'+item.damage]];
      if(term&&!/·/.test(item.name))name.append(termButton(term,null,termOptions));
      else appendTerms(name,item.name,terms,termOptions);
      name.title=item.item+' · '+item.damage;
      row.append(slot,name,create('span','item-count','× '+item.count.toLocaleString('ru-RU')));
      card.append(row);
    }
    if(g.quest&&book.quests[g.quest]){const link=create('button','relation-button',book.quests[g.quest].name+' ↗');link.addEventListener('click',()=>openQuest(g.quest,link));card.append(link);}else if(g.text){const text=create('p');appendTerms(text,g.text,terms,termOptions);card.append(text);}if(g.consume)card.append(create('p','reward-note','Предметы сдаются при выполнении.'));target.append(card);
  }
}
function stepsWord(n){const m=n%10,m100=n%100;return m===1&&m100!==11?'шаг':m>=2&&m<=4&&(m100<12||m100>14)?'шага':'шагов';}
const futureReasonLabel={direct:'открывает напрямую',exact:'нужен этот предмет',material:'использует материал',stem:'связанный крафт'};
function appendUsesSection(box,usesList,headingText){
  if(!usesList?.length)return;
  box.append(create('h5','guide-subhead',headingText));
  const ul=create('ul','guide-uses');
  for(const u of usesList){
    const li=create('li');appendTerms(li,u,terms,termOptions);ul.append(li);
  }
  box.append(ul);
}
function appendFutureQuests(box,futureList){
  if(!futureList?.length)return;
  box.append(create('h5','guide-subhead',`Понадобится в будущих квестах (${futureList.length})`));
  const wrap=create('div','guide-future-list');
  const limit=6;
  const makeBtn=hit=>{
    const tq=book.quests[hit.id];
    const btn=create('button','future-quest-btn '+stateOf(hit.id));btn.type='button';
    btn.append(icon(tq.icon,'future-icon'));
    const body=create('span','future-body');
    const titleRow=create('strong','',tq.name+(stateOf(hit.id)==='done'?' ✓':''));
    const meta=create('small','',hit.chapterName+' · '+(futureReasonLabel[hit.reason]||stateName(hit.id)));
    body.append(titleRow,meta);
    btn.append(body);
    btn.addEventListener('click',()=>openQuest(hit.id,btn));
    return btn;
  };
  for(const hit of futureList.slice(0,limit))wrap.append(makeBtn(hit));
  box.append(wrap);
  if(futureList.length>limit){
    const more=create('button','future-more-btn',`Показать ещё ${futureList.length-limit}`);more.type='button';
    more.addEventListener('click',()=>{
      for(const hit of futureList.slice(limit))wrap.append(makeBtn(hit));
      more.remove();
    });
    box.append(more);
  }
}
function renderGuideAndChain(id){
  const guideBox=$('detail-guide'),chainBox=$('detail-chain');
  guideBox.replaceChildren();chainBox.replaceChildren();
  const q=book.quests[id],g=guides[id],ch=chapterOf.get(id)||chapter;
  const endHere=ch?isChainEnd(id,ch,book):false;
  const matUses=matchMaterialUses(id,book,materials,terms);
  const futureList=usageIndex?futureQuestUsages(id,book,usageIndex,terms):[];
  const mergedMatUses=matUses.flatMap(m=>m.uses);

  if(g){
    guideBox.hidden=false;
    guideBox.classList.remove('is-auto');
    guideBox.append(create('h4','','★ Итог ветки · Зачем это нужно'));
    const outP=create('p','guide-outcome');appendTerms(outP,g.outcome,terms,termOptions);guideBox.append(outP);
    const whyP=create('p','guide-why');appendTerms(whyP,g.why,terms,termOptions);guideBox.append(whyP);
    const usesList=g.uses?.length?g.uses:mergedMatUses;
    appendUsesSection(guideBox,usesList,'Возможное применение (в GTNH в целом)');
    appendFutureQuests(guideBox,futureList);
    if(g.tags?.length){
      const row=create('div','guide-tags');
      for(const tag of g.tags){
        const btn=create('button','guide-tag','#'+tag);btn.type='button';
        btn.title='Найти связанные квесты по теме: '+tag;
        btn.addEventListener('click',()=>searchByTag(tag));
        row.append(btn);
      }
      guideBox.append(row);
    }
  }else if(endHere){
    const graph=chapterGraph(ch,book),anc=graph.ancestors(id).size;
    const targets=[...new Set(q.tasks.flatMap(t=>t.items.map(itemLabel)))].slice(0,5);
    if((anc>0&&targets.length)||mergedMatUses.length||futureList.length){
      guideBox.hidden=false;
      guideBox.classList.add('is-auto');
      guideBox.append(create('h4','',anc>0?`Финал ветки (${anc} ${stepsWord(anc)} до цели)`:'Финал ветки · Применение'));
      if(targets.length){
        const p=create('p','guide-why');
        appendTerms(p,'Эта цепочка завершается получением: '+targets.join(', ')+'.',terms,termOptions);
        guideBox.append(p);
      }
      if(matUses.length){
        for(const m of matUses)appendUsesSection(guideBox,m.uses,`Возможное применение · ${m.label}`);
      }
      appendFutureQuests(guideBox,futureList);
      if(!matUses.length&&!futureList.length&&targets.length){
        guideBox.append(create('p','guide-note','Необязательная/вспомогательная ветка: используется напрямую для удобства, ускорения работы на базе или как награда без жёсткой привязки к будущим квестам.'));
      }
    }else guideBox.hidden=true;
  }else if(matUses.length||futureList.length){
    guideBox.hidden=false;
    guideBox.classList.add('is-auto');
    guideBox.append(create('h4','','Где пригодится полученное'));
    if(matUses.length){
      for(const m of matUses)appendUsesSection(guideBox,m.uses,`Применение в GTNH · ${m.label}`);
    }
    appendFutureQuests(guideBox,futureList);
  }else{
    guideBox.hidden=true;
  }

  const endpoints=ch?chainEndpoints(id,book,ch,guides).slice(0,5):[];
  if(endpoints.length){
    chainBox.hidden=false;
    chainBox.append(create('h4','','Куда ведёт эта ветка'));
    const list=create('div','chain-list');
    for(const ep of endpoints){
      const targetQ=book.quests[ep.id],epGuide=guides[ep.id];
      const btn=create('button','chain-target '+stateOf(ep.id));btn.type='button';
      btn.append(icon(targetQ.icon,'chain-icon'));
      const body=create('span','chain-body');
      const head=create('strong','',targetQ.name);
      const meta=create('small','','через '+ep.steps+' '+stepsWord(ep.steps)+' · '+stateName(ep.id));
      body.append(head,meta);
      if(epGuide?.outcome)body.append(create('em','chain-outcome','★ '+epGuide.outcome));
      btn.append(body);
      btn.addEventListener('click',()=>openQuest(ep.id,btn));
      list.append(btn);
    }
    chainBox.append(list);
  }else{
    chainBox.hidden=true;
  }
}
function renderDetail(id){
  const q=book.quests[id];namedText($('detail-title'),q.name);$('detail-chapter').textContent=chapterOf.get(id)?.name||'Квест';$('detail-icon').replaceChildren(icon(q.icon));
  const completed=firstCompletion(questHistory,id);$('detail-history').hidden=!completed&&!progress.completed.has(id);
  $('detail-time').textContent=formatQuestTime(completed);$('detail-actor').textContent=actorLabel(completed);
  $('detail-time-note').textContent=(questHistory?.status==='stale'?'История показана из сохранённой копии. ':'')+timeNote(completed);
  $('detail-credit').textContent=completed?.first_credited.length?'Первый зарегистрированный зачёт: '+completed.first_credited.join(', ')+' · не обязательно автор действия':'';
  $('detail-status').textContent=stateName(id)+(q.repeatable?' · Повторяемый':'')+(progress.completed.has(id)?(q.rewards.length?(progress.claimed.has(id)?' · Награды получены хотя бы одним участником':' · Награды ещё не получены'):''):'' )+(progress.status==='stale'?' · Сохранённая копия':'');
  richText(q.description||'В этом квесте нет описания.',$('detail-description'));
  renderGuideAndChain(id);
  $('tasks-heading').textContent=q.task_logic==='OR'?'Задания · достаточно одного':'Задания';
  renderGroups(q.tasks,$('detail-tasks'),false,id);renderGroups(q.rewards,$('detail-rewards'),true,id);
  $('detail-relations').replaceChildren();
  function relation(key,label){const b=create('button','relation-button');if(!book.quests[key]){b.textContent=label+'Отсутствует в сборке · '+key;b.disabled=true;}else{b.append(icon(book.quests[key].icon,'rel-icon'),create('span','rel-mark',stateOf(key)==='done'?'✓':'↗'),document.createTextNode(label+book.quests[key].name));b.addEventListener('click',()=>openQuest(key,b));}$('detail-relations').append(b);}
  for(const key of q.requires)relation(key,'Требуется: ');
  for(const [key,value] of Object.entries(book.quests))if(value.requires.includes(id))relation(key,'Открывает: ');
  if(!$('detail-relations').children.length)$('detail-relations').append(create('p','empty-group','Связанных заданий нет.'));
  $('detail-id').textContent='ID: '+id;$('copy-notice').textContent='';
}
function openQuest(id,button=null,{updateRoute=true}={}){
  if(!book.quests[id])return;viewportControls.cancel();selected=id;if(button)opener=button;
  if(chapterOf.get(id)&&!chapter.nodes.some(n=>n.id===id))openChapter(chapterOf.get(id).id,{updateRoute:false});
  hideTip();renderDetail(id);if(!dialog.open)dialog.showModal();if(updateRoute)route(id,true);$('detail-close').focus();
}
function closeQuest(){dialog.close();}
dialog.addEventListener('close',()=>{selected=null;if(chapter)route();if(opener?.isConnected)opener.focus();hideTip();});
$('detail-close').addEventListener('click',closeQuest);dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeQuest();}});
$('copy-link').addEventListener('click',async()=>{try{const shortUrl=selected?new URL('q#'+encodeQuestId(selected),location.href).href:location.href;await navigator.clipboard.writeText(shortUrl);$('copy-notice').textContent='Ссылка скопирована';}catch{$('copy-notice').textContent='Скопируй адрес из строки браузера';}});
const viewportControls=bindQuestViewport(map,{panBy(dx,dy){pan.x+=dx;pan.y+=dy;drawTransform();hideTip();},zoomBy:zoom,onStart:hideTip});
map.addEventListener('keydown',e=>{if(e.target!==map)return;const dirs={ArrowLeft:[50,0],ArrowRight:[-50,0],ArrowUp:[0,50],ArrowDown:[0,-50]};if(dirs[e.key]){e.preventDefault();pan.x+=dirs[e.key][0];pan.y+=dirs[e.key][1];drawTransform();}else if(e.key==='+'||e.key==='=')zoom(1.2);else if(e.key==='-')zoom(1/1.2);else if(e.key.toLowerCase()==='r')fit();});
$('zoom-in').addEventListener('click',()=>zoom(1.3));$('zoom-out').addEventListener('click',()=>zoom(1/1.3));$('zoom-fit').addEventListener('click',fit);
$('chapters-toggle').addEventListener('click',()=>document.body.classList.toggle('chapters-open'));$('chapters-close').addEventListener('click',()=>document.body.classList.remove('chapters-open'));
$('quest-search').addEventListener('input',search);$('clear-search').addEventListener('click',()=>{$('quest-search').value='';search();$('quest-search').focus();});
$('quest-filter').addEventListener('change',()=>{updateNodes();search();});
new ResizeObserver(()=>{
  if(!chapter||!map.clientWidth||!map.clientHeight)return;
  const next={w:map.clientWidth,h:map.clientHeight};
  if(viewportSize){pan=preserveViewportCenter(pan,viewportSize,next);drawTransform();}
  viewportSize=next;
}).observe(map);
function navigate(){if(!book)return;const {quest:q,chapter:c}=parseQuestHash(location.hash);if(q&&book.quests[q]){openChapter(c||chapterOf.get(q)?.id,{updateRoute:false});openQuest(q,null,{updateRoute:false});}else{if(dialog.open)dialog.close();openChapter(c,{updateRoute:false});}}
window.addEventListener('popstate',navigate);
async function json(url){const res=await fetch(url,{cache:'no-cache'});if(!res.ok)throw new Error('HTTP '+res.status);return res.json();}
function freshness(){setUpdateInfo('quests',rawProgress.observed_at,rawProgress.status);$('quest-notice').textContent=progress.status==='ready'?'':progress.status==='stale'?'Не удалось обновить прогресс. Показано последнее успешное сохранение.':'Прогресс временно недоступен. Завершённые квесты не определены.';}
async function load(){
  $('quest-retry').hidden=true;$('quest-notice').textContent='Загрузка глав и прогресса…';
  try{
    const loaded=await Promise.all([
      json('api/v1/quests.json'),
      json('api/v1/quest-progress.json'),
      json('assets/quest-terms.json?v=3'),
      json('api/v1/quest-history.json').catch(()=>null),
      json('assets/quest-guides.json?v=2').catch(()=>null),
    ]);
    [book,rawProgress]=loaded;terms=createTermMatcher(loaded[2]);
    questHistory=loaded[3]?.schema===1?loaded[3]:null;
    guides=loaded[4]?.schema===1&&loaded[4].guides?loaded[4].guides:{};
    materials=loaded[4]?.schema===1&&loaded[4].materials?loaded[4].materials:{};
    if(book.schema!==1||!book.chapters?.length||rawProgress.schema!==1)throw new Error('Неверный формат квестбука');
    indexTitles();
    usageIndex=buildUsageIndex(book,terms);
    progress=progressModel(rawProgress);renderChapters();
    if(location.hash)navigate();else{const tech=book.chapters.slice(0,7).filter(c=>chapterStats(c,progress).done>0);openChapter((tech.at(-1)||book.chapters[0]).id);}
    freshness();
  }catch{setUpdateInfo('quests',undefined,'error');$('quest-notice').textContent='Не удалось загрузить квестбук. Проверь подключение и повтори попытку.';$('quest-retry').hidden=false;}
}
$('quest-retry').addEventListener('click',load);
let refreshing=false;
async function refresh(){if(document.hidden||!book||refreshing)return;refreshing=true;try{const [latest,h]=await Promise.all([json('api/v1/quest-progress.json'),json('api/v1/quest-history.json').catch(()=>null)]);if(latest.schema!==1)throw new Error('schema');rawProgress=latest;progress=progressModel(latest);if(h?.schema===1)questHistory=h;else if(questHistory)questHistory={...questHistory,status:'stale'};freshness();updateCounts();updateNodes();search();if(selected)renderDetail(selected);}catch{setUpdateInfo('quests',undefined,'error');$('quest-notice').textContent='Связь потеряна. Показана последняя загруженная копия прогресса.';}finally{refreshing=false;}}
setInterval(refresh,60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
load();
