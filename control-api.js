import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";

const json = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS", "access-control-allow-headers": "authorization,content-type" });
  res.end(body);
};
const readBody = req => new Promise((resolve, reject) => {
  let raw = "";
  req.on("data", chunk => { raw += chunk; if (raw.length > 16384) { reject(new Error("Cuerpo demasiado grande")); req.destroy(); } });
  req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error("JSON inválido")); } });
  req.on("error", reject);
});
const safeEqual = (a,b) => {
  const aa=Buffer.from(String(a||"")), bb=Buffer.from(String(b||""));
  return aa.length===bb.length && aa.length>0 && timingSafeEqual(aa,bb);
};
export function startControlApi({ token, port=process.env.PORT||3000, getStatus, startBot, stopBot, pairSession, pairMainSession, listCommands, createCommand, deleteCommand }) {
  if (!token || String(token).length < 32) {
    console.warn("BAYBOT control API disabled: configure BAYBOT_API_TOKEN (at least 32 characters).");
    return null;
  }
  const server=createServer(async(req,res)=>{
    if(req.method==="OPTIONS"){res.writeHead(204,{"access-control-allow-origin":"*","access-control-allow-methods":"GET,POST,DELETE,OPTIONS","access-control-allow-headers":"authorization,content-type"});return res.end();}
    const url=new URL(req.url||"/","http://localhost");
    if(req.method==="GET" && url.pathname==="/health") return json(res,200,{ok:true,app:"BAYBOT"});
    const auth=String(req.headers.authorization||"").replace(/^Bearer\s+/i,"");
    if(!safeEqual(auth,token)) return json(res,401,{error:"No autorizado"});
    try {
      if(req.method==="GET" && url.pathname==="/api/status") return json(res,200,await getStatus());
      if(req.method==="POST" && url.pathname==="/api/bot/start") return json(res,200,await startBot());
      if(req.method==="POST" && url.pathname==="/api/bot/stop") return json(res,200,await stopBot());
      if(req.method==="POST" && url.pathname==="/api/bot/pair") {
        const body=await readBody(req); const phone=String(body.phone||"").replace(/\\D/g,"");
        if(!/^\\d{8,15}$/.test(phone)) return json(res,400,{error:"Número inválido. Incluí el código de país."});
        return json(res,200,await pairMainSession(phone));
      }
      if(req.method==="POST" && url.pathname==="/api/sessions/pair") {
        const body=await readBody(req); const phone=String(body.phone||"").replace(/\D/g,"");
        if(!/^\d{8,15}$/.test(phone)) return json(res,400,{error:"Número inválido. Incluí el código de país."});
        return json(res,200,await pairSession(phone));
      }
      if(req.method==="GET" && url.pathname==="/api/commands") return json(res,200,{commands:await listCommands()});
      if(req.method==="POST" && url.pathname==="/api/commands") return json(res,200,await createCommand(await readBody(req)));
      if(req.method==="DELETE" && url.pathname.startsWith("/api/commands/")) {
        const name=decodeURIComponent(url.pathname.slice("/api/commands/".length));
        return json(res,200,await deleteCommand(name));
      }
      return json(res,404,{error:"Ruta no encontrada"});
    } catch(error) {
      console.error("BAYBOT API:",error?.message||error);
      return json(res,400,{error:String(error?.message||"Error interno").slice(0,300)});
    }
  });
  server.listen(Number(port), "0.0.0.0", ()=>console.log("BAYBOT control API listening on "+port));
  return server;
}
