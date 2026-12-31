const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'players.json');
fs.mkdirSync(DATA_DIR, { recursive: true });
let players = {};
try { players = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch {}
function save(){ fs.writeFileSync(DB_FILE, JSON.stringify(players, null, 2)); }
function profile(id){ if(!players[id]) players[id] = {rating:1000,wins:0,losses:0,draws:0}; return players[id]; }
function rank(r){ return r>=2200?'LEGEND':r>=1800?'DIAMOND':r>=1500?'PLATINUM':r>=1200?'GOLD':r>=1000?'SILVER':'BRONZE'; }
const server = http.createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json','access-control-allow-origin':'*'});res.end(JSON.stringify({name:'CLUB ASCEND Online',status:'ok'}));});
const wss = new WebSocketServer({server});
const clients = new Map(); const queue=[]; const rooms=new Map();
function send(ws,obj){ if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify(obj)); }
function broadcast(room,obj){ for(const id of room.players){const c=clients.get(id);if(c)send(c.ws,obj);} }
function publicProfile(id){const p=profile(id);return {id,rating:p.rating,rank:rank(p.rating),wins:p.wins,losses:p.losses,draws:p.draws};}
function removeQueue(id){const i=queue.findIndex(x=>x.id===id);if(i>=0)queue.splice(i,1);}
function makeRoom(a,b,code){const room={code,players:[a,b],started:Date.now(),finished:false};rooms.set(code,room);for(const id of room.players){const c=clients.get(id);if(c){c.room=code;c.queued=false;send(c.ws,{type:'matched',room:code,opponent:publicProfile(id===a?b:a),self:publicProfile(id)});}}}
function match(){while(queue.length>=2){let a=queue.shift();if(!clients.has(a.id))continue;let best=-1,delta=Infinity;for(let i=0;i<queue.length;i++){if(!clients.has(queue[i].id))continue;const d=Math.abs(profile(a.id).rating-profile(queue[i].id).rating);if(d<delta){delta=d;best=i;}}if(best<0){queue.unshift(a);break;}const b=queue.splice(best,1)[0];makeRoom(a.id,b.id,'CA'+Math.random().toString(36).slice(2,8).toUpperCase());}}
function finish(room,winner){if(room.finished)return;room.finished=true;const [a,b]=room.players;const pa=profile(a),pb=profile(b);const ea=1/(1+Math.pow(10,(pb.rating-pa.rating)/400));const eb=1-ea;let sa=winner===a?1:winner===b?0:0.5;let sb=1-sa;const da=Math.round(32*(sa-ea)),db=Math.round(32*(sb-eb));pa.rating=Math.max(0,pa.rating+da);pb.rating=Math.max(0,pb.rating+db);if(sa===1){pa.wins++;pb.losses++;}else if(sa===0){pb.wins++;pa.losses++;}else{pa.draws++;pb.draws++;}save();broadcast(room,{type:'result',winner:winner||null,changes:{[a]:da,[b]:db},profiles:{[a]:publicProfile(a),[b]:publicProfile(b)}});rooms.delete(room.code);for(const id of room.players){const c=clients.get(id);if(c)c.room=null;}}
wss.on('connection',ws=>{let id=null;ws.on('message',raw=>{let m;try{m=JSON.parse(raw.toString())}catch{return send(ws,{type:'error',message:'Invalid JSON'});}if(m.type==='hello'){id=String(m.playerId||'').slice(0,64);if(!/^[a-zA-Z0-9_-]{3,64}$/.test(id))return send(ws,{type:'error',message:'プレイヤーIDが不正です'});if(clients.has(id))return send(ws,{type:'error',message:'このプレイヤーIDは別の接続で使用中です'});clients.set(id,{ws,room:null,queued:false});return send(ws,{type:'profile',profile:publicProfile(id)});}
if(!id||!clients.has(id))return send(ws,{type:'error',message:'先に接続してください'});
if(m.type==='profile')return send(ws,{type:'profile',profile:publicProfile(id)});
if(m.type==='queue'){if(clients.get(id).room)return;removeQueue(id);queue.push({id,at:Date.now()});clients.get(id).queued=true;send(ws,{type:'queued',position:queue.length});match();return;}
if(m.type==='cancel'){removeQueue(id);clients.get(id).queued=false;return send(ws,{type:'cancelled'});}
if(m.type==='create-room'){if(clients.get(id).room)return;const code=String(m.code||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,8)||Math.random().toString(36).slice(2,8).toUpperCase();if(rooms.has(code))return send(ws,{type:'error',message:'ルームコードが使用中です'});rooms.set(code,{code,players:[id],started:Date.now(),finished:false});clients.get(id).room=code;return send(ws,{type:'room-created',room:code,self:publicProfile(id)});}
if(m.type==='join-room'){const code=String(m.code||'').toUpperCase();const room=rooms.get(code);if(!room||room.players.length!==1)return send(ws,{type:'error',message:'ルームが見つからないか満員です'});room.players.push(id);clients.get(id).room=code;const other=room.players.find(x=>x!==id);for(const pid of room.players){const c=clients.get(pid);if(c)send(c.ws,{type:'matched',room:code,opponent:publicProfile(pid===id?other:id),self:publicProfile(pid)});}return;}
if(m.type==='relay'){const c=clients.get(id);const room=rooms.get(c.room);if(!room||room.players.length!==2)return send(ws,{type:'error',message:'対戦ルームに参加していません'});const payload={type:'relay',from:id,event:m.event};broadcast(room,payload);return;}
if(m.type==='finish'){const room=rooms.get(clients.get(id).room);if(!room||room.players.length!==2)return;const winner=m.winner==='self'?id:m.winner==='opponent'?room.players.find(x=>x!==id):null;return finish(room,winner);}
if(m.type==='leave'){const c=clients.get(id);if(c.room){const room=rooms.get(c.room);if(room){broadcast(room,{type:'opponent-left'});rooms.delete(c.room);}c.room=null;}removeQueue(id);return;}
});ws.on('close',()=>{if(!id)return;removeQueue(id);const c=clients.get(id);if(c?.room){const room=rooms.get(c.room);if(room){broadcast(room,{type:'opponent-left'});rooms.delete(c.room);}}clients.delete(id);});});
server.listen(PORT,()=>console.log(`CLUB ASCEND Online listening on ${PORT}`));
