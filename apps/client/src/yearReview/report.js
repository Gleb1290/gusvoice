const edition=(()=>{
 const d=window.recapInput,me=d.me,all=d.team;
 const year=d.year,scope=d.scope;
 const ru=n=>n.toLocaleString('ru-RU'), date=s=>new Date(s+'T12:00Z').toLocaleDateString('ru-RU',{day:'numeric',month:'long',timeZone:'UTC'});
 const clock=h=>String(h).padStart(2,'0')+':00';
 const dur=s=>s===0?'0 мин':s<60?'меньше минуты':Math.floor(s/3600)?ru(Math.floor(s/3600))+' ч '+Math.floor(s%3600/60)+' мин':Math.floor(s/60)+' мин';
 const range=(d.final?year+' год':'по '+date(d.through)+' '+year);
 const label=i=>i===2?d.server:'Моя история';
 const segments=typeof Intl.Segmenter==='function'?[...new Intl.Segmenter('ru').segment(d.server)].map(x=>x.segment):Array.from(d.server);
 const shortName=segments.length>27?segments.slice(0,26).join('')+'…':d.server;
 const marker=shortName+' · '+year;
 const nMonths=+d.through.slice(5,7);
 const months=['Янв','Фев','Мар','Апр','Май','Июн','Июл','Авг','Сен','Окт','Ноя','Дек'].slice(0,nMonths);
 const dates=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'].slice(0,nMonths);
 const rows=Object.entries(me.days).sort(([a],[b])=>a.localeCompare(b)).map(([day,x])=>[day,x.s,x.c]);
 const firstVisits=rows.slice(0,2);
 const empty=me.optedOut?'Личная статистика скрыта.':'В этом году пока нет записей о твоих заходах в голос.';
 const hidden='Для общей сводки нужны хотя бы три участника с данными.';
 function lamp(v,kind){
  const by=Array(nMonths).fill(0),days=by.slice(),together=by.slice();
  for(const [stamp,x]of Object.entries(v.days)){
    const i=+stamp.slice(5,7)-1;by[i]+=x.s/60;together[i]+=x.c/60;days[i]++
  }
  const seconds=kind===1?firstVisits[0]?.[1]||0:v.seconds;
  const peak=by.indexOf(Math.max(...by));
  const story=!seconds?(kind===2?hidden:empty):kind===2?'Участников — '+all.users+'. С показом экрана — '+dur(v.sharing)+'.':kind===1?date(rows[0][0])+'. В компании — '+dur(rows[0][2])+'.':'Дней в голосе — '+rows.length+'. В компании — '+dur(v.company)+'.';
  return {by,together,days,seconds,mins:Math.floor(seconds/60),peak,story,sub:kind===2?'в голосе у всей команды':kind===1?'в первый день в голосе':'в голосе за год'}
 }
 const profiles=[lamp(me,0),lamp(me,1),lamp(all,2)];
 function pass(v,i){
  let a=Object.entries(v.days).sort(([a,x],[b,y])=>(i===1?0:y.s-x.s)||a.localeCompare(b));
  if(!a.length)return ['—',i===2?'Команда в пути':'Всё впереди',i===2?hidden:empty,range];
  const [stamp,x]=a[0],equals=a.filter(r=>r[1].s===x.s).length;
  return [date(stamp),['Твой рекорд за день','Первый день в голосе','Самый оживлённый день'][i],
   (i===2?'На всех набралось ':'В голосе — ')+dur(x.s)+'. В компании — '+dur(x.c)+'.',
   i!==1&&equals>1?'Дней с таким итогом — '+equals+'. Показан первый.':range]
 }
 function cove(v,i){
  const max=Math.max(...v.hours);
  const hour=i===1?v.first?.hour:v.hours.indexOf(max);
  if(!max)return {hour:18,none:true,lead:'Часы ждут',text:i===2?hidden:empty,ps:'Можно покрутить стрелки вручную.'};
  return {hour,lead:['Твой час в голосе','Твой первый заход','Любимый час команды'][i],text:i===1?date(v.first.date)+' ты впервые за этот год появился в голосе между '+clock(hour)+' и '+clock((hour+1)%24)+'.':'С '+clock(hour)+' до '+clock((hour+1)%24)+' в голосе набралось '+dur(max)+'.',ps:i===1?'По первому сохранённому срезу.':'Сложили время за этот час во все дни.'}
 }
 function island(v,i,w){
  const value=w?v.rounds:v.goose,first=w?v.firstWheel:v.firstGoose;
  if(w?me.gamesHidden:me.coinsHidden)return ['—',w?'Колесо ждёт':'На охоте тихо',w?'Игровая статистика недоступна.':'Статистика поимок недоступна.',range];
  if(!value)return ['—',w?'Колесо ждёт':'На охоте тихо',i===2?hidden:w?'В этом году нет завершённых игр в колесо.':'В этом году первый гусь ещё не пойман.',range];
  if(i===1)return [date(first),w?'Твоя первая игра':'Твой первый гусь',w?'Твоё первое завершённое вращение в этом году.':'В этот день в журнале появилась первая поимка за год.',range];
  return w?[ru(v.hits),i===2?'Раундов с джекпотом':'Выплат джекпота', (i===2?'Игроков — '+v.players+'. ':'')+'Вращений — '+v.rounds+'. Ставок — '+v.bets+'.',i===2?'Каждый раунд учитывается один раз.':'Только твои выплаты.']:
   [ru(value),'Гусей поймано',i===2?'На охоту вышли '+v.hunters+' чел. Капитан проверяет треуголку.':'Первый гусь попался '+date(first)+'. Считаем и поимки без награды.',range]
 }
 const series=fn=>[fn(me,0),fn(me,1),fn(all,2)];
 const summary=all.users?[all.regular+' из '+all.users,'снова встречались','В одном канале с одним и тем же человеком не меньше часа за три разных дня или больше.']:['—','У каждого свой маршрут',hidden];
 const mates={one:'постоянный попутчик',few:'постоянных попутчика',many:'постоянных попутчиков'};
 const pier=me.seconds?[String(me.regular),mates[new Intl.PluralRules('ru').select(me.regular)],'В компании ты провёл '+dur(me.company)+'. Считаем время рядом, без имён.']:['Впереди','первое плавание','Время в голосе появится после первых встреч.'];
 const postcard=[all.users?'В голосе '+dur(all.seconds):'',all.hunters?'Гусей поймано '+ru(all.goose):'',all.players?'Джекпотов '+ru(all.hits):''].filter(Boolean).join('     ✦     ')||'Спасибо, что были рядом!';
 return {scope,label,marker,range,year,months,dates,date,dur,rows,firstVisits,profiles,pass:series(pass),eve:series(cove),cape:series((v,i)=>island(v,i,false)),luck:series((v,i)=>island(v,i,true)),summary,pier,postcard};
})();
const journal=(()=>{
 const progressSlot='gusvoice.year.v1.'+edition.scope;

 const read=()=>{try{const x=JSON.parse(localStorage.getItem(progressSlot));if(x&&Array.isArray(x.seen))return x}catch{}return {}};
 const stored=read(),seen=new Set((stored.seen||[]).filter(i=>Number.isInteger(i)&&i>=0&&i<6));
 const enough=[0,1,2,3,4].every(n=>seen.has(n));
 const lifted=(stored.lifted===true&&enough);
 let taps=enough&&[1,2].includes(stored.taps)?stored.taps:0;
 if(!lifted)seen.delete(5);
 let last=lifted;
 function save(opened=false,level=taps){

   last||=opened;taps=last?0:Math.min(level,2);
   try{localStorage.setItem(progressSlot,JSON.stringify({seen:[...visited],lifted:last,taps}))}catch{}
 }
 return {seen,lifted,taps,save}
})();
