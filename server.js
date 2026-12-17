require('dotenv').config();
const express=require('express'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),nodemailer=require('nodemailer');
const {OAuth2Client}=require('google-auth-library'),mineflayer=require('mineflayer');
let bedrock;try{bedrock=require('bedrock-protocol')}catch{}
const E=process.env,PORT=E.PORT||3000,SECRET=E.JWT_SECRET||'ganti-ini',BASE=E.BASE_URL||E.RENDER_EXTERNAL_URL||`http://localhost:${PORT}`;
const GID=E.GOOGLE_CLIENT_ID||'83073334028-74pd47vfb3ujhs33bcrb4gsg4k7u2kjj.apps.googleusercontent.com';
const gclient=new OAuth2Client(GID),DB=path.join(__dirname,'data.json');
let db={users:{},bots:{},resets:{},payments:{}};try{db={...db,...JSON.parse(fs.readFileSync(DB))}}catch{}
/* Penyimpanan: file lokal + (opsional) Upstash Redis supaya data tidak hilang di Render gratis */
const UR=E.UPSTASH_REDIS_REST_URL,UT=E.UPSTASH_REDIS_REST_TOKEN;let ready=!UR,pushT;
const pushNow=()=>UR&&ready?fetch(`${UR}/set/afk:db`,{method:'POST',headers:{Authorization:'Bearer '+UT},body:JSON.stringify(db)}).catch(e=>console.log('Simpan DB gagal:',e.message)):0;
const save=()=>{if(!ready)return;try{fs.writeFileSync(DB,JSON.stringify(db,null,1))}catch{}clearTimeout(pushT);pushT=setTimeout(pushNow,1500)};
process.on('SIGTERM',async()=>{await pushNow();process.exit(0)});
const LIMIT={free:1,premium:20},rts={};
const ADMIN=(E.ADMIN_EMAIL||'mkhafidriski@gmail.com').toLowerCase().trim();
const isAdmin=u=>u.email===ADMIN&&u.google===true; // admin hanya sah lewat Google (email terverifikasi)
const planOf=u=>(isAdmin(u)||u.premiumUntil>Date.now()||u.plan==='premium'||(E.PREMIUM_EMAILS||'').toLowerCase().split(',').map(x=>x.trim()).includes(u.email))?'premium':'free';
const mailer=E.GMAIL_USER&&nodemailer.createTransport({service:'gmail',auth:{user:E.GMAIL_USER,pass:E.GMAIL_APP_PASSWORD}});

/* ---------- BOT ENGINE: auto-reconnect 24/7 ---------- */
function run(b){
  const rt=rts[b.id]||(rts[b.id]={logs:[],delay:5000});
  clearTimeout(rt.timer);rt.stopped=false;rt.status='connecting';
  const log=m=>{rt.logs.push(new Date().toLocaleTimeString('id-ID')+'  '+m);if(rt.logs.length>80)rt.logs.shift()};
  log(`Menghubungkan ke ${b.host}:${b.port} (${b.type})...`);
  let done=false;
  const end=why=>{if(done)return;done=true;clearInterval(rt.afk);rt.client=null;rt.send=null;
    if(rt.stopped){rt.status='stopped';return}
    rt.status='reconnecting';log(`Terputus (${why}). Masuk lagi dalam ${Math.round(rt.delay/1000)} dtk`);
    rt.timer=setTimeout(()=>run(b),rt.delay);rt.delay=Math.min(rt.delay*1.5,60000)};
  try{
    if(b.type==='bedrock'){
      const c=bedrock.createClient({host:b.host,port:b.port,username:b.username,offline:true});rt.client=c;
      c.on('spawn',()=>{rt.status='online';rt.delay=5000;log('Berhasil masuk server')});
      c.on('text',p=>{if(p.message)log('💬 '+String(p.message).slice(0,100))});
      c.on('kick',p=>log('Di-kick: '+(p.message||'')));c.on('error',e=>{log('Error: '+e.message);end('error')});c.on('close',()=>end('closed'));
      rt.send=t=>c.queue('text',{type:'chat',needs_translation:false,source_name:b.username,xuid:'',platform_chat_id:'',filtered_message:'',message:t});
    }else{ // java & paper
      const c=mineflayer.createBot({host:b.host,port:b.port,username:b.username,auth:'offline',hideErrors:true});rt.client=c;
      c.once('spawn',()=>{rt.status='online';rt.delay=5000;log('Berhasil masuk server');
        rt.afk=setInterval(()=>{c.look(Math.random()*6.28,0);c.setControlState('jump',true);setTimeout(()=>c.setControlState('jump',false),300)},25000)});
      c.on('message',m=>log('💬 '+m.toString().slice(0,100)));
      c.on('kicked',r=>log('Di-kick: '+JSON.stringify(r).slice(0,120)));
      c.on('error',e=>log('Error: '+e.message));c.on('end',end);rt.send=t=>c.chat(t);
    }
  }catch(e){log('Crash: '+e.message);end('crash')}
}
function stop(id){const rt=rts[id];if(!rt)return;rt.stopped=true;clearTimeout(rt.timer);clearInterval(rt.afk);
  try{rt.client?.quit?.();rt.client?.close?.()}catch{}rt.status='stopped';rt.logs.push('Bot dihentikan')}
(async function boot(){ // muat data dulu, baru nyalakan bot (restart -> bot otomatis masuk lagi)
  while(!ready){try{const r=await fetch(`${UR}/get/afk:db`,{headers:{Authorization:'Bearer '+UT}}),j=await r.json();if(j.error)throw Error(j.error);
    if(j.result)db={...db,...JSON.parse(j.result)};ready=true}catch(e){console.log('Database belum siap:',e.message);await new Promise(x=>setTimeout(x,5000))}}
  Object.values(db.bots).forEach(b=>b.on&&run(b));console.log('Bot aktif:',Object.values(db.bots).filter(b=>b.on).length);
})();
if(E.RENDER_EXTERNAL_URL)setInterval(()=>fetch(E.RENDER_EXTERNAL_URL+'/health').catch(()=>{}),10*60*1000); // bantu cegah tidur

/* ---------- API ---------- */
const app=express();app.use(express.json());app.get('/health',(q,r)=>r.send('ok'));app.use('/api',(q,r,n)=>ready?n():r.status(503).json({error:'Server sedang menyiapkan data, coba lagi sebentar'}));app.use(['/api/register','/api/login','/api/forgot'],(q,r,n)=>String(q.body.email||'').toLowerCase().trim()===ADMIN?r.status(403).json({error:'Email admin wajib login dengan Google'}):n());app.use(express.static(path.join(__dirname,'public')));
const sign=u=>jwt.sign({id:u.id},SECRET,{expiresIn:'30d'});
function who(req,res,next){
  const t=(req.headers.authorization||'').replace('Bearer ','');
  try{const {id}=jwt.verify(t,SECRET);const u=db.users[id];if(u){if(u.banned)return res.status(403).json({error:'Akun diblokir admin'});req.user=u;req.owner='u:'+id;req.kind=planOf(u);return next()}}catch{}
  res.status(401).json({error:'Login dulu dengan Google atau email'})}
async function captcha(req,res,next){
  if(!E.RECAPTCHA_SECRET)return next();
  try{const r=await fetch('https://www.google.com/recaptcha/api/siteverify',{method:'POST',body:new URLSearchParams({secret:E.RECAPTCHA_SECRET,response:req.body.captcha||''})}),j=await r.json();
    if(j.success&&(E.RECAPTCHA_VERSION!=='v3'||j.score>=0.5))return next()}catch{}
  res.status(400).json({error:'Captcha gagal, coba lagi'})}
app.get('/api/config',(q,r)=>r.json({googleClientId:GID,recaptcha:E.RECAPTCHA_SITE_KEY?{key:E.RECAPTCHA_SITE_KEY,version:E.RECAPTCHA_VERSION||'v2'}:null}));
app.post('/api/register',captcha,(q,r)=>{
  const email=String(q.body.email||'').toLowerCase().trim(),pw=String(q.body.password||'');
  if(!/^\S+@\S+\.\S+$/.test(email)||pw.length<6)return r.status(400).json({error:'Email tidak valid / password min. 6 karakter'});
  if(Object.values(db.users).find(u=>u.email===email))return r.status(400).json({error:'Email sudah terdaftar'});
  const u={id:crypto.randomUUID(),email,hash:bcrypt.hashSync(pw,10)};db.users[u.id]=u;save();r.json({token:sign(u),email})});
app.post('/api/login',captcha,(q,r)=>{
  const email=String(q.body.email||'').toLowerCase().trim(),u=Object.values(db.users).find(x=>x.email===email);
  if(!u||!u.hash||!bcrypt.compareSync(String(q.body.password||''),u.hash))return r.status(400).json({error:'Email atau password salah'});
  r.json({token:sign(u),email})});
app.post('/api/google',async(q,r)=>{
  try{const t=await gclient.verifyIdToken({idToken:q.body.credential,audience:GID}),p=t.getPayload();if(!p.email_verified)throw 0;const email=p.email.toLowerCase();
    let u=Object.values(db.users).find(x=>x.email===email);if(!u){u={id:crypto.randomUUID(),email};db.users[u.id]=u}u.google=true;if(email===ADMIN)delete u.hash;save();
    r.json({token:sign(u),email})}catch{r.status(400).json({error:'Login Google gagal'})}});
app.post('/api/forgot',captcha,async(q,r)=>{
  const email=String(q.body.email||'').toLowerCase().trim(),u=Object.values(db.users).find(x=>x.email===email);
  if(u){const tok=crypto.randomBytes(24).toString('hex');db.resets[tok]={id:u.id,exp:Date.now()+36e5};save();
    if(!mailer)return r.status(500).json({error:'Gmail server belum diatur (GMAIL_USER / GMAIL_APP_PASSWORD)'});
    try{await mailer.sendMail({from:`AFK Bot <${E.GMAIL_USER}>`,to:email,subject:'Reset password AFK Bot',
      html:`<p>Klik untuk membuat password baru (berlaku 1 jam):</p><p><a href="${BASE}/?reset=${tok}">Reset password</a></p><p>Abaikan email ini jika bukan kamu.</p>`})}
    catch(e){return r.status(500).json({error:'Gagal kirim email: '+e.message})}}
  r.json({ok:true})});
app.post('/api/reset',(q,r)=>{
  const x=db.resets[q.body.token],pw=String(q.body.password||'');
  if(!x||x.exp<Date.now()||pw.length<6||db.users[x.id]?.email===ADMIN)return r.status(400).json({error:'Link kadaluarsa / password terlalu pendek'});
  db.users[x.id].hash=bcrypt.hashSync(pw,10);delete db.resets[q.body.token];save();r.json({ok:true})});

const view=b=>({id:b.id,username:b.username,host:b.host,port:b.port,type:b.type,on:b.on,status:rts[b.id]?.status||'stopped',logs:(rts[b.id]?.logs||[]).slice(-40)});
const mine=(q,r,n)=>{const b=db.bots[q.params.id];if(!b||b.owner!==q.owner)return r.status(404).json({error:'Bot tidak ditemukan'});q.bot=b;n()};
app.get('/api/me',who,(q,r)=>r.json({plan:q.kind,limit:LIMIT[q.kind],admin:isAdmin(q.user),premiumUntil:q.user.premiumUntil||0,
  pending:Object.values(db.payments).some(p=>p.userId===q.owner.slice(2)&&p.status==='pending'),
  pay:{price:E.PREMIUM_PRICE||'Rp 25.000 / 30 hari',info:E.PAY_INFO||'Hubungi admin untuk cara pembayaran.'}}));
app.get('/api/bots',who,(q,r)=>r.json(Object.values(db.bots).filter(b=>b.owner===q.owner).map(view)));
app.post('/api/bots',who,(q,r)=>{
  const {username,host,type}=q.body,port=+q.body.port||(type==='bedrock'?19132:25565);
  if(!/^[\w .]{3,16}$/.test(username||'')||!host||!['java','bedrock','paper'].includes(type))return r.status(400).json({error:'Data belum lengkap'});
  if(Object.values(db.bots).filter(b=>b.owner===q.owner).length>=LIMIT[q.kind])return r.status(403).json({error:q.kind==='free'?'Paket Gratis hanya 1 bot. Upgrade ke Premium untuk lebih banyak.':'Batas bot tercapai'});
  const b={id:crypto.randomUUID(),owner:q.owner,username,host:String(host).trim(),port,type,on:true};db.bots[b.id]=b;save();run(b);r.json(view(b))});
app.post('/api/bots/:id/start',who,mine,(q,r)=>{q.bot.on=true;save();stop(q.bot.id);run(q.bot);r.json(view(q.bot))});
app.post('/api/bots/:id/stop',who,mine,(q,r)=>{q.bot.on=false;save();stop(q.bot.id);r.json(view(q.bot))});
app.post('/api/bots/:id/say',who,mine,(q,r)=>{const s=rts[q.bot.id]?.send;if(!s)return r.status(400).json({error:'Bot belum online'});
  try{s(String(q.body.text||'').slice(0,200));rts[q.bot.id].logs.push('➡ '+q.body.text);r.json({ok:true})}catch(e){r.status(400).json({error:e.message})}});
app.delete('/api/bots/:id',who,mine,(q,r)=>{stop(q.bot.id);delete db.bots[q.bot.id];delete rts[q.bot.id];save();r.json({ok:true})});
/* ---------- ADMIN & PEMBAYARAN ---------- */
const adm=(q,r,n)=>who(q,r,()=>isAdmin(q.user)?n():r.status(403).json({error:'Khusus admin'}));
const em=o=>db.users[o.slice(2)]?.email||o;
app.get('/api/admin/overview',adm,(q,r)=>r.json({
  users:Object.values(db.users).map(u=>({id:u.id,email:u.email,plan:planOf(u),until:u.premiumUntil||0,banned:!!u.banned,admin:isAdmin(u),bots:Object.values(db.bots).filter(b=>b.owner==='u:'+u.id).length})),
  bots:Object.values(db.bots).map(b=>({...view(b),logs:undefined,owner:em(b.owner)})),
  payments:Object.values(db.payments).sort((a,b)=>b.ts-a.ts).slice(0,50)}));
app.post('/api/admin/users/:id/premium',adm,(q,r)=>{const u=db.users[q.params.id];if(!u)return r.status(404).json({error:'User tidak ada'});
  const d=+q.body.days||0;u.premiumUntil=d>0?Math.max(Date.now(),u.premiumUntil||0)+d*864e5:0;if(d<=0)delete u.plan;save();r.json({ok:true})});
app.post('/api/admin/users/:id/ban',adm,(q,r)=>{const u=db.users[q.params.id];if(!u||isAdmin(u))return r.status(400).json({error:'Tidak bisa diblokir'});
  u.banned=!!q.body.banned;if(u.banned)Object.values(db.bots).filter(b=>b.owner==='u:'+u.id).forEach(b=>{b.on=false;stop(b.id)});save();r.json({ok:true})});
app.post('/api/admin/bots/:id/:a',adm,(q,r)=>{const b=db.bots[q.params.id];if(!b)return r.status(404).json({error:'Bot tidak ada'});
  if(q.params.a==='delete'){stop(b.id);delete db.bots[b.id];delete rts[b.id]}else if(q.params.a==='stop'){b.on=false;stop(b.id)}else{b.on=true;stop(b.id);run(b)}save();r.json({ok:true})});
app.post('/api/admin/shutdown-all',adm,(q,r)=>{Object.values(db.bots).forEach(b=>{b.on=false;stop(b.id)});save();r.json({ok:true})});
app.post('/api/admin/payments/:id/:a',adm,(q,r)=>{const p=db.payments[q.params.id];if(!p||p.status!=='pending')return r.status(400).json({error:'Sudah diproses'});
  if(q.params.a==='approve'){const u=db.users[p.userId];if(u)u.premiumUntil=Math.max(Date.now(),u.premiumUntil||0)+30*864e5;p.status='approved'}else p.status='rejected';save();r.json({ok:true})});
app.post('/api/pay',who,(q,r)=>{const uid=q.owner.slice(2);
  if(Object.values(db.payments).some(p=>p.userId===uid&&p.status==='pending'))return r.status(400).json({error:'Pembayaran sebelumnya masih dicek admin'});
  const id=crypto.randomUUID();db.payments[id]={id,userId:uid,email:q.user.email,note:String(q.body.note||'').slice(0,200),status:'pending',ts:Date.now()};save();r.json({ok:true})});
app.listen(PORT,()=>console.log('AFK Bot jalan di '+BASE));
