import {setUpdateInfo} from './update-info.js?v=1';
import {formatQuestTime,actorLabel,timeNote} from './quest-history.js?v=1';
import {encodeQuestId} from './quest-model.js?v=2';
const $=id=>document.getElementById(id),make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;e.textContent=text;return e;};
let history=null;
function render(){
 if(!history)return;const query=$('history-search').value.trim().toLocaleLowerCase('ru-RU'),filter=$('history-filter').value;
 const rows=history.completions.filter(q=>(filter==='all'||q.precision===filter)&&(!query||`${q.name} ${q.english_name} ${q.chapter}`.toLocaleLowerCase('ru-RU').includes(query))).sort((a,b)=>(a.at===null)-(b.at===null)||(b.at||'').localeCompare(a.at||'')||a.name.localeCompare(b.name,'ru'));
 $('history-count').textContent=`Записей: ${rows.length}`;const fragment=document.createDocumentFragment();
 for(const row of rows){const card=make('section','history-row','');card.dataset.precision=row.precision;const a=make('a','',row.name+(row.cycle>1?` · повтор ${row.cycle}`:''));a.href='quests.html#'+encodeQuestId(row.quest_id);card.append(a,make('p','history-time',formatQuestTime(row)),make('p','',actorLabel(row)));if(row.first_credited.length)card.append(make('p','',`Первый зачёт в журнале: ${row.first_credited.join(', ')}`));if(timeNote(row))card.append(make('p','',timeNote(row)));card.append(make('small','',row.chapter+(row.current?'':' · сейчас не отмечен выполненным')));fragment.append(card);}
 $('history-list').replaceChildren(fragment);
}
async function load(){if(document.hidden)return;try{const response=await fetch('api/v1/quest-history.json',{cache:'no-cache'});if(!response.ok)throw new Error();const data=await response.json();if(data.schema!==1||!Array.isArray(data.completions))throw new Error();history=data;setUpdateInfo('history',data.observed_at,data.status);const c=data.coverage;$('history-summary').textContent=`Выполнено ${data.completed_quests} / ${data.total_quests} · по журналу: ${c.recorded} · из сохранений: ${c.saved} · без даты: ${c.unknown}`;$('history-notice').textContent=data.status==='ready'?'':data.status==='stale'?'Показана последняя успешная копия истории.':'История временно недоступна.';render();}catch{setUpdateInfo('history',undefined,'error');$('history-notice').textContent=history?'Связь потеряна. Сохранённые записи остаются на странице.':'Не удалось загрузить историю. Проверь подключение и обнови страницу.';}}
$('history-search').addEventListener('input',render);$('history-filter').addEventListener('change',render);document.addEventListener('visibilitychange',()=>{if(!document.hidden)load();});setInterval(load,60000);load();
