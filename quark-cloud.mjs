import{randomUUID}from'node:crypto';
import{probeCloudStream}from'./cloud-codec-probe.mjs';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const safeURL=raw=>{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port||!['quark.cn','uc.cn','aliyuncs.com'].some(d=>u.hostname===d||u.hostname.endsWith('.'+d)))throw Error('夸克播放地址不在已支持的 CDN 域名范围');return u.href};
const cookieHost=url=>new URL(url).hostname.endsWith('.quark.cn');
const num=v=>Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null;
const logical=raw=>{const u=new URL(raw);for(const k of [...u.searchParams.keys()])if(/^(auth_key|sign|signature|token|expires?|x-oss-.*|ossaccesskeyid|x-amz-.*)$/i.test(k))u.searchParams.delete(k);return u.href};

// Cancellation is normal when a player changes ranges or seeks. Never close a cancelled controller.
export function relayCloudBody(response,{signal,stats={},idleMs=20000}={}){
 const reader=response.body.getReader();let terminal=false,timer,controllerRef;
 const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort)};
 function finish(kind,error){if(terminal)return;terminal=true;cleanup();if(kind==='cancel'||kind==='abort'){stats.cancelled=(stats.cancelled||0)+1;reader.cancel().catch(()=>{});if(kind==='abort')try{controllerRef.error(error)}catch{}return}if(error){stats.lastError=error.message;stats.streamErrors=(stats.streamErrors||0)+1;reader.cancel().catch(()=>{});controllerRef.error(error)}else{stats.lastError=null;controllerRef.close()}}
 const abort=()=>finish('abort',new DOMException('Playback request cancelled','AbortError'));
 return new ReadableStream({start(controller){controllerRef=controller;if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true})},async pull(controller){if(terminal)return;try{const part=await Promise.race([reader.read(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('夸克播放分段超过 20 秒未收到数据')),idleMs)})]);clearTimeout(timer);if(terminal)return;if(part.done){finish('done');return}stats.proxyBytes=(stats.proxyBytes||0)+part.value.byteLength;controller.enqueue(part.value)}catch(e){if(terminal)return;if(signal?.aborted)abort();else finish('error',e)}finally{clearTimeout(timer)}},cancel(){finish('cancel')}});
}

// Cloud variants are requested with the host's in-memory login. No drive Cookie is returned.
export function createQuarkCloud({upstream,fetcher=fetch,probe=probeCloudStream}){
 const catalogs=new Map(),sessions=new Map();let epoch=0;
 async function catalog(fid){
  const started=epoch;let d;
  try{d=await upstream('file/v2/play/project',{}, {fid,resolutions:'low,normal,high,super,2k,4k',supports:'m3u8,fmp4_av,dolby_vision'})}
  catch(e){if(!/HTTP (400|404)/.test(e.message))throw e;d=await upstream('file/v2/play',{}, {fid})}
  if(epoch!==started)throw Error('请先重新连接夸克账号');
  const variants=(d.data?.video_list||[]).map(v=>{const i=v.video_info||{},a=i.audio||{};let url=null;try{if(i.url)url=safeURL(i.url)}catch{}return{id:randomUUID(),resolution:String(v.resolution||i.resolution||'未知').slice(0,40),width:num(i.width),height:num(i.height),bitrate:num(i.bitrate),codec:String(i.codec||'未报告').slice(0,60),fps:num(i.fps),audioCodec:String(a.codec||'未报告').slice(0,60),channels:num(a.channels),audioBitrate:num(a.bitrate),duration:num(i.duration),format:String(i.format||i.hls_type||'未报告').slice(0,60),ready:!!url&&i.finish!==false&&i.success!==false,url,auth:d.requestAuth}});
  if(!variants.length)throw Error('夸克没有返回可用播放档位；请先在夸克客户端打开此视频后重试');
  variants.sort((a,b)=>(b.height||0)-(a.height||0)||(b.bitrate||0)-(a.bitrate||0));
  return{fid,variants};
 }
 const clean=v=>{const{url,auth,...info}=v;return info};
 async function open(s,raw,{method='GET',range,signal}={}){
  let url=safeURL(raw);let usedCookie=false;
  for(let redirects=0;redirects<5;redirects++){
   const headers={'User-Agent':s.auth?.ua||'Mozilla/5.0',Referer:'https://pan.quark.cn/','Accept-Encoding':'identity',...(range?{Range:range}:{})};
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);const options={method,headers,redirect:'manual',signal:signal?AbortSignal.any([signal,controller.signal]):controller.signal};
   let r;try{r=await fetcher(url,options)}finally{clearTimeout(timer)};
   // Most signed cloud-play URLs work without the drive login, enabling direct device → CDN.
   if([401,403,412].includes(r.status)&&cookieHost(url)&&s.auth?.cookie){await r.body?.cancel();headers.Cookie=s.auth.cookie;usedCookie=true;const retryTimer=setTimeout(()=>controller.abort(),20000);try{r=await fetcher(url,options)}finally{clearTimeout(retryTimer)}}
   if([301,302,303,307,308].includes(r.status)){const location=r.headers.get('location');await r.body?.cancel();if(!location)throw Error('夸克播放重定向缺少地址');url=safeURL(new URL(location,url).href);continue}
   return{response:r,url,usedCookie};
  }
  throw Error('夸克播放重定向次数过多');
 }
 async function text(response){const reader=response.body?.getReader();if(!reader)return'';let size=0;const chunks=[];try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>2*1024**2)throw Error('夸克播放列表超过大小限制');chunks.push(Buffer.from(r.value))}}finally{await reader.cancel().catch(()=>{})}return Buffer.concat(chunks).toString('utf8')}
 function addAsset(s,url,parent,playlist=false){url=safeURL(url);const key=logical(url);let a=s.byURL.get(key);if(a){a.url=url;if(playlist)a.playlist=true;return a}if(s.assets.size>=20000)throw Error('夸克播放列表分段数量超过限制');a={id:randomUUID(),url,parent,playlist};s.assets.set(a.id,a);s.byURL.set(key,a);return a}
 const assetPath=(s,a)=>'/quark/cloud/'+s.id+'/a/'+a.id;
 function rewrite(s,a,body,base,proxy=false){
  if(!body.trimStart().startsWith('#EXTM3U'))throw Error('夸克返回的不是 HLS 播放列表');
  if(/#EXT-X-(?:KEY|SESSION-KEY):.*(?:METHOD=SAMPLE-AES|KEYFORMAT="(?!identity))/i.test(body))throw Error('夸克返回受 DRM 保护的播放流，此入口不处理其授权');
  return body.split(/\r?\n/).map(line=>{
   if(!line.trim())return line;
   if(line.startsWith('#'))return line.replace(/URI="([^"]+)"/g,(_,uri)=>{const asset=addAsset(s,new URL(uri,base).href,a.id,/\.m3u8(?:[?#]|$)/i.test(uri)||/^#EXT-X-MEDIA:/.test(line));return'URI="'+assetPath(s,asset)+(proxy?'?proxy=1':'')+'"'});
   return assetPath(s,addAsset(s,new URL(line.trim(),base).href,a.id,/\.m3u8(?:[?#]|$)/i.test(line)))+(proxy?'?proxy=1':'');
  }).join('\n');
 }
 async function refresh(s,a){
  if(!s.refreshing)s.refreshing=(async()=>{const next=await catalog(s.fid);if(s.epoch!==epoch)throw Error('请先重新连接夸克账号');const v=next.variants.find(v=>v.ready&&v.resolution===s.info.resolution&&v.width===s.info.width&&v.height===s.info.height&&v.codec===s.info.codec);if(!v)throw Error('夸克原先选择的档位已不可用，请重新选择；未自动降低画质');s.root.url=v.url;s.auth=v.auth;s.expires=Date.now()+240000})().finally(()=>s.refreshing=null);
  await s.refreshing;
  const chain=[];let p=a.parent;while(p&&chain.length<12){const parent=s.assets.get(p);if(!parent)break;chain.unshift(parent);p=parent.parent}
  for(const parent of chain){const result=await open(s,parent.url);if(!result.response.ok){await result.response.body?.cancel();throw Error('夸克播放列表刷新失败')}rewrite(s,parent,await text(result.response),result.url)}
 }
 return{
  clear(){epoch++;catalogs.clear();for(const s of sessions.values())s.probeChild?.kill();sessions.clear()},
  ownsCatalog(id){return catalogs.get(id)?.epoch===epoch},
  async list(fid){const data=await catalog(fid),id=randomUUID();if(catalogs.size>=50)catalogs.delete(catalogs.keys().next().value);catalogs.set(id,{...data,epoch,created:Date.now()});return{catalog:id,variants:data.variants.map(clean),note:'接口返回的云端播放版本；4K 分辨率不代表原盘码流、HDR 或原音轨相同。未自动选择较低档位。'}},
  async select({catalog:catalogID,variant,direct=true}){
   const c=catalogs.get(catalogID);if(!c||c.epoch!==epoch||Date.now()-c.created>600000)throw Error('夸克档位列表已过期，请重新检测');const v=c.variants.find(v=>v.id===variant&&v.ready);if(!v)throw Error('夸克所选播放档位尚未准备好或无法读取');
   const s={id:randomUUID(),fid:c.fid,epoch,auth:v.auth,info:clean(v),assets:new Map(),byURL:new Map(),expires:Date.now()+240000,direct:!!direct,stats:{requests:0,redirects:0,proxyRequests:0,lastStatus:null,lastError:null}};
   s.root=addAsset(s,v.url,null,true);const result=await open(s,v.url);const r=result.response;
   if(!r.ok){await r.body?.cancel();throw Error('夸克播放流请求失败（HTTP '+r.status+'）')}
   const reader=r.body?.getReader();let first=new Uint8Array();if(reader){try{const item=await reader.read();first=item.value||first}finally{await reader.cancel().catch(()=>{})}}
   const isHLS=Buffer.from(first.subarray(0,1024)).toString('utf8').trimStart().startsWith('#EXTM3U');
   if(!isHLS&&!/video\/mp4|octet-stream/i.test(r.headers.get('content-type')||'')&&Buffer.from(first.subarray(0,64)).indexOf('ftyp')<0)throw Error('夸克返回的播放格式尚未支持，未切换房间片源');
   s.isHLS=isHLS;s.root.playlist=isHLS;
   if(isHLS){const check=await open(s,s.root.url);if(!check.response.ok){await check.response.body?.cancel();throw Error('夸克播放列表读取失败')}rewrite(s,s.root,await text(check.response),check.url)}
   s.source='/quark/cloud/'+s.id+(isHLS?'/index.m3u8':'/video.mp4');if(sessions.size>=20){const first=sessions.keys().next().value;sessions.get(first)?.probeChild?.kill();sessions.delete(first)}sessions.set(s.id,s);
   if(probe)probe(s);
   return{source:s.source,info:s.info,transport:s.direct?'CDN 直连优先；需登录的资源由房主代理':'房主代理',name:'夸克云播放 · '+(v.width&&v.height?v.width+' × '+v.height:v.resolution)};
  },
  details(id){const s=sessions.get(id);return s&&s.epoch===epoch?{info:s.info,verified:s.verified,transport:s.direct?'CDN 直连优先（部分浏览器或资源使用代理）':'房主代理',stats:s.stats,source:s.source}:null},
  async media(req){const u=new URL(req.url),m=u.pathname.match(/^\/quark\/cloud\/([a-f0-9-]{36})\/(index\.m3u8|video\.mp4|a\/([a-f0-9-]{36}))$/);if(!m)return null;if(!['GET','HEAD'].includes(req.method))return json({error:'不支持的操作'},405);
   const s=sessions.get(m[1]);if(!s||s.epoch!==epoch)return json({error:'夸克云片源已失效，请房主重新选择'},404);
   const a=m[3]?s.assets.get(m[3]):s.root;if(!a||(!m[3]&&m[2]!== (s.isHLS?'index.m3u8':'video.mp4')))return json({error:'夸克播放资源不存在'},404);
   s.stats.requests++;
   try{
    if(Date.now()>s.expires)await refresh(s,a);
    const range=req.headers.get('range');let result=await open(s,a.url,{method:a.playlist?'GET':req.method,range:a.playlist?null:range,signal:req.signal});
    if([401,403,412].includes(result.response.status)){await result.response.body?.cancel();await refresh(s,a);result=await open(s,a.url,{method:a.playlist?'GET':req.method,range:a.playlist?null:range,signal:req.signal})}
    let{response:r,url,usedCookie}=result;s.stats.lastStatus=r.status;
    if(!r.ok){await r.body?.cancel();throw Error('夸克播放资源请求失败（HTTP '+r.status+'）')}
    const type=r.headers.get('content-type')||'';
    if(a.playlist||/mpegurl/i.test(type)){
     a.playlist=true;const body=rewrite(s,a,await text(r),url,u.searchParams.get('proxy')==='1');s.stats.proxyRequests++;return new Response(req.method==='HEAD'?null:body,{headers:{'Content-Type':'application/vnd.apple.mpegurl','Cache-Control':'private, no-store'}});
    }
    if(/text\/html|application\/json/i.test(type)){await r.body?.cancel();throw Error('夸克返回了非视频资源')}
    // Only redirect resources that actually returned data without a drive Cookie.
    if(s.direct&&!usedCookie&&u.searchParams.get('proxy')!=='1'){await r.body?.cancel();const probe=await fetcher(url,{method:'GET',headers:{Range:'bytes=0-0'},redirect:'manual',signal:AbortSignal.timeout(15000)});const directOK=probe.ok;await probe.body?.cancel();if(!directOK){result=await open(s,url,{method:req.method,range,signal:req.signal});r=result.response;if(!r.ok){await r.body?.cancel();throw Error('夸克播放分段代理重试失败')}}else{s.stats.redirects++;return new Response(null,{status:307,headers:{Location:url,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}})}}
    s.stats.proxyRequests++;s.stats.lastError=null;const headers=new Headers({'Cache-Control':'private, no-store'});for(const h of['content-type','content-length','content-range','accept-ranges'])if(r.headers.has(h))headers.set(h,r.headers.get(h));if(req.method==='HEAD')return new Response(null,{status:r.status,headers});return new Response(relayCloudBody(r,{signal:req.signal,stats:s.stats}),{status:r.status,headers});
   }catch(e){if(req.signal.aborted)return new Response(null,{status:499});s.stats.lastError=e.message;return json({error:e.message.startsWith('夸克')?e.message:'夸克播放请求失败，请重新检测档位或改用代理方式'},502)}
  }
 };
}
