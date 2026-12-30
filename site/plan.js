// Отдельный корень для стилей и обработчиков плана.
function mountCommunicationPlan(host, plan, days, previousDays, currentDay, studio, studioNames, period, selectStudio) {
'use strict'
const shadow=host.attachShadow({mode:'open'})
shadow.innerHTML='<link rel="stylesheet" href="plan.css?v=20261231-2"><div id="report"></div><div class="tip" id="tip" hidden></div><dialog id="detail"></dialog>'
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const dayNo=v=>Math.floor(Date.parse(v+'T00:00:00Z')/86400000)
const todayNo=dayNo(currentDay)
const p=period==='today'?0:period==='1d'?1:period.includes('week')?2:4
const a=dayNo(days[0]),b=dayNo(days.at(-1)), s=studio?studioNames.indexOf(studio)+1:0
let ch=0,mode=0,weekly=0,table=0,page=1,sortKey='n',dir=-1,rows=[],filtered=[]
const studios=['Вся сеть',...studioNames.map(esc)]
const $=id=>shadow.getElementById(id), pad=n=>String(n).padStart(2,'0'), fmt=n=>n.toLocaleString('ru-RU'), pct=(n,d)=>d?Math.round(n*100/d)+'%':'—', ratio=(n,d)=>fmt(n)+' из '+fmt(d)
const types=['3 дня','14 дней','90 дней','Первичные'],channels=['Все','Звонок','Мессенджер'],periods=['Сегодня','Вчера','Текущая неделя','Прошлая неделя','Текущий месяц','Прошлый месяц']
const date=d=>new Date(d*86400000), dt=d=>pad(date(d).getUTCDate())+'.'+pad(date(d).getUTCMonth()+1), span=(a,b)=>a===b?dt(a):dt(a)+' – '+dt(b), dow=d=>['вс','пн','вт','ср','чт','пт','сб'][date(d).getUTCDay()]
const status={call:'Поговорили',na:'Не дозвонились',msg:'Написали',skip:'Пропуск',new:'В работу',retry:'Повторить звонок',carry:'Пропуск',unknown:'Нет данных'}
function source(t){return [...new Set(t.history.map(e=>e.source.toLowerCase()))].join(' и ')}
function typeLabel(t){return t.type===3?'Первичный · '+source(t):types[t.type]}
function previous(t){
 if(t.type!==3)return ''
 return '<section class="note previous"><h3>Первичное обращение</h3>'+t.history.map(e=>'<div class="summaryLine"><b>'+dt(t.d-1)+' · '+e.time+' · '+e.source+'</b><div>'+e.text+'</div></div>').join('')+'</section>'
}

const completed=k=>['call','na','msg'].includes(k)
const tasks=plan.rows.map((r,id)=>{
 const d=dayNo(r.d),st=studioNames.indexOf(r.s)+1
 const history=(r.origin||[]).map(o=>({source:o.channel==='calls'?'Звонок':'Переписка',time:esc(o.time),text:esc(o.text||'Нет описания')}))
 const h=(r.h||[]).map(([when,k,time])=>{
  const own=r.on===when
  return {j:dayNo(when),k,time:esc(time),inbound:own&&r.inbound,answer:own?esc(r.c):'',replied:own&&r.o==='ans'}
 })
 if(plan.today===currentDay&&r.w)h.push({j:todayNo,k:r.w==='missed'?'carry':r.w,time:'',answer:''})
 const digits=String(r.p||'').replace(/\D/g,'')
 const phone=digits.replace(/^7(\d{3})(\d{3})(\d{2})(\d{2})$/,'+7 $1 $2-$3-$4')
 return {id,d,st,phone,type:['3d','14d','90d','primary'].indexOf(r.t),name:esc(r.n||'Без имени'),h,history,
  book:r.o==='booked'&&r.b?dayNo(r.b):null,
  final:{k:r.st||'unknown',time:esc(r.at),inbound:r.inbound,j:r.on?dayNo(r.on):d,answer:esc(r.c),replied:r.o==='ans'}}
})
function finalEvent(t){return t.final}
function view(t,e){
 const done=completed(e.k), own=e===t.final||e.j===t.final.j
 const book=own?t.book:null
 return {...t,...e,book,done,ontime:done&&t.h.some(x=>x.j===t.d&&completed(x.k)),booked:book!=null,
 channel:e.k==='msg'?2:done?1:0}
}
function stats(list,c=0){
 let done=list.filter(t=>t.done&&(!c||t.channel===c)),miss=list.filter(t=>t.k==='skip')
 return {na:done.filter(t=>t.k==='na').length,n:list.length,f:done.length,o:done.filter(t=>t.ontime).length,m:miss.length,z:done.filter(t=>t.booked).length,u:miss.filter(t=>t.booked).length}
}
const hints={
'Запланировано':'Задания по исходной дате плана. Переносы не увеличивают план. У клиента может быть несколько заданий.',
'Выполнено':'Доля заданий с разговором, попыткой дозвониться или ручным сообщением. Разговор от 10 секунд учитывается и при входящем звонке.',
'В срок':'Доля плана, по которой первое касание было в назначенный день. Недозвон тоже считается попыткой.',
'Пропущено':'Задания без зафиксированного касания. Даже если клиент записался, пропуск остаётся в статистике.',
'Записались':'Из выполненных заданий считаем те, где запись создана в любой студии в день фактического касания или в следующие 7 дней. Важна дата создания записи. Данные могут уточняться.',
'Записались без касания':'Учитываем запись в любой студии в день запланированного касания и следующие 7 дней. Пропуск сохраняется. Канал записи неизвестен.',
'Динамика':'Задания сгруппированы по дате плана. Выполнение и соблюдение срока считаются от плана, запись — от выполненных. Наведите на точку для точных чисел.',
'Типы коммуникаций':'Через 3 дня после первого визита или через 14 и 90 дней после последнего при 3 и более визитах. Первичные — обращения за день до плана без действующей записи на утро. Один номер учитываем один раз. Переключатель показывает канал повторного контакта, источник обращения указан в списке клиентов. Недозвон относится к звонкам. Переключатель меняет только этот блок.',
'По студиям':'Для первичных — студия обращения, для остальных — студия последнего визита. Нажмите на название, чтобы открыть отчёт по студии. Нажмите на число для списка заданий. «Не дозвонились» — доля плана с итоговым недозвоном. Эти задания входят в выполненные. Столбцы можно сортировать. Цвет полоски зависит от показанного процента. До 40% — оранжевый, 40–69% — жёлтый, от 70% — зелёный.',
'Клиенты':'Одна строка соответствует заданию. Нажмите на строку для истории и краткого содержания первичного обращения. Перенесённые пропуски на сегодня видны в обоих фильтрах «В работу» и «Пропуск». Поиск и фильтры меняют только список. Выгрузка включает все его страницы.',
'Сегодня':'Утренний план включает новые задания, пропуски этой недели и одну повторную попытку после недозвона. Результаты появятся при обновлении завтра.',
'Вчера':'Все задания в работе вчера, включая перенесённые. Учитывается результат именно за вчера. В недельной сводке задание остаётся на исходной дате плана.'
}
const info=k=>'<button class="info" aria-label="Пояснение · '+k+'" data-info="'+k+'">i</button>',seg=(key,names,v)=>names.map((x,i)=>'<button data-key="'+key+'" data-v="'+i+'" class="'+(v===i?'on':'')+'" aria-pressed="'+(v===i)+'">'+x+'</button>').join(''),group=(...args)=>'<div class="seg">'+seg(...args)+'</div>'
const matchMetric=(t,k)=>({n:true,f:t.done,o:t.ontime,m:t.k==='skip',z:t.done&&t.booked,na:t.k==='na',phone:t.channel===1,msg:t.channel===2,work:['new','carry'].includes(t.k),carry:t.k==='carry',retry:t.k==='retry'})[k]
function comparison(){
 if(p<2)return null
 let start=dayNo(previousDays[0]),end=dayNo(previousDays.at(-1))
 if(period==='cur_week'||period==='cur_month')end=Math.min(end,start+b-a)
 if(start<dayNo(plan.since)||!previousDays.filter(d=>dayNo(d)<=end).every(d=>plan.days[d]))return null
 let list=tasks.filter(t=>(!s||t.st===s)&&t.d>=start&&t.d<=end).map(t=>view(t,finalEvent(t)))
 return {prev:stats(list),now:stats(rows),label:span(start,end)}
}
function change(k,comp){
 if(!comp)return ''
 const {prev,now,label}=comp
 let d=den(k),plan=k==='n'
 if(!prev.n||(!plan&&(!prev[d]||!now[d])))return '<div class="delta">Нет базы для сравнения</div>'
 let diff=Math.round(100*(plan?(now.n-prev.n)/prev.n:now[k]/now[d]-prev[k]/prev[d]))
 let tone=plan||!diff?'':(k==='m'?-diff:diff)>0?'positive':'negative'
 return '<div class="delta '+tone+'">'+(diff?(diff>0?'↑ ':'↓ ')+Math.abs(diff)+(plan?'%':' п. п.'):'=')+' к '+label+'</div>'
}
function tile(label,val,sub,key,k,comp){
 return '<div class="card"><div class="label">'+label+info(key)+'</div><button class="jump number" data-metric="'+k+'" aria-label="'+label+' · '+val+' · показать задания">'+val+'</button><div class="sub">'+sub+'</div>'+change(k,comp)+'</div>'
}
function render(){
 let today=p===0,day=p<2
 rows=[]
 for(let t of tasks){
 if(s&&t.st!==s)continue
 if(day){let e=t.h.find(x=>x.j===a);if(e)rows.push(view(t,e))}
 else if(t.d>=a&&t.d<=b)rows.push(view(t,finalEvent(t)))
 }
 rows.sort((x,y)=>y.d-x.d||x.id-y.id)
 let {n,f,o,m,z,u}=stats(rows),count=k=>rows.filter(t=>t.k===k).length
 let vals=today?[['Всего на сегодня',n,'На утро '+dt(a)],['В работу',count('new')+count('carry'),'Новые и перенесённые пропуски'],['Из них с пропуском',count('carry'),'Перенесены с этой недели'],['Повторить звонок',count('retry'),'Вчера не дозвонились']]:p===1?[['Было в работе',n,'Включая переносы'],['Позвонили',count('call')+count('na'),count('call')+' разговоров · '+count('na')+' недозвонов'],['Написали',count('msg'),'В мессенджере'],['Пропустили',m,'Без касания']]:[['Запланировано',fmt(n),'Заданий за период'],['Выполнено',pct(f,n),ratio(f,n)],['В срок',pct(o,n),ratio(o,n)+' по плану'],['Пропущено',pct(m,n),ratio(m,n)],['Записались',pct(z,f),ratio(z,f)+' выполненных']]
 let comp=comparison(),metrics=today?['n','work','carry','retry']:day?['n','phone','msg','m']:['n','f','o','m','z']
 $('report').innerHTML='<div class="bar context"><b>'+studios[s]+' · '+span(a,b)+'</b><span class="sub">'+(day?'Утреннее обновление':b+7>=todayNo?'Записи ещё могут добавиться в течение 7 дней':'Данные по дате плана')+'</span></div><div class="kpis'+(day?' daily':'')+'">'+vals.map((x,i)=>tile(...x,day?periods[p]:x[0],metrics[i],comp)).join('')+'</div>'+
 (today?'':'<div class="note">Записались без касания '+info('Записались без касания')+'　<b>'+ratio(u,m)+' пропусков</b></div>')+
 (!day?'<div class="grid"><section id="plot" class="card"></section><section id="types" class="card"></section></div>':'')+
 (!s&&!day?'<details class="section card"><summary class="row"><h2>По студиям '+info('По студиям')+'</h2><span class="pill">'+(studios.length-1)+' студий</span></summary><div id="branches" class="scroll"></div></details>':'')+
 '<section class="section card" id="list"></section>'
 if(!day){plot();byType();if(!s)branches()}
 clients()
}
let pts=[]
const colors=['#267ae3','#8b68da','#20a398'],names={na:'Не дозвонились',n:'План',f:'Выполнено',o:'В срок',m:'Пропущено',z:'Записались'},den=k=>k==='z'?'f':'n',series=()=>mode?['f','o','z']:['f','m']
function plot(){
 pts=[]
 for(let j=a;j<=b;){let end=weekly?Math.min(b,j+(7-date(j).getUTCDay())%7):j;pts.push({label:j===end?dt(j)+', '+dow(j):span(j,end),tick:dt(j),...stats(rows.filter(t=>t.d>=j&&t.d<=end))});j=end+1}
 let keys=series(),max=mode?100:Math.max(4,Math.ceil(Math.max(...pts.map(t=>t.n))/4)*4),x=i=>pts.length===1?258:42+432*i/(pts.length-1),y=(t,k)=>184-163*(mode?100*t[k]/(t[den(k)]||1):t[k])/max
 let svg='<svg class="chart" viewBox="0 0 510 220" aria-label="Динамика по дате плана">'
 for(let i=0;i<5;i++){let h=184-163*i/4;svg+='<path d="M40 '+h+'H487" stroke="var(--grid)"/><text x="34" y="'+(h+4)+'" text-anchor="end">'+max*i/4+(mode?'%':'')+'</text>'}
 keys.forEach((k,j)=>{
 let valid=t=>t.n&&(!mode||t[den(k)])
 svg+='<path stroke="'+colors[j]+'" stroke-width="2.7" fill="none" stroke-linejoin="round" d="'+pts.map((t,i)=>valid(t)?((i&&valid(pts[i-1])?'L':'M')+x(i)+' '+y(t,k)):'').join(' ')+'"/>'
 pts.forEach((t,i)=>{if(valid(t))svg+='<circle cx="'+x(i)+'" cy="'+y(t,k)+'" r="4" fill="'+colors[j]+'" stroke="white" />'})
 })
 let step=Math.ceil(pts.length/7),w=432/Math.max(1,pts.length-1)
 pts.forEach((t,i)=>{if(i===pts.length-1||i%step===0&&pts.length-1-i>=step*.65)svg+='<text x="'+x(i)+'" y="208" text-anchor="middle">'+t.tick+'</text>'
 svg+='<g tabindex="0" data-i="'+i+'"><line class="guide" x1="'+x(i)+'" x2="'+x(i)+'" y1="13" y2="186" opacity="0" stroke="#a9bacc" stroke-dasharray="4 3"/><rect x="'+(x(i)-w/2)+'" y="10" width="'+w+'" height="180" fill="transparent"/></g>'})
 $('plot').innerHTML='<div class="bar"><h2>Динамика '+info('Динамика')+'</h2>'+group('mode',['Количество','Проценты'],mode)+'</div><div class="bar"><div class="legend">'+keys.map((k,i)=>'<span><i class="dot series'+i+'"></i>'+names[k]+'</span>').join('')+'</div>'+(p>=4?group('weekly',['По дням','По неделям'],weekly):'')+'</div>'+(table?'<div class="scroll chartTable"><table><thead><tr><th>Дата</th>'+keys.map(k=>'<th>'+names[k]+'</th>').join('')+'</tr></thead><tbody>'+pts.map(t=>'<tr><td>'+t.label+'</td>'+keys.map(k=>'<td>'+ (mode?pct(t[k],t[den(k)])+'<small>'+ratio(t[k],t[den(k)])+'</small>':t[k])+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':svg+'</svg>')+'<button class="link" data-key="table" data-v="'+(1-table)+'">'+(table?'Показать график':'Показать таблицей')+'</button>'
 $('plot').querySelectorAll('[data-i]').forEach(g=>{
 function show(){let t=pts[g.dataset.i];popup(g,'<b>'+t.label+' · план '+t.n+'</b>'+keys.map((k,i)=>'<div><i class="dot series'+i+'"></i>'+names[k]+'　'+pct(t[k],t[den(k)])+' · '+ratio(t[k],t[den(k)])+'</div>').join(''),true)}
 g.onmouseenter=g.onfocus=show;g.onmouseleave=g.onblur=hide;g.onclick=e=>{e.stopPropagation();show()}
 })
}
function meter(value,total){
 if(!total)return '—'
 const percent=Math.round(100*value/total),tone=percent<40?'low':percent<70?'mid':'high'
 return '<span class="meter"><span class="track" aria-hidden="true"><i class="'+tone+'" data-fill="'+percent+'"></i></span><b>'+percent+'%</b></span>'
}
function cells(t,keys,bars=false){
 return keys.map(k=>{
  const wrap=html=>bars?'<button class="jump" data-metric="'+k+'" data-st="'+(t.i||0)+'" title="Задания · '+(t.name||studios[0])+' · '+names[k]+'">'+html+'</button>':html
  if(k==='n')return '<td>'+wrap(fmt(t.n))+'</td>'
  const value=bars&&(k==='f'||k==='o')?meter(t[k],t.n):'<b>'+pct(t[k],t[den(k)])+'</b>'
  return '<td>'+wrap(value+'<small>'+fmt(t[k])+'</small>')+'</td>'
 }).join('')
}
function byType(){
 let keys=['n','f','o','z']
 function line(label,list){return '<tr><td>'+label+'</td>'+cells(stats(list,ch),keys)+'</tr>'}
 $('types').innerHTML='<div class="bar"><h2>Типы коммуникаций '+info('Типы коммуникаций')+'</h2>'+group('ch',channels,ch)+'</div><div class="scroll"><table class="compact"><thead><tr><th>Тип</th>'+keys.map(k=>'<th>'+names[k]+'</th>').join('')+'</tr></thead><tbody>'+types.map((x,i)=>line('<b>'+x+'</b><small>'+(i===3?'Без записи':i?'3+ визита':'Первый визит')+'</small>',rows.filter(t=>t.type===i))).join('')+'</tbody><tfoot>'+line('Итого',rows)+'</tfoot></table></div><div class="sub">'+(ch?'План общий. Проценты выполнения показывают вклад канала в план. Записи считаем от выполненных через этот канал.':'Выполнение и срок считаем от плана, записи — от выполненных. Под процентами указано число заданий.')+'</div>'
}
function branches(){
 let keys=['n','f','o','na','m','z'],list=studios.slice(1).map((name,i)=>({name,i:i+1,...stats(rows.filter(t=>t.st===i+1))})),v=t=>sortKey==='n'?t.n:t[sortKey]/(t[den(sortKey)]||1)
 list.sort((x,y)=>dir*(v(x)-v(y)))
 $('branches').innerHTML='<table class="spaced"><thead><tr><th>Студия</th>'+keys.map(k=>'<th><button class="sort" data-sort="'+k+'">'+names[k]+(sortKey===k?(dir===1?' ↑':' ↓'):' ↕')+'</button></th>').join('')+'</tr></thead><tbody>'+list.map(t=>'<tr><td><button class="link" data-key="s" data-v="'+t.i+'">'+t.name+'</button></td>'+cells(t,keys,true)+'</tr>').join('')+'</tbody><tfoot><tr><td>Итого</td>'+cells(stats(rows),keys,true)+'</tr></tfoot></table>'
 $('branches').querySelectorAll('[data-fill]').forEach(i=>i.style.width=i.dataset.fill+'%')
}
const opts=arr=>arr.map((x,i)=>'<option value="'+i+'">'+x+'</option>').join('')
let choices,drill=null,dateDir=0
function clients(){
 drill=null;dateDir=0
 choices=p===0?['new','carry','retry']:['call','na','msg','skip']
 $('list').innerHTML='<div class="bar"><h2>Клиенты '+info('Клиенты')+'</h2><button class="link" id="csv">↓ Скачать CSV</button></div><div class="row filters"><input type="search" id="q" placeholder="Имя, телефон или ответ"><select id="type">'+opts(['Все типы',...types])+'</select><select id="state">'+opts(['Все статусы',...choices.map(k=>status[k]),...(p===0?['Только новые']:[])])+'</select>'+(p?'<select id="result">'+opts(['Все итоги','Есть запись','Запись без касания','Без записи','Есть ответ','Нет ответа','Клиент позвонил сам'])+'</select>':'')+'<button class="link" id="resetList">Сбросить фильтры</button></div><div id="chip"></div><div id="body"></div>'
 for(let el of $('list').querySelectorAll('input,select'))el.oninput=filter
 $('csv').onclick=download;$('resetList').onclick=()=>clients();filter()
}
function filter(){
 let q=$('q').value.trim().toLowerCase(),num=q.replace(/\D/g,''),r=Number($('result')?.value||0)
 filtered=rows.filter(t=>(!drill||(!drill.st||t.st===drill.st)&&matchMetric(t,drill.k))&&(!q||(t.name+' '+(t.answer||'')).toLowerCase().includes(q)||num&&t.phone.replace(/\D/g,'').includes(num))&&(!$('type').selectedIndex||t.type===$('type').selectedIndex-1)&&(!$('state').selectedIndex||(p===0&&$('state').selectedIndex===4?t.k==='new':statusKeys(t.k).includes(choices[$('state').selectedIndex-1])))&&[true,t.booked,t.booked&&!t.done,!t.booked,!!t.answer||t.replied,t.done&&!t.answer&&!t.replied,t.inbound][r])
 let order={carry:0,retry:1,new:2}
 if(dateDir)filtered.sort((x,y)=>dateDir*(x.d-y.d))
 else if(!p)filtered.sort((x,y)=>Number(y.type===3)-Number(x.type===3)||order[x.k]-order[y.k]||x.d-y.d)
 page=1;draw()
}
const statusKeys=k=>k==='carry'?['new','carry']:[k]
const badges=k=>statusKeys(k).map(code=>'<span class="badge '+code+'">'+status[code]+'</span>').join(' ')
function outcome(t){
 let tags=[]
 if(t.booked)tags.push('<span class="badge booked">Запись создана '+dt(t.book)+'</span>')
 if(t.answer||t.replied)tags.push('<span class="badge answered">Ответили</span>')
 if(t.k==='unknown')return 'Нет данных'
 return (tags.join(' ')|| (t.done?'Нет ответа':'Нет касания'))+'<small>'+(t.booked&&!t.done?'Без касания':t.answer)+'</small>'
}
const extra=t=>t.inbound?'Клиент позвонил сам':t.time?dt(t.j)+' · '+t.time:''
function draw(){
 let n=filtered.length,last=Math.max(1,Math.ceil(n/10)),start=(page-1)*10
 $('body').innerHTML='<div class="scroll"><table class="clients"><thead><tr><th><button class="sort" id="dateSort" title="По дате плана, повторный клик меняет порядок">План '+(dateDir===1?'↑':dateDir===-1?'↓':'↕')+'</button></th><th>Клиент</th>'+(!s?'<th>Студия</th>':'')+'<th>Тип</th><th>Статус</th>'+(p?'<th>Итог</th>':'')+'<th></th></tr></thead><tbody>'+filtered.slice(start,start+10).map(t=>'<tr data-open="'+t.id+'"><td>'+dt(t.d)+' · '+dow(t.d)+'</td><td><button class="link">'+t.name+'</button><button class="copy" data-copy="'+t.id+'" title="Скопировать телефон">'+t.phone+'</button></td>'+(!s?'<td>'+studios[t.st]+'</td>':'')+'<td>'+'<b>'+(t.type===3?'Первичный':types[t.type])+'</b>'+(t.type===3?'<small>'+source(t)+'</small>':'')+'</td><td>'+badges(t.k)+'<small>'+extra(t)+'</small></td>'+(p?'<td>'+outcome(t)+'</td>':'')+'<td class="arrow">›</td></tr>').join('')+'</tbody></table></div><div class="bar pager"><span class="sub">'+(n?(start+1)+'–'+Math.min(start+10,n)+' из '+fmt(n):'По этим фильтрам заданий нет')+'</span><div class="row"><button id="prev" '+(page===1?'disabled':'')+'>‹ Назад</button>'+page+' / '+last+'<button id="next" '+(page===last?'disabled':'')+'>Далее ›</button></div></div>'
 $('dateSort').onclick=()=>{dateDir=dateDir===0?1:dateDir===1?-1:0;filter()}
 $('prev').onclick=()=>{page--;draw()};$('next').onclick=()=>{page++;draw()}
}
function csvField(v){
 const txt=document.createElement('textarea')
 txt.innerHTML=String(v)
 let x=txt.value
 if(/^\s*[=+@-]/.test(x))x="'"+x
 return '"'+x.replaceAll('"','""')+'"'
}
function download(){
 let data=[['Дата плана','Клиент','Телефон','Студия','Тип','Статус','Касание','Ответ','Создана запись'],...filtered.map(t=>[dt(t.d)+'.'+date(t.d).getUTCFullYear(),t.name,t.phone.replace(/\D/g,''),studios[t.st],typeLabel(t),statusKeys(t.k).map(k=>status[k]).join(' + '),extra(t),t.answer,t.booked?dt(t.book)+'.'+date(t.book).getUTCFullYear():''])]
 let l=document.createElement('a');l.href=URL.createObjectURL(new Blob(['\ufeff'+data.map(row=>row.map(csvField).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));l.download='FaceRoom-plan-'+days[0]+'.csv';l.click();setTimeout(()=>URL.revokeObjectURL(l.href),2000)
}
function detail(id){
 let t=tasks[id],el=$('detail')
 el.innerHTML='<div class="bar"><h2>'+t.name+' · '+t.phone+'</h2><button class="close" aria-label="Закрыть">×</button></div><div class="sub">'+studios[t.st]+' · '+(t.type===3?'Первичный':types[t.type]+' после визита')+'</div>'+previous(t)+'<h3 class="spaced">История задания</h3>'+t.h.map(e=>'<div class="event"><b>'+dt(e.j)+' '+e.time+'</b>　'+badges(e.k)+'<div class="sub">'+(e.inbound?'Клиент позвонил сам. ':'')+e.answer+'</div></div>').join('')+(t.book!=null?'<div class="note">Запись создана '+dt(t.book)+'</div>':'')
 el.querySelector('button').onclick=()=>el.close();el.showModal()
}
let anchor
function hide(){$('tip').hidden=true;anchor=null}
function popup(el,html,hover=false){
 anchor=el;let box=$('tip'),r=el.getBoundingClientRect();box.className='tip'+(hover?' hover':'');box.innerHTML=html;box.hidden=false
 box.style.left=Math.max(6,Math.min(innerWidth-box.offsetWidth-7,r.left+r.width/2-box.offsetWidth/2))+'px'
 box.style.top=Math.max(6,r.bottom+9+box.offsetHeight<=innerHeight?r.bottom+9:r.top-box.offsetHeight-9)+'px'
}
function focusList(k,st){
 clients()
 if(!p)$('state').selectedIndex=({n:0,work:1,carry:2,retry:3})[k]
 else if(st||k!=='n'){
  drill={k,st}
  $('chip').innerHTML='<button class="activeFilter">'+studios[st||s]+' · '+({phone:'Позвонили',msg:'Написали'}[k]||names[k])+'　×</button>'
  $('chip').firstChild.onclick=()=>{drill=null;$('chip').replaceChildren();filter()}
 }
 filter();$('list').scrollIntoView?.({block:'start'})
}
async function copyPhone(btn){
 const phone=tasks[+btn.dataset.copy].phone.replace(/[^+0-9]/g,'')
 try{await navigator.clipboard.writeText(phone)}
 catch{
  const area=document.createElement('textarea');area.value=phone;area.style.position='fixed';area.style.top='0';document.body.append(area);area.select()
  let ok=false;try{ok=document.execCommand('copy')}catch{}area.remove()
  if(!ok){window.prompt('Скопируйте номер',phone);return}
 }
 btn.classList.add('ok');btn.textContent='Скопировано'
 setTimeout(()=>{btn.textContent=tasks[+btn.dataset.copy].phone;btn.classList.remove('ok')},1300)
}
shadow.addEventListener('click',e=>{
 const jump=e.target.closest('[data-metric]'),copy=e.target.closest('[data-copy]')
 if(jump){hide();return focusList(jump.dataset.metric,+jump.dataset.st||0)}
 if(copy){hide();return copyPhone(copy)}
 let el=e.target.closest('[data-info],[data-open],[data-key],[data-sort]'),old=anchor
 if($('tip').contains(e.target))return
 hide();if(!el)return
 let {info:k,open,key,v,sort}=el.dataset
 if(k){e.preventDefault();if(old!==el)popup(el,'<b>'+k+'</b>'+hints[k]);return}
 if(open!=null)return detail(+open)
 if(sort){dir=sort===sortKey?-dir:-1;sortKey=sort;branches();return}
 if(key==='ch'){ch=+v;byType();return}
 if(key==='s'){selectStudio(studioNames[+v-1]);return}
 if(key==='mode')mode=+v;if(key==='weekly')weekly=+v;if(key==='table')table=+v;plot()
})

const controller=new AbortController()
const options={signal:controller.signal,capture:true}
window.addEventListener('scroll',hide,options)
window.addEventListener('resize',hide,options)
document.addEventListener('keydown',e=>{if(e.key==='Escape')hide()},options)
document.addEventListener('click',e=>{if(!e.composedPath().includes(host))hide()},options)
const observer=new MutationObserver(()=>{
 if(!host.isConnected){observer.disconnect();controller.abort()}
})
observer.observe(host.parentElement,{childList:true})
render()
}
