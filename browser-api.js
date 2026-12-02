let worker;
let sequence=0;
const pending=new Map();
function engine(route,data,transfer=[]){
  if(!worker){
    worker=new Worker(new URL("./engine-worker.js?v=8c86a9e5fa8e",import.meta.url));
    worker.onmessage=({data:{id,value,error}})=>{
      const task=pending.get(id);
      if(!task)return;
      pending.delete(id);
      if(error)task.reject(new Error(error));else task.resolve(value);
    };
    worker.onerror=()=>{
      worker.terminate();worker=null;
      for(const task of pending.values())task.reject(new Error("Не удалось загрузить расчёт. Проверьте соединение и повторите."));
      pending.clear();
    };
  }
  const id=++sequence;
  return new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject});worker.postMessage({id,route,data},transfer);
  });
}
async function asset(path){
  const res=await fetch(new URL(path,import.meta.url));
  if(!res.ok)throw Error("Не удалось загрузить учебный пример. Обновите страницу.");
  return res;
}
async function digest(blob){
  const hash=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
}
async function readFile(file,onProgress){
  if(!file.size||file.size>25*1024*1024)throw Error("Загрузите файл размером до 25 МБ.");
  const {recognizeFile}=await import("./recognition.js?v=54d61edf0eca");
  const [rows,fileId]=await Promise.all([recognizeFile(file,onProgress),digest(file)]);
  return rows.map((r,index)=>({...r,key:r.key||fileId+":"+index,fileId,part:index,enabled:true,source:r.source||file.name}));
}
export async function request(path,data,filename,onProgress){
  const route=path.replace("/api/","");
  if(route==="start")return {source:"",identity:"",vehicle:"",driver:"",days:[],patterns:[],private:[]};
  if(route==="demo"){
    const [journal,pdf]=await Promise.all([asset("./demo/journal.json").then(r=>r.json()),asset("./demo/receipt.pdf").then(r=>r.blob())]);
    const [receipts,patterns]=await Promise.all([readFile(new File([pdf],"Учебный чек за 7 июля.pdf",{type:"application/pdf"}),onProgress),engine("patterns",journal)]);
    return {journal:{...journal,patterns},receipts,norm:10};
  }
  if(route==="receipts")return readFile(data,onProgress);
  if(route==="journal"){
    const bytes=await data.arrayBuffer();
    const identity=await digest(data);
    return {...await engine("journal",bytes,[bytes]),source:filename,identity,private:[]};
  }
  const result=await engine(route,data);
  if(["act","excel","trip-excel"].includes(route)){
    const type=route==="act"?"application/vnd.openxmlformats-officedocument.wordprocessingml.document":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    return new Blob([result],{type});
  }
  return result;
}
