"use strict";
let boot;
async function initialize(){
  const base=new URL("./vendor/python/",self.location.href).href;
  importScripts(base+"pyodide.js");
  const py=await loadPyodide({indexURL:base});
  const file=async path=>{
    const res=await fetch(path);
    if(!res.ok)throw Error("Не удалось загрузить файлы приложения.");
    return new Uint8Array(await res.arrayBuffer());
  };
  const [code,book,act]=await Promise.all(["./engine.zip?v=d45afc2128ce","./templates/template.xlsx","./templates/act-template.docx"].map(file));
  py.FS.mkdir("/app");
  py.unpackArchive(code,"zip",{extractDir:"/app"});
  py.FS.writeFile("/app/template.xlsx",book);py.FS.writeFile("/app/act-template.docx",act);
  py.runPython(`
import sys, json, base64
sys.path.insert(0,"/app")
from calculation import reconcile, route_patterns
from trips import calculate_trip
from journal import import_journal
from office_bridge import export_excel, export_act, act_defaults

def dispatch(route, data):
    p = json.loads(data)
    if route == "patterns": return route_patterns(p)
    if route == "reconcile": return reconcile(p)
    if route == "trip": return calculate_trip(p)
    if route == "act-defaults": return act_defaults(p.get("journal") or {})
    if route == "act": return export_act(p)
    if route == "excel":
        result = reconcile(p)
        if not result["days"] or result["conflicts"]:
            raise ValueError("Для выгрузки нужны подтверждённые поездки без пересечения с актами.")
        return export_excel(p["journal"], result["days"])
    if route == "trip-excel":
        trip = calculate_trip(p)
        if not trip["ready"]: raise ValueError(" ".join(trip["errors"]))
        return export_excel(p["journal"], [trip["day"]])
    if route == "journal":
        with open("/tmp/incoming.xls","rb") as f: j = import_journal(f.read())
        if not j.get("days"): raise ValueError("В книге не найдены датированные листы с маршрутами.")
        return {**j,"patterns":route_patterns(j)}
    raise ValueError("Неизвестная операция.")

def respond(route, data):
    try:
        res = dispatch(route, data)
        if isinstance(res, bytes):
            with open("/tmp/export.bin","wb") as f: f.write(res)
            return '{"binary":true}'
        return json.dumps({"value":res},ensure_ascii=False,allow_nan=False)
    except Exception as e:
        return json.dumps({"error":str(e)[:320]},ensure_ascii=False)
`);
  return {py,respond:py.globals.get("respond")};
}
self.onmessage=async({data:{id,route,data}})=>{
  try{
    const {py,respond}=await (boot ||= initialize().catch(e=>{boot=null;throw e;}));
    let response;
    if(route==="journal"){
      py.FS.writeFile("/tmp/incoming.xls",new Uint8Array(data));
      try{response=JSON.parse(respond(route,"null"));}finally{py.FS.unlink("/tmp/incoming.xls");}
    }else response=JSON.parse(respond(route,JSON.stringify(data??{})));
    if(response.binary){
      const bytes=py.FS.readFile("/tmp/export.bin");py.FS.unlink("/tmp/export.bin");
      self.postMessage({id,value:bytes},[bytes.buffer]);
    }else self.postMessage({id,...response});
  }catch(e){self.postMessage({id,error:"Не удалось подготовить расчёт на устройстве. "+String(e.message||e).slice(0,200)});}
};
