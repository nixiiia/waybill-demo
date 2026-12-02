"use strict";
const $ = id => document.getElementById(id);
const format = new Intl.NumberFormat("ru-RU", {maximumFractionDigits:2});
const human = (x, unit="") => x == null ? "—" : format.format(x) + (unit ? " " + unit : "");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const localDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.split("-").reverse().join(".") : "—";
const showcase = true;
const key = "waybill.pages:" + new URL("./",document.baseURI).pathname;
const empty = () => ({journal:null, receipts:[], confirmed:[], start:"", end:"", norm:"", opening:"", closing:"", sampleNorm:false, periodPinned:false});
function hasDraft(data){
  return Boolean(data.receipts?.length || data.confirmed?.length || data.tripDraft?.routes?.length ||
    data.tripDraft?.auto===false || data.periodPinned || data.opening || data.closing || data.norm);
}
function beforeDemo(){
  const saved=JSON.parse(localStorage.getItem(key+":before-demo")||"null");
  return saved?.journal && !saved.journal.demo?{...empty(),...saved}:null;
}
let state = empty(), result = null, version = 0, busy = false;
let queue = Promise.resolve();

function status(message="", kind="") {
  $("status").textContent=message;
  $("status").className=kind;
}
function save() {
  try { localStorage.setItem(key,JSON.stringify(state)); }
  catch { status("Не удалось сохранить черновик. Скачайте документ, прежде чем закрыть страницу.", "error"); }
}
async function request(path, data, filename) {
  const site=await import("./browser-api.js?v=bd8b6f89d1ca");
  return site.request(path,data,filename,message=>status(message,"busy"));
}
function run(message, operation) {
  queue=queue.then(async()=>{
    busy=true; $("demo").disabled=true; $("tryDemo").disabled=true; $("withoutReceipt").disabled=true; $("demoReceipt").disabled=true; $("excel").disabled=true;
    status(message,"busy");
    try { const done=await operation(); status(done || "",done ? "success":""); }
    catch(e){status(e.message,"error");}
    finally {busy=false; $("demo").disabled=false; $("tryDemo").disabled=false; $("withoutReceipt").disabled=false; $("demoReceipt").disabled=false; updateExport();}
  });
  return queue;
}
function updateExport(){
  $("excel").disabled=busy || !result?.days?.length || !!result.conflicts?.length;
}
const payload = () => ({...state,journal:combinedJournal()});
function datesFromReceipts() {
  const dates=state.receipts.filter(r=>r.enabled!==false && r.date).map(r=>r.date).sort();
  if(dates.length){state.start=dates[0];state.end=dates.at(-1);}
}
function clearExampleNorm() {
  if(state.sampleNorm && [state.start,state.end].some(d=>d && !d.startsWith(state.sampleMonth||"0000-00"))){
    state.norm="";state.sampleNorm=false;
  }
}
function mergeReceiptRows(rows) {
  let added=0;
  for (const row of rows) {
    const same=state.receipts.some(old =>
      (row.fileId && old.fileId===row.fileId && old.part===row.part) ||
      (row.key && old.key===row.key && !old.review && !row.review));
    if (!same) {state.receipts.push({...row,enabled:row.enabled!==false});added++;}
  }
  return added;
}
function syncFields() {
  updateDemoGuide();
  $("demo").textContent=state.journal?.demo ? "Начать пример заново" : "Открыть пример";
  for(const id of ["start","end","norm","opening","closing"]) $(id).value=state[id]??"";
  $("normLabel").textContent=state.sampleNorm ? "Норма из учебного примера" : "";
  $("vehicle").textContent=[state.journal?.vehicle,state.journal?.driver].filter(Boolean).join(" · ");
  $("vehicle").hidden=!$("vehicle").textContent;
}
function updateDemoGuide(){
  const uploaded=state.receipts.some(r=>r.date==="2025-07-08" && Number(r.liters)===8);
  $("demoGuide").hidden=!state.journal?.demo || activeTab!=="trip" || uploaded;
}
function receiptRows(){
  const daily=activeTab==="trip"&&!!state.tripDraft;
  const included=daily?new Set(activeRows().map(receiptId)):null;
  const selected=daily?activeRows():state.receipts.filter(r=>r.enabled!==false);
  $("uploadLabel").textContent=state.receipts.length?"Добавить ещё чек":"Загрузить чек";
  $("receiptInfo").hidden=!state.receipts.length;
  if(state.receipts.some(r=>r.review))$("receiptEdit").open=true;
  if(!state.receipts.length)$("receiptEdit").open=false;
  const first=selected[0];
  if(selected.length===1){
    $("receiptSummary").textContent=[first.date?localDate(first.date):"",first.fuel,
      first.liters!=null && first.liters!==""?human(Number(first.liters),"л"):"",
      first.total!=null && first.total!==""?human(Number(first.total),"₽"):""].filter(Boolean).join(" · ") || "Заполните данные чека.";
  }else{
    $("receiptSummary").textContent=selected.length?`Выбрано чеков: ${selected.length}`:"Для этой даты чеков не выбрано.";
  }
  $("receiptScope").hidden=!state.receipts.length;
  $("receiptScope").textContent=daily?"Чеки для листа за "+localDate(state.tripDraft.date)+" · выбрано "+included.size:"Отметьте чеки для сверки.";
  $("receipts").innerHTML=state.receipts.map((r,i)=>`<div class="receipt" data-i="${i}">
    <input type="checkbox" data-field="enabled" aria-label="Учесть чек ${i+1}" ${(daily?included.has(receiptId(r)):r.enabled!==false)?"checked":""}>
    <label>Дата<input type="date" data-field="date" value="${esc(r.date)}"></label>
    <label>Объём, л<input type="number" step=".01" min=".01" data-field="liters" value="${esc(r.liters)}"></label>
    <label>Сумма, ₽<input type="number" step=".01" min="0" data-field="total" value="${esc(r.total)}"></label>
    <div class="src"><strong>${esc([r.fuel,r.station].filter(Boolean).join(" · ")||"Чек")}</strong>${esc(r.source)}${r.review?" · сверьте данные с чеком":""} ${esc(r.issue||"")}</div>
    <div class="actionbar">${r.review?`<button class="secondary" data-op="verify">Подтвердить чек</button>`:""}<button class="link" data-op="remove" aria-label="Убрать чек ${i+1}">Убрать</button></div></div>`).join("");
}
function routeText(legs) {
  return legs.map((r,i)=> (i===0 || legs[i-1].end!==r.start ? r.start+" → " : "")+r.end).join(" → ");
}
function tripTable(days){
  if (!days.length) return '<p class="sub">За этот период поездок нет.</p>';
  return `<div class="table-scroll"><table><thead><tr><th>Дата</th><th>Маршрут</th><th>Км</th><th>Источник</th></tr></thead><tbody>${days.flatMap(d=>d.routes.map((r,i)=>`<tr><td>${i===0?localDate(d.date):""}</td><td>${esc(r.start)} → ${esc(r.end)}</td><td class="num">${human(r.km)}</td><td>${i===0?(d.origin==="confirmed"?"Выбрано вручную":"Журнал"):""}</td></tr>`)).join("")}</tbody></table></div>`;
}
function drawJournal(){
  const j=combinedJournal();
  $("source").textContent=j.source||"Загрузите журнал в формате XLS.";
  $("days").innerHTML=tripTable(j.days||[]);
  $("patterns").innerHTML=(j.patterns||[]).map(p=>`<div class="line choice"><div>${esc(routeText(p.routes))}<br><small>${p.dates.map(localDate).join(", ")}</small></div><b>${human(p.km,"км")}</b></div>`).join("")||'<p class="sub">Загрузите журнал поездок.</p>';
}
function routeGapText(match, subject="Ближайший маршрут"){
  if(match.nearestKm==null)return "У этой машины ещё нет записанных маршрутов.";
  const direction=match.differenceKm<0?"меньше":"больше";
  return `${subject} — ${human(match.nearestKm,"км")}, на ${human(Math.abs(match.differenceKm),"км")} ${direction} оценки. Допуск ±${match.percent}%.`;
}
function report(data) {
  const values=[["По чекам",human(data.purchased,"л")],["Расход по балансу",human(data.used,"л")],
    [data.used==null?"Оценка по заправке":"Оценка по расходу",human(data.estimate,"км")],
    ["По поездкам",human(data.km,"км")]];
  const notes=[...data.warnings];
  if(data.routeMatch && !data.suggestions?.length){
    notes.push(`Для оставшихся ${human(data.suggestion_target,"км")} подходящего сочетания поездок в журнале нет. ${routeGapText(data.routeMatch,"Ближайшее сочетание поездок")}`);
  }
  if(data.count && !state.norm)notes.push("Для подбора укажите норму расхода машины.");
  if(data.used==null && data.count && state.norm)notes.push("Пробег оценён по всему купленному топливу. Для более точной оценки укажите остатки в баке.");
  const suggestions=(data.suggestions||[]).map((s,idx)=>`<div class="choice" data-choice="${idx}"><b>Вариант ${idx+1} · ${human(s.km,"км")}</b> <small>отклонение ${s.delta>0?"+":""}${human(s.delta,"км")}</small><ol>${s.patterns.map(p=>`<li>${esc(routeText(p.routes))} · ${human(p.km,"км")} <label>Дата поездки <input type="date" min="${state.start}" max="${state.end}" value="${state.start===state.end?state.start:""}"></label></li>`).join("")}</ol><button class="secondary confirm">Подтвердить выполненные поездки</button></div>`).join("");
  const haveConfirmed=state.confirmed.some(c=>c.date>=state.start && c.date<=state.end);
  $("report").innerHTML=`<div class="metrics">${values.map(([label,value])=>`<div class="metric"><small>${label}</small><b>${value}</b></div>`).join("")}</div>
    <p class="sub spaced">Чеков: ${data.count} · Дней с поездками: ${data.days.length} · Участков: ${data.routes}. Остатки: ${human(data.opening,"л")} → ${human(data.closing,"л")}.</p>
    ${notes.map(w=>`<div class="warn">${esc(w)}</div>`).join("")}
    ${data.private?.length?`<p class="sub spaced">Личное пользование по актам: ${data.private.map(p=>localDate(p.start)+(p.end!==p.start?" – "+localDate(p.end):"")).join(", ")}.</p>`:""}
    <h3>Поездки в путевых листах</h3>${tripTable(data.days)}
    ${haveConfirmed?'<button class="link" id="undo">Отменить подтверждения в этом периоде</button>':""}
    ${suggestions?`<h3>Варианты из журнала</h3><p class="sub">До расчётного пробега ещё ${human(data.suggestion_target,"км")}. Укажите даты поездок, которые состоялись.</p>${suggestions}`:""}`;
}
async function calc() {
  const id=++version;
  result=null;updateExport();
  if(!state.start || !state.end){$("report").textContent="Загрузите чеки или выберите период журнала.";return;}
  $("report").textContent="Сверяем данные…";
  try {
    const data=await request("/api/reconcile",payload());
    if(id!==version)return;
    result=data;report(data);
  } catch(e){if(id===version)$("report").textContent=e.message;}
  updateExport();
}
async function refresh(){for(const r of state.receipts)if(!r.key&&!r.fileId)r.key="manual:"+crypto.randomUUID();save();syncFields();receiptRows();drawJournal();await Promise.all([calc(),syncWorkbench()]);}

async function upload(files){
  const list=[...files];
  if(!list.length)return;
  let added=0,duplicates=0;
  const first=state.receipts.length;
  const errors=[];
  for(const [idx,file] of list.entries()){
    status(`Распознаём файл ${idx+1} из ${list.length}: ${file.name}`,"busy");
    try{
      if(file.size>25*1024*1024)throw new Error("файл больше 25 МБ");
      const rows=await request("/api/receipts",file,file.name);
      if(!rows.length)throw new Error("чеки не найдены");
      const n=mergeReceiptRows(rows);added+=n;duplicates+=rows.length-n;
    }catch(e){errors.push(file.name+" — "+e.message);}
  }
  if(added && !state.periodPinned){
    const incoming=state.receipts.slice(first).filter(r=>r.date).map(r=>r.date).sort();
    const oldStart=state.start,oldEnd=state.end;
    if(incoming.length && oldStart && oldEnd &&
       (incoming[0].slice(0,7)>oldEnd.slice(0,7)||incoming.at(-1).slice(0,7)<oldStart.slice(0,7))){
      state.start=incoming[0];state.end=incoming.at(-1);
    }else if(incoming.length){
      state.start=[...incoming,oldStart].filter(Boolean).sort()[0];
      state.end=[...incoming,oldEnd].filter(Boolean).sort().at(-1);
    }
    if(oldStart!==state.start)state.opening="";
    if(oldEnd!==state.end)state.closing="";
    clearExampleNorm();
  }
  await refresh();
  if(errors.length) throw new Error(`Добавлено: ${added}. ${errors.join(" · ")}`);
  return `Добавлено чеков: ${added}. Повторов пропущено: ${duplicates}.`;
}
$("files").onchange=e=>{const files=[...e.target.files];e.target.value="";run("Распознаём чеки…",()=>upload(files));};
for(const name of ["dragover","dragleave","drop"])$("drop").addEventListener(name,e=>{
  e.preventDefault();$("drop").classList.toggle("drag",name==="dragover");
  if(name==="drop"){const files=[...e.dataTransfer.files];run("Распознаём чеки…",()=>upload(files));}
});
async function openDemo(){
  const data=await request("/api/demo",{});
  const date=data.journal.days.at(-1).date;
  if(state.journal && !state.journal.demo){
    try {localStorage.setItem(key+":before-demo",JSON.stringify(state));}
    catch {throw Error("Не удалось сохранить текущий черновик перед открытием примера.");}
  }
  state={...empty(),journal:data.journal,norm:String(data.norm),sampleMonth:date.slice(0,7),sampleNorm:true,exampleMode:true};
  const demoRates=carRates();
  delete books[profile()];
  demoRates.summer="";demoRates.winter="";
  await storeBook();
  tab("trip");
  changeTripDraft(date,true);
  mergeReceiptRows(data.receipts);datesFromReceipts();await refresh();
}
$("demo").onclick=()=>run("Читаем учебный журнал и чек…",async()=>{
  if(state.journal?.demo && !window.confirm("Начать учебный пример заново? Его чеки, листы и акты будут сброшены."))return;
  await openDemo();return "Учебный пример открыт.";
});
$("exitDemo").onclick=()=>run("Открываем ваш черновик…",async()=>{
  state=beforeDemo()||{...empty(),journal:await request("/api/start")};
  tab("trip");await refresh();localStorage.removeItem(key+":before-demo");
});
async function loadDemoReceipt(){
  const response=await fetch("./demo/next-receipt.png");
  if(!response.ok)throw Error("Не удалось открыть изображение учебного чека.");
  const file=new File([await response.blob()],"Учебный чек за 8 июля.png",{type:"image/png"});
  const message=await upload([file]);
  const row=state.receipts.find(r=>r.source?.startsWith(file.name));
  if(row?.date && state.tripDraft.date!==row.date){
    changeTripDraft(row.date);await refresh();
  }
  if(row?.review)return message+" Проверьте поля распознавания. Откройте ссылку «Чек в PDF» и загрузите файл.";
  if(!$("routeOffers").hidden)$("routeOffers").scrollIntoView({block:"center"});
  return message;
}
$("demoReceipt").onclick=()=>run("Распознаём учебный чек…",loadDemoReceipt);
$("tryDemo").onclick=()=>run("Открываем учебную поездку…",async()=>{
  await openDemo();
  return loadDemoReceipt();
});
$("withoutReceipt").onclick=()=>{
  state.startWithoutReceipt=true;
  syncWorkbench().then(()=>$("tripDate").focus()).catch(e=>status(e.message,"error"));
};
$("attachJournal").onclick=()=>$("import").click();
$("new").onclick=()=>run("Открываем черновик…",async()=>{
  if(hasDraft(state) && !window.confirm("Очистить текущий черновик и его чеки? Сохранённые листы и акты останутся в журнале этого автомобиля."))return;
  state={...empty(),journal:state.journal,exampleMode:state.exampleMode,norm:state.sampleNorm?"":state.norm};
  await refresh();return "Новый черновик открыт.";
});
$("manual").onclick=()=>{state.receipts.push({key:"manual:"+crypto.randomUUID(),date:activeTab==="trip"?state.tripDraft?.date||"":state.start||"",liters:null,total:null,source:"Ручной ввод",review:true,enabled:true});refresh();};
$("receipts").onchange=e=>{
  const row=e.target.closest("[data-i]"),field=e.target.dataset.field;
  if(!row||!field)return;
  const r=state.receipts[+row.dataset.i];
  if(field==="enabled" && activeTab==="trip" && state.tripDraft){
    const ids=new Set(activeRows().map(receiptId));
    if(e.target.checked)ids.add(receiptId(r));else ids.delete(receiptId(r));
    state.tripDraft.selection=[...ids];touchDaily(true);return;
  }
  r[field]=field==="enabled"?e.target.checked:e.target.value;
  if(field!=="enabled")r.review=true;
  if(!state.start || !state.end)datesFromReceipts();
  refresh();
};
$("receipts").onclick=e=>{
  const row=e.target.closest("[data-i]"),op=e.target.dataset.op;
  if(!row||!op)return;
  const i=+row.dataset.i,r=state.receipts[i];
  if(op==="remove")state.receipts.splice(i,1);
  if(op==="verify"){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||!(Number(r.liters)>0)){
      status("Укажите дату чека и объём топлива в литрах. Объём должен быть больше нуля.","error");return;
    }
    r.review=false;
    if(state.sampleNorm && !r.date.startsWith(state.sampleMonth||"0000-00")){state.norm="";state.sampleNorm=false;}
    if(!state.start||!state.end)datesFromReceipts();
  }
  status();refresh();
};
for(const id of ["start","end","norm","opening","closing"])$(id).onchange=e=>{
  state[id]=e.target.value;
  if(id==="norm")state.sampleNorm=false;
  if(id==="start"){state.opening="";state.periodPinned=true;}
  if(id==="end"){state.closing="";state.periodPinned=true;}
  if(id==="opening"||id==="closing")state.periodPinned=true;
  clearExampleNorm();
  syncFields();save();calc();
};
$("report").onclick=async e=>{
  if(e.target.id==="undo"){
    state.confirmed=state.confirmed.filter(c=>c.date<state.start||c.date>state.end);
    await refresh();return;
  }
  if(!e.target.classList.contains("confirm")||!result)return;
  const box=e.target.closest("[data-choice]"),picked=result.suggestions[+box.dataset.choice];
  const dates=[...box.querySelectorAll("input")].map(el=>el.value);
  if(dates.some(d=>!d||d<state.start||d>state.end)){
    status("Укажите даты поездок в пределах выбранного периода.","error");return;
  }
  if(dates.some(d=>result.private.some(p=>p.start<=d&&d<=p.end))){
    status("На эту дату есть акт личного пользования. Проверьте дату поездки.","error");return;
  }
  if(dates.some(d=>result.days.some(entry=>entry.date===d && entry.origin==="journal"))){
    status("На выбранную дату уже есть лист в журнале. Проверьте дату дополнительной поездки.","error");return;
  }
  state.confirmed.push(...picked.patterns.map((p,i)=>({date:dates[i],routes:p.routes})));
  status("Выбранные поездки подтверждены.","success");await refresh();
};
$("excel").onclick=()=>run("Готовим Excel…",async()=>{
  const blob=await request("/api/excel",payload()),url=URL.createObjectURL(blob);
  const a=document.createElement("a");a.href=url;a.download=`Путевые листы ${state.start} — ${state.end}.xlsx`;
  a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);return "Скачивается файл Excel.";
});
$("import").onchange=e=>{
  const file=e.target.files[0];e.target.value="";if(!file)return;
  run("Читаем журнал…",async()=>{
    if(file.size>25*1024*1024)throw new Error("Максимальный размер — 25 МБ.");
    const journal=await request("/api/journal",file,file.name);
    const leavingDemo=Boolean(state.journal?.demo);
    const draft=leavingDemo?(beforeDemo()||empty()):state;
    const hadJournal=Boolean(draft.journal?.identity || draft.journal?.days?.length);
    if(journal.identity && journal.identity===draft.journal?.identity){
      if(leavingDemo){state=draft;await refresh();localStorage.removeItem(key+":before-demo");}
      return "Этот журнал уже загружен.";
    }
    if(hadJournal && hasDraft(draft) && !window.confirm("Открыть другой журнал? Чеки и маршруты вашего текущего черновика будут очищены."))return;
    if(hadJournal){state={...empty(),journal};}
    else{
      state=draft;
      const previousRates={...carRates()};
      state.journal=journal;
      const rates=carRates();
      for(const season of ["summer","winter"])if(!rates[season] && previousRates[season])rates[season]=previousRates[season];
      if(state.tripDraft?.auto && !state.tripDraft.routes?.length)changeTripDraft(state.tripDraft.date,true);
      if(previousRates.summer || previousRates.winter)await storeBook();
    }
    await refresh();
    if(leavingDemo)localStorage.removeItem(key+":before-demo");
    return "Журнал загружен.";
  });
};
let activeTab="trip";
function tab(name){
  activeTab=name;
  for(const [id,section] of [["tabTrip","trip"],["tabActs","acts"],["tabJournal","journal"],["tabReview","review"]]){
    const on=section===name;$(section).hidden=!on;$(id).classList.toggle("active",on);$(id).setAttribute("aria-pressed",String(on));
  }
  $("receiptPanel").hidden=!["review","trip"].includes(name);
  $("pageTitle").textContent={trip:"Путевой лист",acts:"Акты личного пользования",review:"Сверка топлива",journal:"Журнал и маршруты"}[name];
  syncJourneyVisibility();
  updateDemoGuide();
  receiptRows();status();
  if(name==="journal")drawJournal();
  if(name==="acts")syncActs().catch(e=>status(e.message,"error"));
}
for(const [id,name] of [["tabTrip","trip"],["tabActs","acts"],["tabReview","review"],["tabJournal","journal"]])$(id).onclick=()=>{
  tab(name);$("sectionMenu").open=false;$("pageTitle").focus();
};
$("sectionMenu").addEventListener("click",event=>{
  const button=event.target.closest("button");if(!button)return;
  if(button.id==="new"||button.id==="manual")tab("trip");
  $("sectionMenu").open=false;
},true);
document.addEventListener("click",event=>{if(!$("sectionMenu").contains(event.target))$("sectionMenu").open=false;});
document.addEventListener("keydown",event=>{
  if(event.key==="Escape" && $("sectionMenu").open){$("sectionMenu").open=false;$("sectionMenu").querySelector("summary").focus();}
});
window.addEventListener("DOMContentLoaded",()=>run("Открываем журнал…",async()=>{
  try{const saved=JSON.parse(localStorage.getItem(key));if(saved?.journal)state={...empty(),...saved};}catch{}
  if(showcase && new URLSearchParams(location.search).has("start") && (!state.journal || state.journal.demo)){
    await openDemo();history.replaceState(null,"",location.pathname);return;
  }
  if(!state.journal)state.journal=await request("/api/start");
  await refresh();
}));
