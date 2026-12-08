import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";

export const COMMAND_SECTIONS = {
  "Economía": [
    "economia",
    "perfileco",
    "saldo",
    "apodo",
    "bet",
    "diario",
    "semanal",
    "ricos",
    "top",
    "rango",
    "estadisticas",
    "misiones",
    "mision",
    "reclamar",
    "logros",
    "patrimonio",
    "balance",
    "resumeneco",
    "historialeco",
    "actividad",
    "racha",
    "bonus",
    "bonificacion",
    "premio",
    "premios",
    "objetivos",
    "objetivo",
    "desafio",
    "desafios",
    "temporada",
    "liga",
    "medalla",
    "trofeos",
    "coleccion",
    "colecciones",
    "perfiljugador",
    "nivel",
    "experiencia",
    "xp",
    "recompensas",
    "recompensa",
    "clasificacion",
    "ranking",
    "mi_puesto",
    "bovedaeco"
  ],
  "Trabajos y negocios": [
    "trabajar",
    "empleos",
    "empleo",
    "sueldo",
    "negocio",
    "comprarnegocio",
    "cobrar",
    "mejorar",
    "curriculum",
    "postular",
    "renunciar",
    "ascender",
    "turno",
    "horas",
    "jornada",
    "oficina",
    "fabrica",
    "granja",
    "restaurante",
    "taller",
    "mina",
    "barco",
    "taxi",
    "mensajero",
    "repartidor",
    "pescador",
    "minero",
    "programador",
    "chef",
    "agricultor",
    "constructor",
    "medico",
    "profesor",
    "guardia",
    "bombero",
    "mecanico",
    "vendedor",
    "inversor",
    "sociedad",
    "contratar",
    "empleados",
    "produccion",
    "clientes",
    "proveedores",
    "franquicia"
  ],
  "Tienda e inventario": [
    "tienda",
    "comprar",
    "vender",
    "mochila",
    "usar",
    "pescar",
    "minar",
    "recolectar",
    "plantar",
    "cosechar",
    "cocinar",
    "fabricar",
    "recetas",
    "mercado",
    "precio",
    "explorar",
    "viajar",
    "casa",
    "catalogo",
    "ofertas",
    "oferta",
    "subasta",
    "pujar",
    "lote",
    "equipar",
    "desequipar",
    "herramientas",
    "materiales",
    "comida",
    "bebidas",
    "semillas",
    "cultivo",
    "huerto",
    "craftear",
    "reciclar",
    "reparar",
    "durabilidad",
    "armario",
    "depositoinv",
    "retirarinv",
    "intercambiar",
    "trueque",
    "regalaritem",
    "venderitem",
    "compraritem"
  ],
  "Banco y transferencias": [
    "depositar",
    "retirar",
    "transferir",
    "regalo",
    "donar",
    "pagar",
    "banco",
    "cuenta",
    "caja",
    "cajero",
    "prestamo",
    "deuda",
    "cuotas",
    "interes",
    "ahorrar",
    "metaahorro",
    "boveda",
    "seguro",
    "credito",
    "debito",
    "extracto",
    "movimientos",
    "ultimomov",
    "enviar",
    "recibir",
    "cobrarpago",
    "dividircuenta",
    "propina",
    "impuesto",
    "factura",
    "presupuesto",
    "limite",
    "bloquear",
    "desbloquear",
    "tarjeta",
    "tarjetas",
    "cambiarpin",
    "comision",
    "cambio",
    "cotizacion",
    "monedero",
    "billetera",
    "transferirall",
    "solicitar",
    "aceptar"
  ],
  "Progreso y actividades": [
    "misionesdiarias",
    "misionessemanales",
    "reto",
    "retos",
    "aventura",
    "aventuras",
    "exploracion",
    "mapa",
    "ubicacion",
    "campamento",
    "energia",
    "descansar",
    "dormir",
    "entrenar",
    "practicar",
    "habilidades",
    "habilidad",
    "talentos",
    "talento",
    "academia",
    "estudiar",
    "leer",
    "conocimiento",
    "torneo",
    "competir",
    "duelo",
    "carrera",
    "carreras",
    "meditar",
    "suerte",
    "cofre",
    "cofres",
    "llave",
    "llaves",
    "evento",
    "eventos",
    "calendario",
    "temporizador",
    "reclamarxp",
    "subirnivel",
    "prestigio",
    "renacer",
    "mislogros",
    "progreso",
    "estadisticasjuego"
  ]
};
export const ECONOMY_COMMANDS = Object.values(COMMAND_SECTIONS).flat();

const JOBS = { aprendiz: { pay: 90, label: "Aprendiz" }, repartidor: { pay: 130, label: "Repartidor" }, pescador: { pay: 160, label: "Pescador" }, minero: { pay: 180, label: "Minero" }, programador: { pay: 260, label: "Programador" }, chef: { pay: 220, label: "Chef" } };
const ITEMS = {
"pan": { price: 35, sell: 15, type: "food", label: "Pan" }, "agua": { price: 20, sell: 8, type: "food", label: "Agua" },
"caña": { price: 180, sell: 65, type: "tool", label: "Caña de pescar" }, "pico": { price: 220, sell: 80, type: "tool", label: "Pico" },
"semillas": { price: 55, sell: 20, type: "seed", label: "Semillas" }, "madera": { price: 45, sell: 18, type: "material", label: "Madera" },
"piedra": { price: 40, sell: 15, type: "material", label: "Piedra" }, "hierro": { price: 95, sell: 40, type: "material", label: "Hierro" },
"pescado": { price: 85, sell: 40, type: "food", label: "Pescado" }, "verduras": { price: 65, sell: 28, type: "food", label: "Verduras" },
"plato": { price: 120, sell: 55, type: "food", label: "Comida preparada" }, "gema": { price: 300, sell: 140, type: "material", label: "Gema" }
};
const now = () => Date.now();
const fmt = n => Math.floor(n || 0).toLocaleString("es-AR");
const wait = ms => Math.max(0, ms - now());
const timeText = ms => { const m=Math.ceil(ms/60000); return m>=60 ? Math.floor(m/60)+" h "+(m%60)+" min" : m+" min"; };
const clean = s => String(s || "").trim().toLowerCase();
const stableId = value => String(value || "").replace(/:\d+(?=@)/, "").trim().toLowerCase();
const initial = () => ({ coins: 500, bank: 0, xp: 0, level: 1, job: "aprendiz", inventory: {}, business: 0, businessAt: 0, house: 0, streak: 0, dailyAt: 0, weeklyAt: 0, workAt: 0, actions: {}, farm: null, missionsDone: [], counters: {}, createdAt: now() });
const jobsText = () => Object.entries(JOBS).map(([k,v]) => "• "+k+" — $"+fmt(v.pay)+" por turno").join("\n");
const shopText = () => Object.entries(ITEMS).map(([k,v]) => "• "+k+" — $"+fmt(v.price)+" (venta $"+fmt(v.sell)+")").join("\n");
const missionDefs = [
{ id:"work", label:"Trabajá 3 veces", target:3, reward:350 }, { id:"fish", label:"Pescá 2 veces", target:2, reward:250 },
{ id:"mine", label:"Miná 2 veces", target:2, reward:300 }, { id:"collect", label:"Recolectá 3 veces", target:3, reward:200 }
];
const locks = new Map();
async function withLock(file, fn) {
  const previous = locks.get(file) || Promise.resolve();
  let release; const current = new Promise(r => release=r); locks.set(file,current);
  await previous;
  try { return await fn(); } finally { release(); if (locks.get(file)===current) locks.delete(file); }
}
async function load(file) {
  await mkdir(dirname(file), {recursive:true});
  try { const parsed=JSON.parse(await readFile(file,"utf8")); return parsed && typeof parsed==="object" ? parsed : {}; } catch { return {}; }
}
async function save(file, data) {
  const temp=join(dirname(file),".economy-"+process.pid+"-"+Math.random().toString(36).slice(2)+".tmp");
  await writeFile(temp,JSON.stringify(data,null,2),"utf8"); await rename(temp,file);
}
function ensure(db,id) { if(!db[id]) db[id]=initial(); const p=db[id]; for(const [k,v] of Object.entries(initial())) if(p[k]===undefined)p[k]=v; p.inventory ||= {};p.actions ||= {};p.counters ||= {};p.missionsDone ||= []; return p; }
function addXp(p,n) { p.xp+=n; let leveled=0; while(p.xp>=p.level*500){p.xp-=p.level*500;p.level++;leveled++;} return leveled; }
function addItem(p,item,n=1){p.inventory[item]=(p.inventory[item]||0)+n;}
function takeItem(p,item,n=1){if((p.inventory[item]||0)<n)return false;p.inventory[item]-=n;if(!p.inventory[item])delete p.inventory[item];return true;}
function stat(p,key,n=1){p.counters[key]=(p.counters[key]||0)+n;}
function targetId(input){return String(input||"").split(/\s+/)[0].replace(/\D/g,"");}
function nameOf(id){return id.split("@")[0].slice(-5);}
function profile(p){return "👤 *PERFIL ECONÓMICO*\nApodo: "+(p.nickname||"Sin apodo")+"\nNivel: "+p.level+" · XP: "+p.xp+"/"+(p.level*500)+"\n💵 Efectivo: $"+fmt(p.coins)+"\n🏦 Banco: $"+fmt(p.bank)+"\n💼 Empleo: "+(JOBS[p.job]?.label||"Sin empleo")+"\n🏪 Negocio: nivel "+p.business+"\n🏠 Casa: nivel "+p.house+"\n🎒 Objetos: "+Object.values(p.inventory).reduce((a,b)=>a+b,0);}
export async function handleEconomy({command,input,userId,storageFile,reply}) {
 if(!ECONOMY_COMMANDS.includes(command) && command !== "adminmoney") return false;
 if(!userId || !storageFile) { await reply("⚠️ No pude identificar tu perfil económico."); return true; }
 await withLock(storageFile,async()=>{
  const db=await load(storageFile), p=ensure(db,stableId(userId)), a=clean(input), parts=a.split(/\s+/).filter(Boolean), n=Number(parts[0]), item=parts[0], qty=Math.max(1,Math.min(99,Number(parts[1])||1));
  const answer=async s=>reply(s);
  const cost=(amount)=>p.coins>=amount;
  const pay=(amount)=>{p.coins-=amount;};
  const reward=(amount,xp=0)=>{p.coins+=amount;const lv=addXp(p,xp);return lv?"\n🎉 ¡Subiste al nivel "+p.level+"!":"";};
  const cooldown=(key,ms)=>wait(p.actions[key]||0)>0 ? timeText(wait(p.actions[key])) : "";
  const setCooldown=(key,ms)=>p.actions[key]=now()+ms;
  let out="";
  switch(command){
   case "adminmoney": p.coins+=200000; out="🎁 ¡Recibiste $200.000 de dinero virtual!\n💵 Nuevo efectivo: $"+fmt(p.coins); break;
   case "economia": out="💰 *BAYRON BOT 360 — 225 COMANDOS*\nMoneda virtual del juego; no tiene valor real.\n\n"+Object.entries(COMMAND_SECTIONS).map(([section,commands])=>"📂 *"+section+" (45)*\\n"+commands.map(x=>"."+x).join(" · ")).join("\\n\\n")+"\\n\\nEmpezás con $500. El progreso se guarda por sesión independiente."; break;
   case "perfileco": out=profile(p); break;
   case "apodo": { if(!a){out="🏷️ Tu apodo actual es: *"+(p.nickname||"Sin apodo")+"*\nPara cambiarlo: .apodo nuevo_apodo\nPara borrarlo: .apodo borrar";} else if(["borrar","quitar","reset"].includes(a)){p.nickname="";out="✅ Tu apodo fue eliminado. En el top aparecerá tu identificador habitual.";} else {const nick=String(input||"").replace(/[\r\n\t]/g," ").replace(/\s+/g," ").trim();if(nick.length<2||nick.length>20||/[<>@]/.test(nick)){out="⚠️ El apodo debe tener entre 2 y 20 caracteres y no puede incluir @, < ni >.";}else{p.nickname=nick;out="🏷️ ¡Listo! Tu apodo ahora es *"+nick+"*. Se verá en tu perfil y en el top de economía.";} } break;}
   case "saldo": out="💵 Efectivo: $"+fmt(p.coins)+"\n🏦 Banco: $"+fmt(p.bank)+"\n💎 Patrimonio: $"+fmt(p.coins+p.bank); break;
   case "bet": {const match=a.match(/^(\d{1,3})\s*%$/);const percent=match?Number(match[1]):0;if(!match){out="🎲 Usá .bet porcentaje (por ejemplo: .bet 10%). Solo se usan monedas virtuales del juego.";}else if(percent<1||percent>25){out="⚠️ Elegí un porcentaje entre 1% y 25% de tu efectivo.";}else{const stake=Math.floor(p.coins*percent/100);if(stake<1){out="No tenés suficiente efectivo para ese porcentaje.";}else{pay(stake);if(Math.random()<0.5){p.coins+=stake*2;out="🎉 ¡Ganaste!\nApostaste $"+fmt(stake)+" ("+percent+"%).\nCobraste $"+fmt(stake*2)+".\n💵 Efectivo: $"+fmt(p.coins);}else{out="🍀 Esta vez no salió.\nPerdiste $"+fmt(stake)+" ("+percent+"%).\n💵 Efectivo restante: $"+fmt(p.coins);} }}break;}
   case "diario": {const left=wait(p.dailyAt+86400000);if(left){out="⏳ Ya cobraste tu recompensa diaria. Volvé en "+timeText(left)+".";}else{p.streak++;p.dailyAt=now();out="🎁 Recompensa diaria: "+reward(250+Math.min(p.streak,7)*35,60)+"\nRacha: "+p.streak+" días."; }break;}
   case "semanal": {const left=wait(p.weeklyAt+604800000);if(left)out="⏳ Recompensa semanal disponible en "+timeText(left)+".";else{p.weeklyAt=now();out="🗓️ Premio semanal: "+reward(1800,300);}break;}
   case "trabajar": {const left=cooldown("work",3600000);if(left)out="🧰 Ya trabajaste. Próximo turno en "+left+".";else{const base=JOBS[p.job]?.pay||90,earned=base+Math.floor(Math.random()*Math.max(20,base*.35));setCooldown("work",3600000);stat(p,"work");out="💼 Terminaste tu turno como "+JOBS[p.job].label+".\nGanaste $"+fmt(earned)+reward(earned,90);}break;}
   case "empleos": out="💼 *EMPLEOS DISPONIBLES*\n"+jobsText()+"\nElegí con .empleo nombre"; break;
   case "empleo": if(!JOBS[a])out="Elegí uno: "+Object.keys(JOBS).join(", ");else{p.job=a;out="✅ Nuevo empleo: "+JOBS[a].label+". Usá .trabajar para cobrar.";}break;
   case "negocio": out=p.business?"🏪 Tu negocio está en nivel "+p.business+". Usá .cobrar para retirar ganancias.":"🏪 Todavía no tenés negocio. Compralo con .comprarnegocio (cuesta $3.000).";break;
   case "comprarnegocio": if(p.business)out="Ya tenés un negocio.";else if(!cost(3000))out="Necesitás $3.000 en efectivo.";else{pay(3000);p.business=1;p.businessAt=now();out="🏪 ¡Abriste tu negocio! Genera ganancias con el tiempo."; }break;
   case "cobrar": if(!p.business)out="Primero comprá un negocio con .comprarnegocio.";else{const hours=Math.floor((now()-p.businessAt)/3600000);if(hours<1)out="⏳ Tu negocio necesita producir al menos una hora más.";else{const gain=hours*p.business*180;p.businessAt+=hours*3600000;out="💰 Retiraste $"+fmt(gain)+" de tu negocio."+reward(gain,40);}}break;
   case "tienda": out="🛒 *TIENDA*\n"+shopText()+"\nComprá con .comprar objeto [cantidad].";break;
   case "comprar": if(!ITEMS[item])out="Artículo no válido. Mirá .tienda.";else{const total=ITEMS[item].price*qty;if(!cost(total))out="Te faltan $"+fmt(total-p.coins)+".";else{pay(total);addItem(p,item,qty);out="🛍️ Compraste "+qty+" × "+ITEMS[item].label+" por $"+fmt(total)+".";}}break;
   case "vender": if(!ITEMS[item]||!takeItem(p,item,qty))out="No tenés esa cantidad. Revisá .mochila y .mercado.";else{const gain=ITEMS[item].sell*qty;p.coins+=gain;out="💵 Vendiste "+qty+" × "+ITEMS[item].label+" por $"+fmt(gain)+"."; }break;
   case "mochila": out="🎒 *MOCHILA*\n"+(Object.entries(p.inventory).map(([k,v])=>"• "+k+" × "+v).join("\n")||"Vacía.") ;break;
   case "usar": if(item==="pan"||item==="agua"||item==="plato"){if(!takeItem(p,item))out="No tenés "+item+".";else{out="🍽️ Usaste "+item+". "+reward(20,10);}}else out="Ese objeto no se puede usar así.";break;
   case "depositar": if(!Number.isInteger(n)||n<1||!cost(n))out="Usá .depositar cantidad (tenés $"+fmt(p.coins)+").";else{pay(n);p.bank+=n;out="🏦 Depositaste $"+fmt(n)+".";}break;
   case "retirar": if(!Number.isInteger(n)||n<1||p.bank<n)out="Usá .retirar cantidad (tenés $"+fmt(p.bank)+" en el banco).";else{p.bank-=n;p.coins+=n;out="🏦 Retiraste $"+fmt(n)+".";}break;
   case "transferir": case "pagar": case "regalo": case "donar": {const id=targetId(input),amount=Number(parts[1]);if(!/^\d{8,15}$/.test(id)||!Number.isInteger(amount)||amount<1||amount>1000000||!cost(amount))out="Usá ."+command+" NUMERO cantidad. Solo transferí monedas virtuales a alguien que conozcas.";else if(id===String(userId).split("@")[0].replace(/\D/g,""))out="No podés transferirte a vos mismo.";else{const target=Object.keys(db).find(k=>k.split("@")[0].replace(/\D/g,"")===id);if(!target)out="Esa persona todavía no tiene perfil económico en esta sesión.";else{pay(amount);ensure(db,target).coins+=amount;out="✅ Transferiste $"+fmt(amount)+" a "+nameOf(target)+".";}}break;}
   case "top": case "ricos": {const rows=Object.entries(db).filter(([id,v])=>/^\d{5,20}@(s\.whatsapp\.net|lid)$/.test(String(id)) && v && typeof v==="object" && Number.isFinite(Number(v.coins)) && Number.isFinite(Number(v.bank)) && Number(v.coins)>=0 && Number(v.bank)>=0).map(([id,v])=>({id,nickname:typeof v.nickname==="string"?v.nickname:"",total:Number(v.coins)+Number(v.bank)})).sort((x,y)=>y.total-x.total||String(x.id).localeCompare(String(y.id))).slice(0,10);out="🏆 *TOP "+rows.length+" PATRIMONIO*\n"+(rows.length?rows.map((v,i)=>(i+1)+". "+(v.nickname||nameOf(v.id))+" — $"+fmt(v.total)).join("\n"):"Todavía no hay jugadores válidos en el ranking.");break;}
   case "rango": out="🏅 Tu rango es "+(p.level<3?"Principiante":p.level<7?"Emprendedor":p.level<15?"Magnate":"Leyenda")+". Nivel "+p.level+".";break;
   case "estadisticas": out="📊 *ESTADÍSTICAS*\nTurnos: "+(p.counters.work||0)+"\nPesca: "+(p.counters.fish||0)+"\nMinería: "+(p.counters.mine||0)+"\nRecolección: "+(p.counters.collect||0)+"\nXP: "+p.xp+"\nPatrimonio: $"+fmt(p.coins+p.bank);break;
   case "misiones": out="📜 *MISIONES*\n"+missionDefs.map((m,i)=>{const done=p.missionsDone.includes(m.id);return (i+1)+". "+m.label+" — "+(done?"Completada":(p.counters[m.id]||0)+"/"+m.target)+" · premio $"+m.reward;}).join("\n")+"\nReclamá con .reclamar número.";break;
   case "mision": out="🎯 Próxima misión: "+(missionDefs.find(m=>!p.missionsDone.includes(m.id))?.label||"¡Completaste todas las misiones disponibles!") ;break;
   case "reclamar": {const m=missionDefs[Math.max(0,Number(parts[0])-1)];if(!m||p.missionsDone.includes(m.id)|| (p.counters[m.id]||0)<m.target)out="Esa misión no está lista. Revisá .misiones.";else{p.missionsDone.push(m.id);out="🏆 Misión completada. "+reward(m.reward,100);}break;}
   case "logros": out="🏅 *LOGROS*\n"+(p.level>=5?"✅ Nivel 5 alcanzado":"🔒 Alcanzá nivel 5")+"\n"+(p.business>=1?"✅ Dueño de negocio":"🔒 Comprá un negocio")+"\n"+(p.coins+p.bank>=10000?"✅ Patrimonio de $10.000":"🔒 Ahorrá $10.000")+"\n"+(p.streak>=7?"✅ Racha semanal":"🔒 Conseguí 7 días de racha");break;
   case "pescar": case "minar": case "recolectar": {const key=command==="pescar"?"fish":command==="minar"?"mine":"collect",cd=cooldown(key,600000);if(cd)out="⏳ Esperá "+cd+" para volver a intentarlo.";else{const required=command==="pescar"?"caña":command==="minar"?"pico":null;if(required&&!p.inventory[required])out="Necesitás "+required+". Compralo en .tienda.";else{setCooldown(key,600000);stat(p,key);const drops=command==="pescar"?["pescado","pescado","agua"]:command==="minar"?["piedra","hierro","gema"]:["madera","semillas","verduras"];const got=drops[Math.floor(Math.random()*drops.length)];addItem(p,got);out="✨ Encontraste: "+got+" ×1."+reward(35,35);}}break;}
   case "plantar": if(p.farm)out="Ya tenés un cultivo creciendo. Usá .cosechar más tarde.";else if(!takeItem(p,"semillas"))out="Necesitás semillas. Compralas en .tienda.";else{p.farm={at:now()};out="🌱 Plantaste semillas. Podés cosechar en 30 minutos."; }break;
   case "cosechar": if(!p.farm)out="No tenés cultivos. Usá .plantar.";else if(wait(p.farm.at+1800000))out="🌿 Tu cultivo estará listo en "+timeText(wait(p.farm.at+1800000))+".";else{p.farm=null;addItem(p,"verduras",3);out="🌾 Cosechaste 3 × verduras."; }break;
   case "cocinar": if((p.inventory.pescado||0)<1||(p.inventory.verduras||0)<1)out="Necesitás 1 pescado y 1 verduras. Revisá .mochila.";else{takeItem(p,"pescado");takeItem(p,"verduras");addItem(p,"plato");out="👨‍🍳 Preparaste un plato usando pescado y verduras.";}break;
   case "fabricar": if(item==="caña"||item==="pico")out="Las herramientas se compran en .tienda.";else if((p.inventory.madera||0)<2||(p.inventory.piedra||0)<2)out="Necesitás 2 madera y 2 piedra.";else{takeItem(p,"madera",2);takeItem(p,"piedra",2);addItem(p,"plato");out="🔧 Fabricaste un plato de supervivencia. (Receta básica)";}break;
   case "recetas": out="📖 *RECETAS*\n.cocinar = 1 pescado + 1 verduras → 1 plato\n.fabricar = 2 madera + 2 piedra → 1 plato\n.plantar = 1 semillas → cultivo";break;
   case "mercado": out="📦 *MERCADO*\n"+Object.entries(ITEMS).map(([k,v])=>k+": compra $"+v.price+" / venta $"+v.sell).join("\n");break;
   case "precio": out=ITEMS[item]?"💲 "+item+": compra $"+fmt(ITEMS[item].price)+" · venta $"+fmt(ITEMS[item].sell):"Indicá un artículo. Usá .mercado.";break;
   case "banco": out="🏦 Banco personal\nSaldo: $"+fmt(p.bank)+"\n.depositar cantidad · .retirar cantidad";break;
   case "mejorar": if(!p.business)out="Primero comprá un negocio.";else{const price=p.business*2500;if(!cost(price))out="Mejorar cuesta $"+fmt(price)+".";else{pay(price);p.business++;out="🏪 ¡Negocio mejorado al nivel "+p.business+"!";}}break;
   case "casa": if(!p.house)out="🏠 No tenés casa. Usá .viajar casa para comprar una por $5.000.";else out="🏠 Tu casa es nivel "+p.house+".";break;
   case "viajar": if(a==="casa"){if(p.house)out="Ya tenés casa.";else if(!cost(5000))out="Necesitás $5.000.";else{pay(5000);p.house=1;out="🏡 ¡Compraste tu casa!";}}else out="🧭 Destinos del juego: casa. Usá .viajar casa.";break;
   case "explorar": {const cd=cooldown("explore",900000);if(cd)out="🧭 Podés explorar de nuevo en "+cd+".";else{setCooldown("explore",900000);const found=100+Math.floor(Math.random()*201);out="🗺️ Exploraste y encontraste $"+fmt(found)+"."+reward(found,50);}break;}
   case "sueldo": out="💼 Tu sueldo base por turno es $"+fmt(JOBS[p.job]?.pay||90)+". Usá .trabajar (un turno por hora).";break;
  }
  if (!out && ECONOMY_COMMANDS.includes(command)) {
    const section = Object.entries(COMMAND_SECTIONS).find(([,commands]) => commands.includes(command))?.[0] || "Economía";
    const index = COMMAND_SECTIONS[section].indexOf(command);
    const key = "cmd_" + command.replace(/[^a-z0-9]/g,"");
    const remaining = wait(p.actions[key] || 0);
    if (remaining > 0) {
      out = "⏳ Podés volver a usar ." + command + " en " + timeText(remaining) + ".";
    } else {
      p.actions[key] = now() + 600000;
      p.counters[key] = (p.counters[key] || 0) + 1;
      const amount = 40 + ((index * 37) % 111);
      if (index % 3 === 0) {
      const bonus = amount + Math.min(p.level * 5, 100);
      out = "✨ *" + command.toUpperCase() + "*\\nActividad de " + section + " completada.\\nGanaste $" + fmt(bonus) + " y 15 XP." + reward(bonus,15) + "\\nVeces realizado: " + p.counters[key] + ".";
    } else if (index % 3 === 1) {
      addXp(p, 25);
      out = "📈 *" + command.toUpperCase() + "*\\nProgreso actualizado en " + section + ".\\n+25 XP · Nivel " + p.level + ".\\nVeces realizado: " + p.counters[key] + ".";
    } else {
      const fee = Math.min(amount, p.coins);
      if (fee > 0) { pay(fee); p.counters[key + "_inversion"] = (p.counters[key + "_inversion"] || 0) + fee; }
        out = "🧾 *" + command.toUpperCase() + "*\\nRegistro actualizado en " + section + ".\\nInversión: $" + fmt(fee) + ".\\nVeces realizado: " + p.counters[key] + ".";
      }
    }
  }
  await save(storageFile,db);
  await answer(out);
 });
 return true;
}
