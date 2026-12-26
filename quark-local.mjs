import{statSync}from'node:fs';
import {createSharedRangeFetch} from './shared-range-fetch.mjs';
import {createQuarkCloud} from './quark-cloud.mjs';
import {randomUUID} from 'node:crypto';
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PC_UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.56 Chrome/100.0.4896.160 Electron/18.3.5.12-a038f7b798 Safari/537.36 Channel/pckk_other_ch';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export function createQuarkLocal({key,fetcher=fetch,idleTimeoutMs=20000,chunkSize=8*1024*1024,probeCloudMedia=fetcher===fetch,sharedCacheBytes=64*1024*1024,hotReload=true}){
 let cookie='',generation=0;const media=new Map(),sharedMedia=createSharedRangeFetch(fetcher,{idleMs:idleTimeoutMs,maxBytes:sharedCacheBytes});
 async function upstream(path,params={},body,ua=UA){
  if(!cookie)throw Error('请先连接夸克账号');
  const url=new URL('https://drive-pc.quark.cn/1/clouddrive/'+path);for(const[k,v]of Object.entries({pr:'ucpro',fr:'pc',uc_param_str:'',...params}))url.searchParams.set(k,String(v));
  const requestCookie=cookie;
  const r=await fetcher(url,{method:body?'POST':'GET',redirect:'error',headers:{Cookie:requestCookie,'User-Agent':ua,Referer:'https://pan.quark.cn/',Origin:'https://pan.quark.cn','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
  for(const line of r.headers.getSetCookie?.()||[]){const pair=line.split(';')[0],name=pair.split('=')[0];if(/^[\w-]+$/.test(name)){cookie=cookie.split(/;\s*/).filter(x=>x&&!x.startsWith(name+'=')).concat(pair).join('; ')}}
  let d;try{d=await r.json()}catch{throw Error('夸克接口请求失败（HTTP '+r.status+'；未返回 JSON），请确认网盘网页版能正常读取文件列表')}
  if(Number(d.code)===23018&&path==='file/download'&&ua===UA)return upstream(path,params,body,PC_UA);
  if(Number(d.code)===23018&&path!=='file/download')throw Error('夸克云播放请求未被接受（HTTP '+r.status+'；错误码 23018），请刷新登录或稍后重新检测');
  if(Number(d.code)===23018)throw Error('夸克原文件取址受限（HTTP '+r.status+'；错误码 23018）：网页与桌面兼容请求均未取得地址，可能涉及文件大小或接口权限；目录登录正常不代表原文件可读取');
  if(!r.ok){const code=String(d.code??d.status??'').replace(/[^0-9-]/g,'').slice(0,16);const hint=r.status===400?'请求参数或格式未被接受':r.status===401?'登录状态未被接受':r.status===403?'访问被拒绝':r.status===429?'请求过于频繁':'服务请求失败';throw Error('夸克接口请求失败（HTTP '+r.status+(code?'；错误码 '+code:'')+'）：'+hint)}
  if((d.code!==undefined&&Number(d.code)!==0)||(d.status!==undefined&&Number(d.status)!==200))throw Error('夸克拒绝请求（错误码 '+String(d.code??d.status).replace(/[^0-9-]/g,'')+'），请重新登录或稍后重试');Object.defineProperty(d,'requestAuth',{value:{cookie:requestCookie,ua},enumerable:false});return d;
 }
 let cloud=createQuarkCloud({upstream,fetcher,probe:probeCloudMedia?undefined:null});const cloudRuntimes=[cloud],cloudFile=new URL('./quark-cloud.mjs',import.meta.url);let cloudVersion=hotReload?statSync(cloudFile).mtimeMs:0,cloudReload=null;
 async function currentCloud(){if(!hotReload)return cloud;const version=statSync(cloudFile).mtimeMs;if(version===cloudVersion)return cloud;if(!cloudReload)cloudReload=(async()=>{const module=await import(cloudFile.href+'?v='+version);cloud=module.createQuarkCloud({upstream,fetcher,probe:probeCloudMedia?undefined:null});cloudRuntimes.unshift(cloud);cloudVersion=version;while(cloudRuntimes.length>8)cloudRuntimes.pop().clear();return cloud})().finally(()=>cloudReload=null);return cloudReload}
 const cloudForMedia=id=>cloudRuntimes.find(runtime=>runtime.details(id))||cloud;
 const clearClouds=()=>{for(const runtime of cloudRuntimes)runtime.clear()};
 async function list(fid='0',page=1){const d=await upstream('file/sort',{pdir_fid:fid,_page:page,_size:50,_fetch_total:1,_fetch_sub_dirs:0,_fetch_full_path:0,_sort:'file_type:asc,updated_at:desc'});return{files:(d.data?.list||[]).map(f=>({id:String(f.fid),name:String(f.file_name),dir:!!f.dir,size:Number(f.size)||0,video:!!f.video||/\.(mp4|m4v|mov|webm|mkv|avi|ts)$/i.test(f.file_name)})),total:d.metadata?._total??0,page}}
 function validUrl(raw){const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port||!(u.hostname.endsWith('.quark.cn')||u.hostname==='quark.cn'))throw Error('片源地址不在允许的夸克域名范围');return u.href}
 async function resolve(entry){const d=await upstream('file/download',{}, {fids:[entry.fid]});const f=d.data?.[0];if(!f?.download_url)throw Error('未取得原文件地址，请检查会员状态或文件权限');entry.url=validUrl(f.download_url);entry.auth=d.requestAuth;entry.name=String(f.file_name||entry.name);entry.expiry=Date.now()+240000;return entry}
 async function transfer(entry,req,retry=true){
  const stats=entry.stats??={requests:0,bytes:0,firstByteMs:null,lastStatus:null,contentType:'',rangeSupported:null,lastError:'',lastChunkAt:0,recoveries:0,samples:[{t:Date.now(),bytes:0}]};stats.requests++;const started=Date.now();stats.lastError='';
  if(entry.generation!==generation||!cookie)return reply({error:'账号已退出，请重新选片'},401);
  if(!entry.url||Date.now()>entry.expiry)await resolve(entry);
  let streamController,signedUrl=entry.url,streamAuth=entry.auth;async function open(range){if(entry.generation!==generation||!cookie)throw Error('请先重新连接夸克账号');if(Date.now()>entry.expiry){await resolve(entry);signedUrl=entry.url;streamAuth=entry.auth}let url=signedUrl,r;for(let i=0;i<4;i++){validUrl(url);stats.upstreamRequests=(stats.upstreamRequests||0)+1;const controller=new AbortController();streamController=controller;const timer=setTimeout(()=>controller.abort(),20000);try{r=await sharedMedia.fetch(url,{method:req.method==='HEAD'?'HEAD':'GET',redirect:'manual',headers:{Cookie:streamAuth.cookie,'User-Agent':streamAuth.ua,'Accept-Encoding':'identity',Referer:'https://pan.quark.cn/',...(range?{Range:range}:{})},signal:AbortSignal.any([controller.signal,req.signal])})}finally{clearTimeout(timer)}if([301,302,303,307,308].includes(r.status)){const next=r.headers.get('location');await r.body?.cancel();url=validUrl(new URL(next,url).href);continue}break}return r;}const incomingRange=req.headers.get('range'),requestRange=/^bytes=(\d+)-(\d*)$/.exec(incomingRange||'');const bounded=req.method!=='HEAD'&&(!incomingRange||!!requestRange);const firstStart=requestRange?Number(requestRange[1]):0,requestedEnd=requestRange?.[2]?Number(requestRange[2]):null;const firstEnd=Math.min(firstStart+chunkSize-1,(Math.floor(firstStart/chunkSize)+1)*chunkSize-1,requestedEnd??Infinity);let r=await open(bounded?'bytes='+firstStart+'-'+firstEnd:incomingRange);
  stats.lastStatus=r?.status??null;stats.contentType=r?.headers.get('content-type')||'';stats.rangeSupported=r?.status===206&&!!r.headers.get('content-range');stats.totalBytes=Number(r?.headers.get('content-range')?.split('/')[1]||r?.headers.get('content-length'))||null;
  if(!r||[301,302,303,307,308].includes(r.status))throw Error('片源跳转次数过多');
  if([401,403].includes(r.status)&&retry){await r.body?.cancel();entry.expiry=0;return transfer(entry,req,false)}
  if(![200,206,416].includes(r.status)){await r.body?.cancel();return reply({error:'原文件读取失败（HTTP '+r.status+'）'},502)}
  if(r.status!==416&&/text\/|json|xml/i.test(stats.contentType)){await r.body?.cancel();stats.lastError='夸克返回的不是视频数据，而是文本或错误页';throw Error('片源返回的不是视频数据（HTTP '+r.status+'）')}
  const headers=new Headers({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
  for(const h of ['Content-Type','Content-Length','Content-Range','Accept-Ranges'])if(r.headers.has(h))headers.set(h,r.headers.get(h));
  if(!headers.get('Content-Type')||headers.get('Content-Type').includes('octet-stream'))headers.set('Content-Type',({mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm'})[entry.name.split('.').pop().toLowerCase()]||'application/octet-stream');
  if(req.method==='HEAD'||!r.body)return new Response(null,{status:r.status,headers});
  const parsed=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.headers.get('content-range')||'');
  if(bounded&&parsed&&Number(parsed[1])!==firstStart){await r.body.cancel();throw Error('片源分段起点不匹配，已停止传输')}
  const segmented=bounded&&r.status===206&&!!parsed&&Number(parsed[2])<=firstEnd;
  const rangeStart=parsed?Number(parsed[1]):0,rangeEnd=segmented?Math.min(requestedEnd??Infinity,Number(parsed[3])-1):parsed?Number(parsed[2]):Number(r.headers.get('content-length'))-1;
  const knownLength=parsed?rangeEnd-rangeStart+1:(r.headers.has('content-length')?Number(r.headers.get('content-length')):null);
  let responseStatus=r.status;
  if(segmented){headers.set('Content-Length',String(knownLength));headers.set('Accept-Ranges','bytes');if(incomingRange)headers.set('Content-Range','bytes '+rangeStart+'-'+rangeEnd+'/'+parsed[3]);else{headers.delete('Content-Range');responseStatus=200}stats.transport='原文件顺序分段';stats.chunkBytes=chunkSize}else{stats.transport='上游直通';stats.chunkBytes=null}
  let reader=r.body.getReader(),cancelled=false,received=0,retries=0,segmentEnd=parsed?Number(parsed[2]):rangeEnd;
  async function advance(recovering){if(cancelled||req.signal.aborted||knownLength===null||received>=knownLength||(recovering&&retries>=2))return false;if(recovering){retries++;stats.recoveries++;streamController?.abort()}else retries=0;reader.cancel().catch(()=>{});const offset=rangeStart+received,nextEnd=segmented?Math.min(offset+chunkSize-1,(Math.floor(offset/chunkSize)+1)*chunkSize-1,rangeEnd):rangeEnd;const next=await open('bytes='+offset+'-'+nextEnd);const cr=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(next.headers.get('content-range')||'');if(next.status!==206||!cr||Number(cr[1])!==offset||Number(cr[2])>nextEnd||Number(cr[2])<offset||(parsed&&Number(cr[3])!==Number(parsed[3]))||!next.body){await next.body?.cancel();throw Error('resume-mismatch')}segmentEnd=Number(cr[2]);reader=next.body.getReader();stats.lastError='';return true}
  const body=new ReadableStream({async pull(controller){while(!cancelled){let timer;try{const result=await Promise.race([reader.read(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('idle-timeout')),idleTimeoutMs)})]);clearTimeout(timer);if(cancelled)return;if(result.done){if(knownLength!==null&&received<segmentEnd-rangeStart+1)throw Error('truncated');if(segmented&&received<knownLength){if(await advance(false))continue;throw Error('segment-incomplete')}controller.close();return}if(knownLength!==null&&received+result.value.byteLength>segmentEnd-rangeStart+1)throw Error('segment-overflow');if(stats.firstByteMs===null)stats.firstByteMs=Date.now()-started;received+=result.value.byteLength;stats.bytes+=result.value.byteLength;stats.lastChunkAt=Date.now();if(stats.lastChunkAt-stats.samples.at(-1).t>=250){stats.samples.push({t:stats.lastChunkAt,bytes:stats.bytes});while(stats.samples.length>80)stats.samples.shift()}controller.enqueue(result.value);return}catch(error){clearTimeout(timer);if(cancelled)return;if(req.signal.aborted){cancelled=true;reader.cancel().catch(()=>{});controller.error(Error('request-cancelled'));return}try{if(await advance(true))continue}catch{}stats.lastError=error.message==='idle-timeout'?'视频流停滞，断点恢复未成功，请重新加载':'视频流中断，断点恢复未成功，请重新加载';streamController?.abort();reader.cancel().catch(()=>{});controller.error(Error(stats.lastError));return}}},cancel(){cancelled=true;streamController?.abort();return reader.cancel().catch(()=>{})}});
  return new Response(body,{status:responseStatus,headers});
 }
 return async function handle(req){const u=new URL(req.url);if(!u.pathname.startsWith('/quark/'))return null;
  try{
   if(u.pathname.startsWith('/quark/cloud/'))return await cloudForMedia(u.pathname.split('/')[3]).media(req)||reply({error:'片源路径无效'},404);
   if(u.pathname.startsWith('/quark/media/')){const entry=media.get(u.pathname.split('/')[3]);if(!entry)return reply({error:'片源已失效，请重新选片'},404);if(!['GET','HEAD'].includes(req.method))return reply({error:'不支持的操作'},405);try{return await transfer(entry,req)}catch(e){if(entry.stats)entry.stats.lastError=['AbortError','TimeoutError'].includes(e.name)?'请求视频响应超过 20 秒或已取消':'未取得视频数据，请查看 HTTP 状态';throw e}}
   if(req.headers.get('X-WT-Local')!==key)return reply({error:'仅允许从本机网站操作'},403);
   if(u.pathname==='/quark/diagnostics'&&req.method==='GET'){const entry=media.get(u.searchParams.get('id'));if(!entry)return reply({error:'请先选择视频'},404);if(!entry.stats)return reply({stats:null});const {samples,...safe}=entry.stats;const now=Date.now(),sample=samples.find(x=>x.t>=now-10000)||samples.at(-1);const bps=sample&&now>sample.t?(safe.bytes-sample.bytes)*1000/(now-sample.t):0;return reply({stats:{...safe,sharedCache:sharedMedia.stats(),recentBytesPerSecond:now-safe.lastChunkAt>10000?0:bps}})}
   if(u.pathname==='/quark/cloud-diagnostics'&&req.method==='GET'){const data=cloudForMedia(u.searchParams.get('id')).details(u.searchParams.get('id'));return data?reply(data):reply({error:'片源已失效'},404)}
   if(u.pathname==='/quark/status'&&req.method==='GET')return reply({connected:!!cookie});
   if(u.pathname==='/quark/list'&&req.method==='GET'){const fid=u.searchParams.get('fid')||'0';if(!/^[\w-]{1,128}$/.test(fid))return reply({error:'目录 ID 无效'},400);return reply(await list(fid,Math.max(1,Math.min(10000,Number(u.searchParams.get('page'))||1))))}
   if(req.method!=='POST')return reply({error:'不支持的操作'},405);const body=await req.json();
   if(u.pathname==='/quark/connect'){const c=String(body.cookie||'').trim().replace(/^cookie:\s*/i,'');if(!c||c.length>16000||/[\r\n\x00-\x1f\x7f]/.test(c)||!c.includes('='))return reply({error:'Cookie 格式不正确，请复制请求头中 Cookie 的值'},400);cookie=c;generation++;media.clear();sharedMedia.clear();clearClouds();try{return reply({connected:true,...await list()})}catch(e){cookie='';throw e}}
   if(u.pathname==='/quark/logout'){cookie='';generation++;media.clear();sharedMedia.clear();clearClouds();return reply({connected:false})}
   if(u.pathname==='/quark/cloud-catalog'){if(!/^[\w-]{1,128}$/.test(body.id||''))return reply({error:'文件 ID 无效'},400);return reply(await (await currentCloud()).list(body.id))}
   if(u.pathname==='/quark/cloud-select')return reply(await (cloudRuntimes.find(runtime=>runtime.ownsCatalog(body.catalog))||cloud).select(body));
   if(u.pathname==='/quark/select'){if(!/^[\w-]{1,128}$/.test(body.id||''))return reply({error:'文件 ID 无效'},400);if(media.size>=100)media.delete(media.keys().next().value);const entry=await resolve({fid:body.id,name:'视频',generation});const id=randomUUID();media.set(id,entry);return reply({source:'/quark/media/'+id,name:entry.name})}
   return reply({error:'不支持的操作'},404);
  }catch(e){if(['TimeoutError','AbortError'].includes(e.name))return reply({error:'连接夸克超时，请重试'},504);return reply({error:/^(夸克|请先|未取得|片源)/.test(e.message)?e.message:'连接夸克失败，请检查网络及 Cookie 是否有效'},502)}
 };
}
