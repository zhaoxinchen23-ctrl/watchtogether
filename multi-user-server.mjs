import http from 'node:http';
import {Readable} from 'node:stream';
import {randomUUID,randomBytes,randomInt} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {createPublicGateway} from './public-gateway.mjs';
import {createTenantBackend,clientHTML} from './netlify-backend.mjs';
import {createAccountService} from './account-service.mjs';
import {accountPage,accountBanner} from './account-pages.mjs';

const rootSource=source=>/^\/(?:quark\/cloud|quark\/media|local\/media|mobile\/media)\/[a-f0-9-]{36}/.exec(source)?.[0]||null;
const uuid=/^[a-f0-9-]{36}$/;
export function createMultiUserApp({site,store,fetcher=fetch,maxTenants=12,clock=Date.now}={}){
 if(!site||!store)throw Error('Site origin and persistent account store are required');
 site=new URL(site).origin;
 const auth=createAccountService({store,clock}),tenants=new Map(),pending=new Map(),rooms=new Map(),codes=new Map(),mediaOwners=new Map(),authRates=new Map();
 let totalAuth=0,authWindow=0;
 const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))};
 const html=(res,text,status=200)=>{res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Permissions-Policy':'microphone=(self)','Referrer-Policy':'same-origin'});res.end(text)};
 async function readBody(req,limit=32768){const chunks=[];let n=0;for await(const chunk of req){n+=chunk.length;if(n>limit)throw Object.assign(Error('请求内容过大'),{status:413});chunks.push(chunk)}return Buffer.concat(chunks)}
 async function removeTenant(id){const t=tenants.get(id);if(!t)return;tenants.delete(id);for(const[k,v]of rooms)if(v===id)rooms.delete(k);for(const[k,v]of codes)if(v.owner===id)codes.delete(k);for(const[k,v]of mediaOwners)if(v===id)mediaOwners.delete(k);await t.backend.clearQuark();t.gateway.closeAllConnections();t.gateway.close();await t.backend.close();const target=resolve(t.root);if(dirname(target)!==resolve(tmpdir())||!basename(target).startsWith('wt-account-'))throw Error('Invalid temporary directory');rmSync(target,{recursive:true,force:true});}
 async function getTenant(user){if(tenants.has(user.id)){const t=tenants.get(user.id);t.used=clock();return t}if(pending.has(user.id))return pending.get(user.id);
  const creation=(async()=>{for(const[id,t]of tenants)if(t.used<clock()-3600000)await removeTenant(id);if(tenants.size+pending.size>=maxTenants)throw Object.assign(Error('当前同时放映的房主较多，请稍后重试'),{status:503});
   const root=mkdtempSync(join(tmpdir(),'wt-account-'));
   const backend=createTenantBackend({port:0,fetcher,runtimeRoot:root});await new Promise((ok,bad)=>{backend.server.once('error',bad);backend.server.listen(0,'127.0.0.1',ok)});const backendPort=backend.server.address().port;backend.setPort(backendPort);
   const upstream='http://127.0.0.1:'+backendPort;
   const gateway=createPublicGateway({upstream,getStatus:()=>({url:site,connected:true}),stopToken:randomBytes(32).toString('hex')});await new Promise((ok,bad)=>{gateway.once('error',bad);gateway.listen(0,'127.0.0.1',ok)});
   const t={backend,gateway,upstream,publicUpstream:'http://127.0.0.1:'+gateway.address().port,root,used:clock(),owner:user.id,memberId:randomUUID()};tenants.set(user.id,t);return t;
  })();pending.set(user.id,creation);try{return await creation}finally{pending.delete(user.id)}
 }
 function targetByOwner(id){const t=tenants.get(id);if(t)t.used=clock();return t}
 function render(user,own){let page=clientHTML.replace('</header>','</header>'+accountBanner(user));if(user){page=page.replace('<meta charset="utf-8">','<meta charset="utf-8"><meta name="wt-local-key" content="'+own.backend.key+'"><meta name="wt-account-id" content="'+user.id+'"><meta name="wt-member-id" content="'+own.memberId+'">')}else page=page.replace('</style>','#create{display:none!important}</style>');return page;}
 const app=http.createServer(async(req,res)=>{
  try{
   res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');
   const url=new URL(req.url,site),path=url.pathname;
   if(url.origin!==site)return send(res,403,{error:'无效站点'});
   if(req.headers.origin&&req.headers.origin!==site)return send(res,403,{error:'Origin denied'});
   if(!['GET','HEAD'].includes(req.method)&&req.headers.origin!==site)return send(res,403,{error:'请从本站页面提交请求'});
   if(['/__host/login','/__host/logout'].includes(path)){res.writeHead(303,{Location:'/account/login'});return res.end()}
   if(path==='/account/login'||path==='/account/register'){
    const mode=path.endsWith('register')?'register':'login';if(req.method==='GET')return html(res,accountPage(mode));if(req.method!=='POST')return send(res,405,{error:'不支持的操作'});
    if(!String(req.headers['content-type']).startsWith('application/x-www-form-urlencoded'))return send(res,415,{error:'表单格式不正确'});
    const now=clock();if(now>authWindow){authWindow=now+60000;totalAuth=0;authRates.clear()}if(++totalAuth>60)return send(res,429,{error:'登录请求较多，请稍后重试'});
    const ip=String(req.headers['x-nf-client-connection-ip']||req.socket.remoteAddress||'unknown').slice(0,80),rate=(authRates.get(ip)||0)+1;authRates.set(ip,rate);if(rate>20)return send(res,429,{error:'尝试过于频繁，请一分钟后重试'});
    const form=new URLSearchParams((await readBody(req,4096)).toString());
    try{if(mode==='register')await auth.register(form.get('username'),form.get('password'));const result=await auth.login(form.get('username'),form.get('password'));res.writeHead(303,{Location:'/', 'Set-Cookie':[result.cookie,'WT-Member=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0']});return res.end()}catch(e){if(e.status)return html(res,accountPage(mode,e.message),e.status);throw e}
   }
   if(path==='/assets/hls.min.js'){
    // Static player is already embedded by the build; no account or room data involved.
    const t=tenants.values().next().value;if(t){const r=await fetch(t.upstream+path);res.writeHead(r.status,{'Content-Type':'application/javascript'});return res.end(Buffer.from(await r.arrayBuffer()))}
    return send(res,404,{error:'请先加入房间'});
   }
   const user=await auth.resolve(req);
   if(path==='/account/me')return send(res,200,{user});
   if(path==='/account/logout'&&req.method==='POST'){
    const cookie=await auth.logout(req);if(user){const t=tenants.get(user.id);if(t){await t.backend.clearQuark();for(const[k,v]of mediaOwners)if(v===user.id)mediaOwners.delete(k)}}
    res.writeHead(303,{Location:'/', 'Set-Cookie':[cookie,'WT-Member=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0']});return res.end();
   }
   if(path==='/'&&req.method==='GET'){const own=user?await getTenant(user):null;return html(res,render(user,own))}
   if(path==='/local/public-info'&&req.method==='GET'){if(!user)return send(res,401,{error:'请先登录'});const own=await getTenant(user);if(req.headers['x-wt-local']!==own.backend.key)return send(res,403,{error:'无效管理会话'});return send(res,200,{url:site,connected:true})}
   let target,privileged=false,body,parsed;
   const localApi=path.startsWith('/local/')||path.startsWith('/quark/');
   const sourceRoot=rootSource(path);
   if(localApi&&!sourceRoot){
    if(!user)return send(res,401,{error:'请先注册或登录自己的账号'});target=await getTenant(user);privileged=true;
    if(req.headers['x-wt-local']!==target.backend.key)return send(res,403,{error:'无效管理会话，请刷新页面'});
    if(path.startsWith('/local/mobile-remux'))return send(res,503,{error:'托管版暂不提供 FFmpeg 处理，请选择夸克云播放档位'});
   }else if(sourceRoot){
    target=targetByOwner(mediaOwners.get(sourceRoot));if(!target)return send(res,404,{error:'片源已失效，请让房主重新导入'});privileged=user?.id===target.owner;
   }else if(path==='/api/rooms'&&req.method==='POST'){
    if(!user)return send(res,401,{error:'请先注册或登录，再创建房间'});target=await getTenant(user);privileged=true;
    if(target.backend.sqlite.prepare('SELECT COUNT(*) AS n FROM rooms').get().n>=10)return send(res,429,{error:'当前账号的房间数量已达上限，请稍后重试'});
   }else if(path==='/api/rooms/resolve'&&req.method==='POST'){
    body=await readBody(req);try{parsed=JSON.parse(body)}catch{return send(res,400,{error:'无效请求'})}const entry=codes.get(String(parsed.code||''));if(!entry||entry.expires<clock())return send(res,404,{error:'邀请码不存在或已过期'});target=targetByOwner(entry.owner);
   }else if(path==='/api/media-diagnostics'&&req.method==='GET'){
    target=targetByOwner(mediaOwners.get(rootSource(url.searchParams.get('source')||'')));
   }else{const room=/^\/api\/rooms\/([a-f0-9]{32})(?:\/(join|control|events))?$/.exec(path);if(room){target=targetByOwner(rooms.get(room[1]));privileged=user?.id===target?.owner;if(room[2]==='control'&&!privileged)return send(res,403,{error:'只有该房间所属账号可以控制播放'})}}
   if(!target)return send(res,404,{error:'房间不存在或服务已重启，请重新建房'});
   if(req.method==='POST'&&path!=='/local/upload'&&!body){body=await readBody(req);try{parsed=JSON.parse(body)}catch{return send(res,400,{error:'无效 JSON'})}}
   if(path.endsWith('/control')&&parsed?.source){let source=String(parsed.source);if(source.startsWith(site+'/'))source=source.slice(site.length);const root=rootSource(source);if(root&&mediaOwners.get(root)!==target.owner)return send(res,403,{error:'不能使用其他账号的私有片源'})}
   if(path==='/local/upload'){const size=Number(req.headers['content-length']);if(!Number.isSafeInteger(size)||size<1||size>256*1024*1024)return send(res,413,{error:'托管试运行上传限 256MB，请优先使用夸克云播放'});body=Readable.toWeb(req)}
   const headers={host:privileged?new URL(target.upstream).host:'watchtogether.public'};for(const h of ['content-type','content-length','x-member','range','cookie'])if(req.headers[h])headers[h]=req.headers[h];
   if(privileged&&path.startsWith('/api/'))headers['x-member']=target.memberId;
   if(req.headers.origin)headers.origin=privileged?target.upstream:site;
   if(privileged&&req.headers['x-wt-local'])headers['x-wt-local']=req.headers['x-wt-local'];
   if(!body)delete headers['content-length'];
   const abort=new AbortController();res.on('close',()=>abort.abort());
   const response=await fetch((privileged?target.upstream:target.publicUpstream)+path+url.search,{method:req.method,headers,body:body||undefined,duplex:'half',redirect:'manual',signal:abort.signal});
   const out={};for(const h of ['content-type','content-length','content-range','accept-ranges','location','permissions-policy','referrer-policy'])if(response.headers.has(h))out[h]=response.headers.get(h);const cookies=response.headers.getSetCookie();if(cookies.length)out['set-cookie']=cookies;
   if(response.headers.get('content-type')?.includes('application/json')){
    const data=await response.json();delete out['content-length'];
    if(response.ok&&path==='/api/rooms'&&req.method==='POST'){
     let code=data.code;for(let i=0;codes.has(code)&&i<20;i++)code=String(randomInt(100000,1000000));if(codes.has(code))return send(res,503,{error:'邀请码繁忙，请稍后重试'});
     if(code!==data.code)target.backend.sqlite.prepare('UPDATE room_invites SET code=? WHERE room=?').run(code,data.id);
     rooms.set(data.id,target.owner);codes.set(code,{owner:target.owner,expires:clock()+86400000});data.code=code;
    }
    if(response.ok&&data.source&&privileged){const root=rootSource(data.source);if(root)mediaOwners.set(root,target.owner)}
    res.writeHead(response.status,out);return res.end(JSON.stringify(data));
   }
   res.writeHead(response.status,out);if(!response.body||req.method==='HEAD')return res.end();const stream=Readable.fromWeb(response.body);res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);
  }catch(e){if(res.destroyed)return;if(!res.headersSent)return send(res,e.status||503,{error:e.status?e.message:'服务暂时不可用，请稍后重试'});res.destroy()}
 });
 return {server:app,async close(){app.closeAllConnections();await new Promise(ok=>app.close(ok));for(const id of [...tenants.keys()])await removeTenant(id)},auth};
}
