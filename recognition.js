// All modules, OCR weights and workers are served alongside this page.
const asset = path => new URL(path, import.meta.url).href;
const limit = 25 * 1024 * 1024;
const amount = "(\\d+(?:[.,]\\d{1,3})?)";
const unit = "(?:л(?:итр(?:ов|а|ы)?)?|l)(?![a-zа-я])";
const expression = (...pieces) => new RegExp(pieces.join(""), "iu");
const byPrice = expression(amount, "\\s*[xх×*]\\s*", amount, "\\s*", unit);
const byVolume = expression(amount, "\\s*", unit, "\\s*[xх×*]\\s*", amount);
const plainVolume = expression("(?:^|[^\\d.,])", amount, "\\s*", unit);
const labeledVolume = expression("(?:об[ъь]ем|количество|литр(?:ы|ов))\\s*(?:\\(л\\)|,?\\s*л)?\\s*[:=]?\\s*", amount);
const money = /(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)[.,]\d{2}(?!\d)/u;
const datePattern = /(?:^|[^\d])([0-3]\d)[.,/\-]([01]\d)[.,/\-](20\d\d|\d\d)(?!\d)/u;
const receiptTitle = /кассов[ыо]й\s+чек/iu;
const totalLabel = /(?:^|[^а-я])(?:итог(?:о)?|к\s+оплате|сумма\s*[:=])(?:[^а-я]|$)/iu;
const parseNumber = value => Number(value.replace(/\s/gu, "").replace(",", "."));

function stamp(text) {
  const iso = text.match(/(?:^|[^\d])(20\d\d)-(\d\d)-(\d\d)(?!\d)/u);
  const local = text.match(datePattern);
  if (!iso && !local) return "";
  const year = iso ? iso[1] : local[3].padStart(4, "20");
  const date = iso ? iso.slice(1).join("-") : [year, local[2], local[1]].join("-");
  const checked = new Date(date+"T00:00:00Z");
  return Number.isNaN(checked.getTime()) || checked.toISOString().slice(0, 10) !== date ? "" : date;
}

function fields(text, scanned) {
  const cleaned = text.replace(/[\u00ad\u2010-\u2014]/gu, "-").replace(/\u00a0/gu, " ")
    .replace(/(\d[.,])([0-9oо]{1,3})(?![a-zа-я0-9])/giu, (_, start, end) => start+end.replace(/[oо]/giu, "0"));
  const lines = cleaned.split(/\r?\n/u);
  const date = stamp(cleaned);
  const time = cleaned.match(/(?:^|[^\d])([01]\d|2[0-3])\s*:\s*([0-5]\d)/u)?.slice(1).join(":") || "";
  const grade = cleaned.match(/(?:[аa][ийiu]|бензин)[-\s]*(80|92|95|98|100)(?!\d)/iu);
  const fuel = grade ? "АИ-"+grade[1] : (/(?:^|[^а-я])дт(?:[^а-я]|$)|дизель/iu.test(cleaned) ? "ДТ" : "");
  const volumes = new Set(), totals = new Set(), prices = new Set();
  for (const [i, line] of lines.entries()) {
    const forward = line.match(byPrice), reverse = line.match(byVolume);
    if (forward || reverse) {
      prices.add(parseNumber(forward ? forward[1] : reverse[2]));
      volumes.add(parseNumber(forward ? forward[2] : reverse[1]));
    } else {
      const quantity = line.match(plainVolume) || line.match(labeledVolume);
      if (quantity) volumes.add(parseNumber(quantity[1]));
    }
    if (!totalLabel.test(line) || /ндс|скид/iu.test(line)) continue;
    const next = (lines[i+1] || "").trim();
    const value = line.match(money) || (/^[=₽\s]*\d[\d\s.,]*\s*(?:руб\.?|₽)?$/iu.test(next) && next.match(money));
    if (value) totals.add(parseNumber(value[0]));
  }
  const liters = volumes.size===1 ? [...volumes][0] : null;
  const total = totals.size===1 ? [...totals][0] : null;
  const price = prices.size===1 ? [...prices][0] : null;
  const matchesAmount = price>0 && liters>0 && total>0 && Math.abs(Math.round(price*liters*100)-Math.round(total*100))<=1;
  const reversal = /возврат|коррекци|отмена\s+операции/iu.test(cleaned);
  const ambiguous = totals.size>1 || volumes.size>1 || prices.size>1 || (price>0 && total>0 && !matchesAmount);
  const review = Boolean(reversal || ambiguous || !(date && fuel && liters>0 && total>0) || (scanned && !(matchesAmount && time)));
  const fiscal = [/(?:^|\s)ФН\s*[:#№]?\s*(\d{16})(?!\d)/iu, /(?:^|\s)ФД\s*[:#№]?\s*(\d{1,12})(?!\d)/iu,
    /(?:^|\s)ФПД?\s*[:#№]?\s*(\d{5,12})(?!\d)/iu].map(reg => cleaned.match(reg)?.[1]);
  const key = fiscal.every(Boolean) ? "fiscal:"+fiscal.join(":") : (date && time && liters>0 && total>0 ? ["sale",date,time,liters,total,fuel].join(":") : "");
  return {date,time,liters:liters>0 ? liters : null,total:total>0 ? total : null,fuel,review,key,
    issue:reversal ? "Чек возврата или коррекции. Проверьте операцию." : ambiguous ? "Проверьте объём, цену и итог покупки." : ""};
}

function splitPurchases(text) {
  const sections = [];
  let current = [];
  for (const line of text.split(/\r?\n/u)) {
    if (receiptTitle.test(line) && current.some(x => receiptTitle.test(x)) && current.some(x => totalLabel.test(x))) {
      sections.push(current.join("\n")); current = [];
    }
    current.push(line);
  }
  sections.push(current.join("\n"));
  return sections;
}

function columnGap(spans) {
  if (spans.length < 2) return null;
  const sorted = [...spans].sort((a,b)=>a[0]-b[0]);
  const left = sorted[0][0], right = Math.max(...sorted.map(s=>s[1])), width = right-left;
  let best = null, edge = sorted[0][1];
  for (const [start,end] of sorted) {
    const gap = start-edge;
    if (gap>width*.051 && edge-left>width*.22 && right-start>width*.22 && (!best || gap>best.gap)) {
      best={cut:(start+edge)/2,gap};
    }
    edge=Math.max(edge,end);
  }
  return best?.cut ?? null;
}

function linesFrom(items) {
  const sorted=[...items].sort((a,b)=>b.transform[5]-a.transform[5] || a.transform[4]-b.transform[4]);
  const lines=[];
  for (const item of sorted) {
    const y=item.transform[5];
    if (!lines.length || Math.abs(lines.at(-1).y-y)>Math.max(1.7,(item.height || 8)*.32)) lines.push({y,items:[]});
    lines.at(-1).items.push(item);
  }
  return lines.map(line=>line.items.sort((a,b)=>a.transform[4]-b.transform[4]).map(item=>item.str).join(" ")).join("\n");
}

function pdfSections(content) {
  const items=content.items.filter(i=>i.str?.trim() && i.transform);
  const cut=columnGap(items.map(item=>[item.transform[4],item.transform[4]+item.width]));
  const groups=cut===null ? [] : [items.filter(i=>i.transform[4]<cut),items.filter(i=>i.transform[4]>=cut)].map(linesFrom);
  const texts = groups.length && groups.every(s=>stamp(s) && (receiptTitle.test(s) || totalLabel.test(s))) ? groups : [linesFrom(items)];
  return texts.flatMap(splitPurchases);
}

function surface(width,height) {
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.ceil(width)); canvas.height=Math.max(1,Math.ceil(height));
  return canvas;
}

async function loadPhoto(file) {
  const url=URL.createObjectURL(file), image=new Image();
  try {
    image.src=url;
    await image.decode();
    const scale=Math.min(1,2400/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=surface(image.naturalWidth*scale,image.naturalHeight*scale);
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}

function scanColumns(canvas) {
  const thumb=surface(360,Math.min(720,360*canvas.height/canvas.width));
  const ctx=thumb.getContext("2d",{willReadFrequently:true});
  ctx.drawImage(canvas,0,0,thumb.width,thumb.height);
  const pixels=ctx.getImageData(0,0,thumb.width,thumb.height).data, spans=[];
  for(let x=0;x<thumb.width;x++){
    let ink=0;
    for(let y=0;y<thumb.height;y++){
      const i=(y*thumb.width+x)*4;
      if((pixels[i]+pixels[i+1]+pixels[i+2])/3<190) ink++;
    }
    if(ink>=Math.max(2,thumb.height*.006))spans.push([x,x+1]);
  }
  const cut=columnGap(spans);
  return cut===null ? null : Math.round(cut*canvas.width/thumb.width);
}

function crop(source,x,width) {
  const canvas=surface(width,source.height);
  canvas.getContext("2d").drawImage(source,x,0,width,source.height,0,0,canvas.width,canvas.height);
  return canvas;
}

function quarterTurn(source, direction) {
  const canvas=surface(source.height,source.width);
  const ctx=canvas.getContext("2d");
  if(direction===1)ctx.setTransform(0,1,-1,0,source.height,0);
  else ctx.setTransform(0,-1,1,0,0,source.width);
  ctx.drawImage(source,0,0);
  return canvas;
}

function consistentReading(partial, complete) {
  // Upside-down digits can look like a different clock time even in otherwise unreadable text.
  const keys=["date","fuel","liters","total"];
  if(keys.some(k=>partial[k]))keys.push("time");
  const agrees=keys.every(k=>!partial[k] || partial[k]===complete[k]);
  return agrees && !(partial.key.startsWith("fiscal:") && complete.key.startsWith("fiscal:") && partial.key!==complete.key);
}

export async function recognizeFile(file,onProgress=()=>{}) {
  if(!file?.size || file.size>limit)throw Error("Выберите непустой файл размером до 25 МБ.");
  const pdf=file.type==="application/pdf" || /\.pdf$/iu.test(file.name);
  if(!pdf && !/^(?:image\/(?:png|jpeg))$/iu.test(file.type) && !/\.(?:png|jpe?g)$/iu.test(file.name))throw Error("Выберите PDF, JPG или PNG.");
  let worker=null,documentTask=null,label="";
  const results=[];
  const digest=await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
  const fileId=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  function add(text,source,scanned){
    const record=fields(text,scanned), part=results.length;
    results.push({...record,key:record.key || `file:${fileId}:${part}`,fileId,part,source,enabled:true});
  }
  async function scan(canvas) {
    if(!worker){
      onProgress("Подготовка русского распознавания…");
      const {default:Tesseract}=await import("./vendor/ocr/tesseract.mjs");
      const dir=asset("./vendor/ocr/");
      worker=await Tesseract.createWorker("rus",1,{
        workerPath:dir+"worker.min.js",workerBlobURL:false,corePath:dir,langPath:dir.slice(0,-1),
        logger:m=>{if(m.status==="recognizing text")onProgress(label+" · "+Math.round(m.progress*100)+" %");}
      });
      await worker.setParameters({tessedit_pageseg_mode:Tesseract.PSM.SINGLE_BLOCK});
    }
    const cut=scanColumns(canvas);
    if(cut){
      const groups=[];
      for(const [x,w] of [[0,cut],[cut,canvas.width-cut]]){
        const piece=crop(canvas,x,w);
        const recognized=await worker.recognize(piece);
        groups.push(recognized.data.text);
        piece.width=piece.height=1;
      }
      if(groups.every(text=>stamp(text) && (receiptTitle.test(text) || totalLabel.test(text))))return groups.flatMap(splitPurchases);
    }
    return splitPurchases((await worker.recognize(canvas)).data.text);
  }

  async function scanPhoto(canvas) {
    const initial=await scan(canvas);
    const first=initial.map(text=>fields(text,true));
    if(first.length!==1 || !first[0].review || first[0].issue)return initial;
    const readings=[first];
    let best=null;
    for(const direction of [1,-1]){
      label="Проверяем поворот фотографии";
      const rotated=quarterTurn(canvas,direction);
      let texts;
      try{texts=await scan(rotated);}finally{rotated.width=rotated.height=1;}
      const rows=texts.map(text=>fields(text,true));
      // Never use a different orientation to clear a detected refund or an inconsistent amount.
      if(rows.some(r=>r.issue))return rows.length===1 ? texts : initial;
      readings.push(rows);
      if(rows.length && rows.every(r=>!r.review))best={texts,rows};
    }
    if(!best)return initial;
    // Choose a whole reading, never splice fields or concatenate receipts from different angles.
    if(new Set(best.rows.map(r=>r.key)).size!==best.rows.length)return initial;
    const consistent=readings.every(rows=>{
      if(rows.length===1 && rows[0].review)return best.rows.some(r=>consistentReading(rows[0],r));
      return rows.length===best.rows.length && rows.every((r,i)=>consistentReading(r,best.rows[i]));
    });
    return consistent ? best.texts : initial;
  }
  try {
    if(pdf){
      onProgress("Читаем PDF…");
      const lib=await import("./vendor/pdf/pdf.min.mjs");
      lib.GlobalWorkerOptions.workerSrc=asset("./vendor/pdf/pdf.worker.min.mjs");
      documentTask=lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,
        wasmUrl:asset("./vendor/pdf/wasm/"),standardFontDataUrl:asset("./vendor/pdf/standard_fonts/"),useSystemFonts:true});
      const doc=await documentTask.promise;
      if(doc.numPages>40)throw Error("В одном PDF поддерживается до 40 страниц.");
      for(let pageNum=1;pageNum<=doc.numPages;pageNum++){
        label="Страница "+pageNum+" из "+doc.numPages;
        onProgress(label);
        const page=await doc.getPage(pageNum);
        const texts=pdfSections(await page.getTextContent()), source=file.name+", стр. "+pageNum;
        if(texts.some(s=>stamp(s) && (receiptTitle.test(s) || totalLabel.test(s) || plainVolume.test(s)))){
          for(const s of texts)add(s,source,false);
        }else{
          const unit=page.getViewport({scale:1});
          const viewport=page.getViewport({scale:Math.min(2.6,2400/Math.max(unit.width,unit.height))});
          const canvas=surface(viewport.width,viewport.height);
          await page.render({canvas,canvasContext:canvas.getContext("2d"),viewport}).promise;
          for(const s of await scan(canvas))add(s,source+" · OCR",true);
          canvas.width=canvas.height=1;
        }
        page.cleanup();
      }
    }else{
      label="Распознаём изображение";
      const canvas=await loadPhoto(file);
      for(const s of await scanPhoto(canvas))add(s,file.name+" · OCR",true);
      canvas.width=canvas.height=1;
    }
    return results;
  }finally{
    await worker?.terminate();
    await documentTask?.destroy();
  }
}
