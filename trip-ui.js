"use strict";
const bookKey=key+":daily.v2";
let installPrompt;
window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();installPrompt=event;$("install").hidden=false;});
$("install").onclick=async()=>{if(!installPrompt)return;await installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;$("install").hidden=true;};
window.addEventListener("appinstalled",()=>{$("install").hidden=true;installPrompt=null;});
if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});
let books={}, bookVersion=null;
try{bookVersion=localStorage.getItem(bookKey);books=JSON.parse(bookVersion||"{}")||{};}catch{}
let tripSequence=0, tripResult=null, partyProfile="", partyDefaults={}, actSequence=0;
const partyLabels={driverName:"ФИО сотрудника",driverRole:"Должность сотрудника",representative:"ФИО представителя в родительном падеже",representativeRole:"Должность представителя (например, директора)",representativeTitle:"Должность для подписи",representativeSign:"Фамилия и инициалы для подписи"};
const receiptId=r=>r.key||(r.fileId?r.fileId+":"+(r.part??0):"");
const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");};
function profile(){
  const j=state.journal||{};
  return JSON.stringify([state.exampleMode?"пример":"рабочий",j.plate||j.vehicle||"",j.driver||""]);
}
function book(){
  const k=profile();
  return books[k] ||= {days:[],acts:[],summer:"",winter:""};
}
function carRates(){
  const j=state.journal||{};
  const plate=String(j.plate||j.vehicle||"").toUpperCase().replace(/\s/g,"");
  const key=JSON.stringify(["нормы",state.exampleMode?"пример":"рабочий",plate]);
  return books[key] ||= {summer:book().summer||"",winter:book().winter||""};
}
async function storeBook(){
  const write=()=>{
    const disk=localStorage.getItem(bookKey);
    if(disk!==bookVersion){
      books=JSON.parse(disk||"{}");bookVersion=disk;
      throw Error("Журнал изменился в другой вкладке. Загружены последние записи. Проверьте расчёт и повторите сохранение.");
    }
    const data=JSON.stringify(books);
    try{localStorage.setItem(bookKey,data);bookVersion=data;}
    catch{books=JSON.parse(bookVersion||"{}");throw Error("Браузер не смог сохранить журнал. Проверьте свободное место.");}
  };
  try{if(navigator.locks)await navigator.locks.request(bookKey,write);else write();}
  catch(e){await syncWorkbench();throw e;}
}
function combinedJournal(){
  const j=state.journal||{days:[],patterns:[],private:[]};
  const saved=book().days, merged=new Map((j.days||[]).map(d=>[d.date,d]));
  for(const d of saved){if(d.needsReview)merged.delete(d.date);else merged.set(d.date,d);}
  const days=[...merged.values()].sort((a,b)=>a.date.localeCompare(b.date));
  const patterns=new Map();
  for(const d of days){
    if(!d.routes?.length)continue;
    const sig=JSON.stringify(d.routes.map(r=>[r.start.trim().toLowerCase(),r.end.trim().toLowerCase(),Number(r.km)]));
    if(!patterns.has(sig))patterns.set(sig,{routes:d.routes,km:d.routes.reduce((sum,r)=>sum+Number(r.km),0),dates:[]});
    patterns.get(sig).dates.push(d.date);
  }
  return {...j,days,patterns:[...patterns.values()],private:allActs()};
}
function allActs(){
  const known=(state.journal?.private||[]).map(a=>({...a,number:(a.source||"").match(/№\s*(\d+)/)?.[1]||"",km:null}));
  const list=new Map(known.map(a=>[a.start+"|"+a.end,a]));
  for(const a of book().acts)list.set(a.start+"|"+a.end,a);
  return [...list.values()].sort((a,b)=>a.start.localeCompare(b.start));
}
function changeTripDraft(date, auto=false){
  const old=book().days.find(d=>d.date===date);
  const record=old||(state.journal?.days||[]).find(d=>d.date===date);
  state.tripDraft={date,routes:(record?.routes||[]).map(r=>({...r})),number:record?.number||"",fuelType:record?.fuel_type||"",
    opening:"",odometer:"",personalKm:"",selection:null,useSavedRate:true,auto,...(old?.inputs||{})};
  if(!record && state.journal?.demo){
    const numbers=combinedJournal().days.map(d=>Number(d.number)).filter(Number.isSafeInteger);
    state.tripDraft.number=String(Math.max(0,...numbers)+1);
  }
  if(old){for(const r of old.receiptSnapshot||[])if(!state.receipts.some(x=>receiptId(x)===receiptId(r)))state.receipts.push({...r,enabled:true});}
}
function activeRows(){
  const d=state.tripDraft;
  return state.receipts.filter(r=>Array.isArray(d.selection)?d.selection.includes(receiptId(r)):r.enabled!==false&&r.date===d.date);
}
function dailyPayload(){
  const b=book(),d=state.tripDraft;
  return {...d,journal:state.journal||{},savedDays:b.days,acts:b.acts,...carRates(),receipts:activeRows()};
}
function metric(label,value){return `<div class="metric"><small>${esc(label)}</small><b>${esc(value)}</b></div>`;}
function tripStarted(){
  const d=state.tripDraft;
  return Boolean(state.startWithoutReceipt || state.receipts.length || d?.routes?.length || d?.auto===false);
}
function syncJourneyVisibility(){
  const started=tripStarted(), d=state.tripDraft, routes=d?.routes||[];
  $("startActions").hidden=activeTab!=="trip" || started;
  $("tryDemo").hidden=Boolean(state.journal?.identity || state.journal?.days?.length);
  $("introCopy").hidden=activeTab!=="trip" || started;
  $("journeyCard").hidden=!started;
  $("resultCard").hidden=!started;
  $("journalPrompt").hidden=Boolean(state.journal?.identity || state.journal?.days?.length);
  $("routeSummary").textContent=routes.every(r=>r.start && r.end) && routes.length?routeText(routes):"";
  $("routeEditorTitle").textContent=routes.length?"Изменить маршрут":"Выбрать или ввести маршрут";
  $("routeChoice").hidden=!$("routeChoice").options.length || $("routeChoice").options.length===1;
  $("routeAdd").hidden=$("routeChoice").hidden;
  $("exitDemo").hidden=!state.journal?.demo;
}
let lastSetup="",lastRoute="";
function renderDailyForm(){
  const d=state.tripDraft, b=book(), j=combinedJournal();
  const ids={tripDate:"date",tripNumber:"number",tripFuel:"fuelType",tripOpening:"opening",tripOdo:"odometer",tripPersonal:"personalKm"};
  for(const [id,k] of Object.entries(ids))$(id).value=d[k]??"";
  $("tripSummer").value=carRates().summer;$("tripWinter").value=carRates().winter;
  $("routeChoice").innerHTML='<option value="">Маршрут из журнала</option>'+j.patterns.map((p,i)=>`<option value="${i}">${esc(routeText(p.routes))} · ${human(p.km,"км")}</option>`).join("");
  $("routeRows").innerHTML=d.routes.map((r,i)=>`<div class="leg" data-index="${i}"><label>Откуда<input maxlength="250" data-leg="start" value="${esc(r.start)}"></label><label>Куда<input maxlength="250" data-leg="end" value="${esc(r.end)}"></label><label>Км<input type="number" step=".1" min=".1" data-leg="km" value="${esc(r.km)}"></label><button class="link remove-leg" aria-label="Убрать участок ${i+1}">Убрать</button></div>`).join("");
  receiptRows();
  const saved=b.days.find(t=>t.date===d.date);
  $("useNewRate").hidden=!saved||d.useSavedRate===false;
  $("tripRecord").textContent=saved?(saved.needsReview?"Проверьте расчёт":"Сохранённый лист"):state.journal?.days?.some(t=>t.date===d.date)?"Из журнала":"Новый лист";
  $("savedPanel").hidden=!b.days.length;
  $("tripSaved").innerHTML=b.days.slice().sort((a,b)=>b.date.localeCompare(a.date)).map(t=>`<div class="line choice"><span>${localDate(t.date)} · ${human(t.km,"км")}${t.needsReview?" · нужна повторная сверка":""}</span><button class="link" data-day="${esc(t.date)}">Открыть</button></div>`).join("");
  syncJourneyVisibility();
}
async function calculateDaily(){
  const seq=++tripSequence;tripResult=null;$("tripExcel").disabled=true;
  $("routeOffers").hidden=true;
  if(!tripStarted()){
    $("tripReport").textContent="";
    lastSetup="";lastRoute="";
    $("routeEditor").open=false;$("vehicleInputs").open=false;$("seasonInputs").open=false;
    return;
  }
  try{
    const res=await request("/api/trip",dailyPayload());
    if(seq!==tripSequence)return;
    tripResult=res;
    const {day,defaults}=res;
    const offers=res.routeOffers||[], box=$("routeOffers");
    const context=profile()+day.date, d=state.tripDraft;
    if(lastSetup!==context){
      $("vehicleInputs").open=day.fuel_start==null || day.odo_start==null || day.rate==null;
      $("seasonInputs").open=day.rate==null;lastSetup=context;
    }
    const routeState=context+(d.routes.length?"chosen":offers.length?"suggested":"manual");
    if(lastRoute!==routeState){
      $("routeEditor").open=!d.routes.length && !offers.length || d.routes.some(r=>!r.start || !r.end);
      lastRoute=routeState;
    }
    if(res.routeMatch){
      const estimate=`Оценка пробега по топливу — ${human(res.routeTarget,"км")}.`;
      if(offers.length){
        box.innerHTML=`<strong>${estimate}</strong><p class="sub">Разница с оценкой — до ${res.routeMatch.percent}%. Выберите маршрут, по которому ездили.</p>`+
          offers.map((p,i)=>`<div class="line choice"><span>${esc(routeText(p.routes))} · <b>${human(p.km,"км")}</b></span><button class="secondary" data-offer="${i}">Выбрать маршрут</button></div>`).join("");
      }else{
        box.innerHTML=`<strong>Подходящего маршрута в журнале нет.</strong><p class="sub">${estimate} ${esc(routeGapText(res.routeMatch))}</p><p class="sub">Выберите маршрут вручную или введите адреса и километры.</p>`;
      }
      box.hidden=false;
    }
    for(const [id,k] of [["tripOpening","opening"],["tripOdo","odometer"],["tripSummer","summer"],["tripWinter","winter"]])
      $(id).placeholder=defaults[k]==null?"Укажите значение":String(defaults[k]);
    $("openingSource").textContent=state.tripDraft.opening!==""?"Ручной ввод":defaults.openingSource;
    $("odoSource").textContent=state.tripDraft.odometer!==""?"Ручной ввод":defaults.odometerSource;
    $("rateSource").textContent=[day.season,day.rate==null?"":human(day.rate,"л/100 км"),day.rate_source].filter(Boolean).join(" · ");
    $("tripFuel").placeholder=day.fuel_type||"Например, АИ-95";
    const balanceLabel=day.km>0?"Остаток после поездки":"Топливо до вычета расхода";
    const values=[["Пробег",human(day.km,"км")],["Заправлено",human(day.filled,"л")],["Расход по норме",human(day.norm_used,"л")],[balanceLabel,human(day.fuel_end,"л")]];
    $("tripReport").innerHTML=`<div class="metrics">${values.map(v=>metric(...v)).join("")}</div><p class="sub spaced">Одометр ${human(day.odo_start,"км")} → ${human(day.odo_end,"км")} · При выезде ${human(day.fuel_start,"л")}</p>${[...res.errors,...res.warnings].map(w=>`<div class="warn">${esc(w)}</div>`).join("")}`;
    $("tripExcel").disabled=!res.ready;
  }catch(e){if(seq===tripSequence)$("tripReport").textContent=e.message;}
}
async function syncWorkbench(){
  if(!state.journal)return;
  const inferred=state.receipts.filter(r=>r.date && r.enabled!==false).map(r=>r.date).sort().at(-1);
  if(!state.tripDraft || (state.tripDraft.auto && inferred && inferred!==state.tripDraft.date))changeTripDraft(inferred||today(),true);
  renderDailyForm();save();
  await Promise.all([calculateDaily(),activeTab==="acts"?syncActs():Promise.resolve()]);
}
function touchDaily(redraw=false){
  state.tripDraft.auto=false;
  if(redraw)renderDailyForm();else syncJourneyVisibility();
  save();calculateDaily();
}
$("tripDate").onchange=e=>{if(!e.target.value)return;changeTripDraft(e.target.value);touchDaily(true);};
for(const [id,k] of [["tripNumber","number"],["tripFuel","fuelType"],["tripOpening","opening"],["tripOdo","odometer"],["tripPersonal","personalKm"]]){
  $(id).onchange=e=>{state.tripDraft[k]=e.target.value;touchDaily();};
}
for(const [id,k] of [["tripSummer","summer"],["tripWinter","winter"]]){
  $(id).onchange=async e=>{carRates()[k]=e.target.value;try{await storeBook();touchDaily();}catch(err){status(err.message,"error");}};
}
$("useNewRate").onclick=()=>{state.tripDraft.useSavedRate=false;touchDaily(true);};
$("routeOffers").onclick=e=>{
  const index=e.target.closest("[data-offer]")?.dataset.offer;
  const picked=index===undefined?null:tripResult?.routeOffers?.[Number(index)];
  if(!picked)return;
  state.tripDraft.routes=picked.routes.map(r=>({...r}));
  touchDaily(true);
};
$("routeAdd").onclick=()=>{const value=$("routeChoice").value;if(value==="")return;
  state.tripDraft.routes.push(...combinedJournal().patterns[Number(value)].routes.map(r=>({...r})));touchDaily(true);};
$("routeManual").onclick=()=>{state.tripDraft.routes.push({start:state.tripDraft.routes.at(-1)?.end||"",end:"",km:""});touchDaily(true);};
$("routeRows").onchange=e=>{const k=e.target.dataset.leg;if(k){state.tripDraft.routes[Number(e.target.closest(".leg").dataset.index)][k]=e.target.value;touchDaily();}};
$("routeRows").onclick=e=>{if(e.target.classList.contains("remove-leg")){state.tripDraft.routes.splice(Number(e.target.closest(".leg").dataset.index),1);touchDaily(true);}};
$("tripSaved").onclick=e=>{if(e.target.dataset.day){changeTripDraft(e.target.dataset.day);touchDaily(true);}};
function download(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function reviseLater(date){
  for(const day of book().days)if(day.date>date)day.needsReview=true;
}
$("tripExcel").onclick=()=>run("Готовим путевой лист…",async()=>{
  const p=dailyPayload(), res=await request("/api/trip",p);
  if(!res.ready)throw Error(res.errors.join(" "));
  const blob=await request("/api/trip-excel",p),b=book(),day=res.day;
  const old=b.days.find(t=>t.date===day.date),historical=state.journal.days?.find(t=>t.date===day.date);
  const prior=old||historical;
  const chainChanged=!prior||prior.odo_end!==day.odo_end||prior.fuel_end!==day.fuel_end;
  const inputs={};
  for(const k of ["opening","odometer","personalKm","selection"])inputs[k]=p[k];
  inputs.selection=p.receipts.map(receiptId);
  const stored={...day,inputs,receiptSnapshot:p.receipts.map(r=>({...r})),needsReview:false};
  if(old)b.days.splice(b.days.indexOf(old),1,stored);else b.days.push(stored);
  if(chainChanged)reviseLater(day.date);
  state.tripDraft.useSavedRate=true;
  await storeBook();download(blob,`Путевой лист ${day.date}.xlsx`);
  await refresh();return "Путевой лист сохранён. Скачивается файл Excel.";
});

function nextActNumber(){
  return String(Math.max(0,...allActs().map(a=>/^\d+$/.test(a.number)?Number(a.number):0))+1);
}
function resetAct(item=null){
  let date=state.tripDraft?.date||today();
  if(!item && state.journal?.demo){
    const occupied=combinedJournal().days;
    while(occupied.some(d=>d.date===date) || allActs().some(a=>a.start<=date && date<=a.end)){
      const next=new Date(date+"T00:00:00Z");
      next.setUTCDate(next.getUTCDate()+1);date=next.toISOString().slice(0,10);
    }
  }
  state.actDraft={number:item?.number||nextActNumber(),start:item?.start||date,
    end:item?.end||date,km:item?.km??"",parties:{...(item?.parties||{})},original:item?{start:item.start,end:item.end,number:item.number}:null};
}
async function syncActs(){
  const scope=profile(),seq=++actSequence;
  if(!state.actDraft)resetAct();
  if(partyProfile!==scope){
    const defaults=await request("/api/act-defaults",{journal:state.journal||{}});
    if(seq!==actSequence||scope!==profile())return;
    partyDefaults=defaults;partyProfile=scope;
  }
  const d=state.actDraft;
  for(const [id,k] of [["actNumber","number"],["actStart","start"],["actEnd","end"],["actKm","km"]])$(id).value=d[k]??"";
  $("actParties").innerHTML=Object.entries(partyLabels).map(([field,label])=>`<label>${label}<input data-party="${field}" maxlength="160" value="${esc(d.parties[field]??partyDefaults[field]??"")}"></label>`).join("");
  $("actList").innerHTML=allActs().map((a,i)=>`<div class="line choice"><span><strong>Акт № ${esc(a.number||"—")}</strong> · ${localDate(a.start)}${a.end!==a.start?" – "+localDate(a.end):""}${a.km==null?"":" · "+human(Number(a.km),"км")}</span><button class="link" data-act="${i}">Открыть</button></div>`).join("")||'<p class="sub">У этой машины пока нет актов.</p>';
  save();
}
for(const [id,k] of [["actNumber","number"],["actStart","start"],["actEnd","end"],["actKm","km"]]){
  $(id).onchange=e=>{const d=state.actDraft;if(k==="start" && (d.end===d.start || d.end<e.target.value)){$("actEnd").value=e.target.value;d.end=e.target.value;}d[k]=e.target.value;save();};
}
$("actParties").onchange=e=>{const k=e.target.dataset.party;if(k){state.actDraft.parties[k]=e.target.value;save();}};
$("actNew").onclick=()=>{resetAct();syncActs().catch(e=>status(e.message,"error"));};
$("actList").onclick=e=>{const n=e.target.dataset.act;if(n!==undefined){resetAct(allActs()[Number(n)]);syncActs().catch(err=>status(err.message,"error"));}};
$("actDownload").onclick=()=>run("Заполняем акт…",async()=>{
  const b=book(),d=state.actDraft;
  if(!d.start||!d.end||d.end<d.start)throw Error("Проверьте начало и конец периода.");
  if(d.km!==""&&(!Number.isFinite(Number(d.km))||Number(d.km)<0))throw Error("Проверьте личный километраж.");
  const old=d.original;
  const originalMatch=a=>old&&a.number===old.number&&a.start===old.start&&a.end===old.end;
  const same=allActs().find(a=>originalMatch(a) || a.number===d.number&&a.start===d.start&&a.end===d.end);
  const fromArchive=old&&state.journal?.private?.some(a=>a.start===old.start&&a.end===old.end);
  if(fromArchive && (old.number!==d.number||old.start!==d.start||old.end!==d.end))throw Error("Реквизиты акта из исходных документов доступны для просмотра. Для другого периода создайте новый акт.");
  if(allActs().some(a=>(a.number===d.number || a.start<=d.end&&a.end>=d.start) && !originalMatch(a) && !(a.number===d.number&&a.start===d.start&&a.end===d.end)))throw Error("Есть акт с таким номером или пересекающимся периодом. Откройте нужный акт из списка.");
  const parties={...partyDefaults,...d.parties};
  const blob=await request("/api/act",{...d,...parties,journal:state.journal,savedDays:b.days});
  const item={number:d.number,start:d.start,end:d.end,km:d.km===""?null:Number(d.km),parties};
  const idx=b.acts.findIndex(a=>originalMatch(a) || a.number===item.number&&a.start===item.start);
  if(idx===-1)b.acts.push(item);else b.acts[idx]=item;
  if(!same||same.km!==item.km||same.start!==item.start||same.end!==item.end)reviseLater(old&&old.end<d.end?old.end:d.end);
  await storeBook();d.original={start:item.start,end:item.end,number:item.number};
  download(blob,`Акт №${d.number.replace(/[\\/]/g,"-")} от ${d.start}.docx`);
  await refresh();return "Акт сохранён. Скачивается файл Word.";
});
