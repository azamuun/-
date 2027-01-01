// ===== 管理者パネル =====
(()=>{
const HASH=2318429737,KEY='clubAscend_adminCfg',GOT='clubAscend_adminGot';
const hash=t=>{let h=2166136261;for(const c of t){h^=c.codePointAt(0);h=Math.imul(h,16777619)>>>0;}return h;};
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch(e){return d}};
const write=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));return true}catch(e){alert('保存できませんでした');return false}};
const esc=t=>String(t??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const cfg=read(KEY,null)||window.CA_ADMIN_CONFIG||{};cfg.gacha||={};cfg.gifts||=[];
const G=window.CA_GACHA||{};
const applyGacha=()=>{for(const k in cfg.gacha)if(G[k])Object.assign(G[k],cfg.gacha[k]);};applyGacha();
const loaded=()=>{const o=document.getElementById('startOverlay');return !o||getComputedStyle(o).display==='none';};
const st=()=>state.st||(state.st={gem:0,item:0,titles:state.j1Titles||0,ms:{}});
const done=()=>{recalcRating();renderAll();saveGame();};
const players=t=>t.split(/[,\n]/).map(x=>x.trim()).filter(Boolean).map(x=>{const[n,pos,o]=x.split(':').map(s=>s.trim());
 if(!n||!['GK','DF','MF','FW'].includes(pos)||!(+o>=1&&+o<=150))throw Error('選手は「名前:GK/DF/MF/FW:OVR」で入力してください → '+x);return{n,pos,o:+o};});
function givePlayer(c){const p=makePlayer(Date.now()+Math.floor(Math.random()*1e6),c.pos,c.o,state.club.name,state.club.league);
 p.name=c.n;for(const a in p.attrs)p.attrs[a]=c.o;Object.assign(p,{permanent:true,contractYears:999},computePlayerMetrics(p));window.caBoost?.(p);window.caTake(p);}
function giveManager(name,formation,rarity){const f=FORMATIONS[formation]?formation:'4-4-2';state.gachaManagers||=[];
 if(state.gachaManagers.some(m=>m.name===name))return;
 const m={id:'g_'+name,name,formation:f,style:'管理者付与',policy:'基礎の反復',rarity,ovrBoost:[0,1,2,4,6,10][rarity],club:'ガチャ',bonus:0,wage:0};
 state.gachaManagers.push(m);MANAGER_POOL.push(m);MANAGER_FORMATION_PRESETS[m.id]=f;}
function pull(k,n){const g=G[k],out=[];for(let i=0;i<n;i++){const t=g.rate.filter(r=>!(n>=10&&i%10===9)||r[1]>=85);
 let x=Math.random()*t.reduce((a,r)=>a+r[2],0);const r=t.find(r=>(x-=r[2])<0)||t[0],l=g.list.filter(p=>p.o>=r[0]&&p.o<=r[1]),c=l[Math.floor(Math.random()*l.length)];
 givePlayer(c);out.push(`${c.n}（OVR${c.o}）`);}return out.join('\n');}
const gsel=id=>`<label>ガチャの種類<select id="ab_${id}">${Object.keys(G).map(k=>`<option value="${k}">${esc(G[k].t)}</option>`).join('')}</select></label>`;
const desc=g=>[g.gem&&'ガチャ石 '+g.gem,g.item&&'育成アイテム '+g.item,g.money&&'資金 '+g.money+'円',g.pulls&&G[g.pk]&&esc(G[g.pk].t)+' 無料'+g.pulls+'回',g.players?.length&&(g.random?'選手ガチャ(1人)':g.players.map(p=>esc(p.n)).join('、'))].filter(Boolean).join('・');
function claim(g){const got=read(GOT,[]);if(got.includes(g.id))return;if(!write(GOT,[...got,g.id]))return;const s=st();s.gem=(s.gem||0)+g.gem;s.item=(s.item||0)+g.item;state.budget+=g.money;
  const list=g.random&&g.players.length?[g.players[Math.floor(Math.random()*g.players.length)]]:g.players;list.forEach(givePlayer);const res=g.pulls&&G[g.pk]?pull(g.pk,g.pulls):'';done();if(res)alert(res);
 if(g.random&&list[0])alert(`${list[0].n}（OVR${list[0].o}）を獲得！`);}
// 配布の受け取り(1端末につき配布ごとに1回)
setInterval(()=>{if(!state.club||!loaded()||document.getElementById('adminBoard')||document.getElementById('adminGift'))return;
 const got=read(GOT,[]),g=cfg.gifts.find(g=>!got.includes(g.id)&&(!g.end||Date.now()<=Date.parse(g.end+'T23:59:59+09:00')));if(!g)return;
 const d=document.createElement('div');d.id='adminGift';d.className='ab-bg';
 d.innerHTML=`<div class="ab"><h3>🎁 ${esc(g.title)}</h3><p>${[g.gem&&'ガチャ石 '+g.gem,g.item&&'育成アイテム '+g.item,g.money&&'資金 '+g.money+'円',g.pulls&&G[g.pk]&&esc(G[g.pk].t)+' 無料'+g.pulls+'回',g.players.length&&(g.random?'選手ガチャ(1人)':g.players.map(p=>esc(p.n)).join('、'))].filter(Boolean).join('<br>')}</p><button class="btn btn-green">受け取る</button></div>`;
 d.querySelector('button').onclick=()=>{d.remove();claim(g);};
 document.body.append(d);},2000);
// サーバー配布(プレゼントボックスに届く)
const API=(window.CA_ONLINE_URL||'wss://club-ascend.onrender.com').replace(/^ws/,'http').replace(/\/$/,'');
const call=async(path,body)=>{const r=await fetch(API+path,{method:'POST',body:JSON.stringify(body)}),d=await r.json();if(!r.ok||!d.gifts)throw Error(d.error||'サーバーが古いか、接続できません');return d;};
let inbox=[],adminKey='',sent=[],known=[];
window.caGiftRefresh=async after=>{try{const id=localStorage.getItem('ca_online_player_id');if(!id)return;const n=JSON.stringify(inbox);inbox=(await call('/gifts',{playerId:id,name:state.club?.name})).gifts;if(after&&n!==JSON.stringify(inbox))after();}catch(e){}};
window.caGiftHtml=()=>{const got=read(GOT,[]);return inbox.filter(g=>!got.includes(g.id)).map(g=>`<div class="pb-item"><div class="pb-mark"><span>贈</span></div><div class="pb-body"><b>${esc(g.title)}</b><small>${desc(g)}${g.end?'・'+esc(g.end)+' まで':''}</small></div><button class="ev-btn ev-small" data-sg="${esc(g.id)}">受取</button></div>`);};
window.caGiftTake=id=>{const g=inbox.find(x=>x.id===id);if(g)claim(g);};
setTimeout(window.caGiftRefresh,3000);setInterval(window.caGiftRefresh,60000);
async function admin(action,extra){const k=$('key')?val('key'):'';if(k)adminKey=k;const d=await call('/admin',{key:adminKey,action,...extra});sent=d.gifts;known=d.players;draw();window.caGiftRefresh();}
let ok=false,tab='give';
const TABS={give:'付与',gift:'配布',gacha:'ガチャ内容',other:'その他'};
const inp=(id,label,v='',type='text')=>`<label>${label}<input id="ab_${id}" type="${type}" value="${esc(v)}"></label>`;
const area=(id,label,v='')=>`<label>${label}<textarea id="ab_${id}" rows="4">${esc(v)}</textarea></label>`;
const btn=(a,t)=>`<button class="btn btn-green" data-a="${a}">${t}</button>`;
const $=id=>document.getElementById('ab_'+id),val=id=>$(id).value.trim(),num=id=>Math.max(0,Math.floor(+val(id)||0));
const save=()=>write(KEY,cfg);
let gk='j';
function view(){
 if(!ok)return inp('pw','パスワード','','password')+btn('login','開く');
 if(tab==='give')return inp('gem','ガチャ石を追加',0,'number')+inp('item','育成アイテムを追加',0,'number')+inp('money','資金を追加（円）',0,'number')+btn('res','付与する')+
  area('pl','選手（名前:ポジション:OVR、改行で複数）')+btn('pl','選手を付与')+
  inp('mn','監督名')+inp('mf','フォーメーション','4-3-3')+inp('mr','レア度（1〜5）',5,'number')+btn('mgr','監督を付与')+gsel('fk')+inp('fn','無料で引く回数（最大100）',10,'number')+btn('free','ガチャを付与して引く');
 if(tab==='gift')return inp('key','管理キー（サーバーの ADMIN_KEY）',adminKey,'password')+`<label>送る相手（空欄は全員／個人はフレンドコード）<input id="ab_to" list="ab_known" placeholder="全員"><datalist id="ab_known">${known.map(p=>`<option value="${esc(p.code)}">${esc(p.name)}</option>`).join('')}</datalist></label>`+inp('t','配布タイトル','プレゼント')+inp('gg','ガチャ石',0,'number')+inp('gi','育成アイテム',0,'number')+inp('gm','資金（円）',0,'number')+
  area('gp','配布選手 / 配布ガチャの中身（名前:ポジション:OVR）')+'<label><input type="checkbox" id="ab_rnd"> 配布ガチャにする（中から1人を抽選）</label>'+gsel('dk')+inp('dn','無料ガチャの回数（0はなし）',0,'number')+inp('end','受け取り期限（空欄は無期限）','','date')+btn('add','🎁 プレゼントボックスに配布')+btn('list','配布一覧と相手の候補を読み込む')+
  sent.map(g=>`<p>${esc(g.title)} → ${g.to==='all'?'全員':esc(g.to)} <button class="btn btn-sec btn-sm" data-a="del" data-i="${esc(g.id)}">取り消し</button></p>`).join('');
 if(tab==='gacha'){const g=G[gk];return `<label>ガチャ<select id="ab_gk">${Object.keys(G).map(k=>`<option value="${k}" ${k===gk?'selected':''}>${esc(G[k].t)}</option>`).join('')}</select></label>`+
  inp('one','1連の価格',g.one,'number')+inp('ten','10連の価格',g.ten,'number')+area('rate','確率（下限-上限:重み）',g.rate.map(r=>`${r[0]}-${r[1]}:${r[2]}`).join(', '))+
  area('list','排出選手',g.list.map(p=>`${p.n}:${p.pos}:${p.o}`).join('\n'))+btn('gsave','ガチャ内容を保存')+btn('export','全員向けの設定ファイルを書き出す');}
 return inp('j1','J1優勝回数',state.j1Titles||0,'number')+inp('acle','ACLE優勝回数',state.acleTitles||0,'number')+btn('title','優勝回数を変更')+
  inp('news','ニュースを投稿')+btn('news','投稿する')+
  `<label>所持選手<select id="ab_own">${state.players.map((p,i)=>`<option value="${i}">${esc(p.name)} (${p.ovr})</option>`).join('')}</select></label>`+inp('ovr','変更後のOVR',99,'number')+btn('ovr','OVRを変更')+btn('fire','この選手を削除')+btn('mission','ミッションの進行をリセット')+btn('backup','セーブデータを書き出す');
}
const ACT={
 free(){const n=Math.min(100,num('fn'));if(!n)return;const r=pull(val('fk'),n);done();alert(r);},
 mission(){st().ms={};done();alert('リセットしました');},
 backup(){saveGame();const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([localStorage.getItem(SAVE_KEY)||''],{type:'application/json'}));a.download='save-backup.json';a.click();},
 login(){if(hash($('pw').value)!==HASH)return alert('パスワードが違います');ok=true;},
 res(){const s=st();s.gem=(s.gem||0)+num('gem');s.item=(s.item||0)+num('item');state.budget+=num('money');done();alert('付与しました');},
 pl(){const l=players(val('pl'));l.forEach(givePlayer);done();alert(l.length+'人を付与しました');},
 mgr(){if(!val('mn'))return alert('監督名を入力してください');giveManager(val('mn'),val('mf'),Math.min(5,Math.max(1,num('mr'))));done();alert('監督を付与しました');},
 async add(){const g={title:val('t')||'プレゼント',gem:num('gg'),item:num('gi'),money:num('gm'),players:players(val('gp')),random:$('rnd').checked,end:val('end'),pk:val('dk'),pulls:Math.min(100,num('dn'))},to=val('to')||'all';
  if(!g.gem&&!g.item&&!g.money&&!g.players.length&&!g.pulls)return alert('配布内容を入力してください');if(!confirm((to==='all'?'全員':to)+'に配布しますか？'))return;await admin('add',{gift:g,to});alert('配布しました');},
 async list(){await admin('list');},
 async del(b){await admin('delete',{id:b.dataset.i});},
 gsave(){const rate=val('rate').split(',').map(x=>{const m=x.trim().match(/^(\d+)-(\d+):([\d.]+)$/);if(!m)throw Error('確率の書き方が違います → '+x);return[+m[1],+m[2],+m[3]];}),list=players(val('list'));
  for(const r of rate)if(!(r[2]>0)||!list.some(p=>p.o>=r[0]&&p.o<=r[1]))throw Error(`OVR${r[0]}-${r[1]}の選手がいないか、重みが0です`);
  if(!rate.some(r=>r[1]>=85))throw Error('10連の確定枠用に、上限85以上の確率帯が必要です');
  cfg.gacha[gk]={one:num('one'),ten:num('ten'),rate,list};applyGacha();if(save())alert('保存しました');},
 export(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['window.CA_ADMIN_CONFIG='+JSON.stringify(cfg)+';'],{type:'text/javascript'}));a.download='admin-config.js';a.click();},
 title(){state.j1Titles=num('j1');state.acleTitles=num('acle');done();alert('変更しました');},
 news(){if(!val('news'))return;pushNews(esc('📢 '+val('news')));done();alert('投稿しました');},
 ovr(){const p=state.players[val('own')];if(!p)return;const v=Math.max(1,Math.min(150,num('ovr'))),d=v-p.ovr;for(const k in p.attrs)p.attrs[k]=Math.max(1,p.attrs[k]+d);Object.assign(p,computePlayerMetrics(p));done();alert(p.name+'のOVR: '+p.ovr);},
 fire(){const i=+val('own');if(state.players.length<=11)return alert('11人以下にはできません');if(confirm(state.players[i].name+'を削除しますか？')){state.players.splice(i,1);done();}}
};
function draw(){let d=document.getElementById('adminBoard');if(!d){d=document.createElement('div');d.id='adminBoard';d.className='ab-bg';document.body.append(d);}
 d.innerHTML=`<div class="ab"><h3>🔧 管理者パネル</h3>${ok?`<div class="ab-tabs">${Object.entries(TABS).map(([k,t])=>`<button class="btn ${k===tab?'btn-green':'btn-sec'} btn-sm" data-t="${k}">${t}</button>`).join('')}</div>`:''}${view()}<button class="btn btn-sec" data-close>閉じる</button></div>`;
 d.querySelector('[data-close]').onclick=()=>{d.remove();ok=false;};
 d.querySelectorAll('[data-t]').forEach(b=>b.onclick=()=>{tab=b.dataset.t;draw();});
 d.querySelectorAll('[data-a]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await ACT[b.dataset.a](b);if(b.dataset.a==='login')draw();}catch(e){alert(e.message);}b.disabled=false;});
 if($('gk'))$('gk').onchange=()=>{gk=val('gk');draw();};
}
const open=()=>{if(!loaded())return alert('先にクラブのデータを読み込んでください');draw();};
document.head.insertAdjacentHTML('beforeend','<style>.ab-bg{position:fixed;inset:0;z-index:1000000;background:#000c;display:flex;align-items:center;justify-content:center;padding:16px}.ab{width:min(100%,420px);max-height:90vh;overflow:auto;background:#1e293b;color:#fff;border-radius:16px;padding:18px}.ab label{display:block;margin:10px 0;font-size:13px}.ab input:not([type=checkbox]),.ab textarea,.ab select{display:block;width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#fff;font-size:16px}.ab>.btn{width:100%;margin:4px 0}.ab-tabs{display:flex;gap:6px;flex-wrap:wrap}</style>');
const b=document.createElement('button');b.className='tab-btn';b.textContent='🔧 管理者';b.onclick=open;document.querySelector('nav')?.append(b);
})();
