import http from 'node:http';import{Readable}from'node:stream';
export function createPublicGateway({upstream='http://127.0.0.1:4173',publicHost='watchtogether.public',getStatus=()=>({url:null}),stopToken,onStop=()=>{},fetcher=fetch}){
 const codeAttempts=new Map();
 const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
 return http.createServer(async(req,res)=>{const abort=new AbortController();res.on('close',()=>abort.abort());try{
  const host=req.headers.host||'',local=/^(?:127\.0\.0\.1|localhost):\d+$/.test(host)&&!req.headers['cf-ray']&&!req.headers['cf-connecting-ip'];
  const url=new URL(req.url,'http://'+host);if(host!==publicHost&&!local)return send(res,403,{error:'Host denied'});
  if(url.pathname==='/gateway/status'){if(!local)return send(res,404,{error:'Not found'});return send(res,200,getStatus())}
  if(url.pathname==='/gateway/stop'){if(!local||req.method!=='POST'||req.headers['x-wt-stop']!==stopToken)return send(res,403,{error:'Denied'});send(res,200,{ok:true});setTimeout(onStop,100);return}
  const origin=getStatus().url;if(req.headers.origin&&req.headers.origin!==origin)return send(res,403,{error:'Origin denied'});
  const isPage=url.pathname==='/'&&req.method==='GET';
  const isAsset=url.pathname==='/assets/hls.min.js'&&req.method==='GET';
  const isCode=url.pathname==='/api/rooms/resolve'&&req.method==='POST';
  const isDiagnostics=url.pathname==='/api/media-diagnostics'&&req.method==='GET';
  const isRoom=isDiagnostics||isCode||/^\/api\/rooms\/[a-f0-9]{32}(?:\/(?:join|control|events))?$/.test(url.pathname)&&['GET','POST'].includes(req.method);
  if(isCode){const now=Date.now(),ip=String(req.headers['cf-connecting-ip']||req.socket.remoteAddress).slice(0,128);for(const[k,v]of codeAttempts)if(v.until<now)codeAttempts.delete(k);if(!codeAttempts.has(ip)&&codeAttempts.size>=10000)return send(res,429,{error:'请稍后重试'});const attempt=codeAttempts.get(ip)||{n:0,until:now+60000};if(++attempt.n>20)return send(res,429,{error:'邀请码尝试过多，请一分钟后重试'});codeAttempts.set(ip,attempt)}
  const hls=url.pathname.match(/^(\/mobile\/media\/[a-f0-9-]{36})\/(?:index\.m3u8|stream\.m3u8|init\.mp4|seg-\d{6,}\.m4s)$/);
  const cloud=url.pathname.match(/^(\/quark\/cloud\/[a-f0-9-]{36})\/(index\.m3u8|video\.mp4|a\/[a-f0-9-]{36})$/);
  const isMedia=(!!cloud||!!hls||/^\/(?:quark|local)\/media\/[a-f0-9-]{36}$/.test(url.pathname))&&['GET','HEAD'].includes(req.method);
  if(!isPage&&!isAsset&&!isRoom&&!isMedia)return send(res,403,{error:'公网入口只允许加入房间和播放已选片源；网盘管理仅限房主本机'});
  const member=String(req.headers['x-member']||'');
  if(isRoom&&!/^[a-f0-9-]{36}$/.test(member))return send(res,401,{error:'无效房间会话'});
  if(isMedia){const cookie=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('WT-Member='))?.slice(10);if(!/^[a-f0-9-]{36}$/.test(cookie||''))return send(res,401,{error:'请先通过邀请链接加入房间'});const check=await fetcher(upstream+'/api/media-access?source='+encodeURIComponent(cloud?cloud[1]+(cloud[2]==='video.mp4'?'/video.mp4':'/index.m3u8'):hls?hls[1]+'/index.m3u8':url.pathname),{headers:{'X-Member':cookie},signal:abort.signal});if(!check.ok)return send(res,403,{error:'你未加入正在播放该影片的房间'})}
  let body='',size=0;if(req.method==='POST')for await(const chunk of req){size+=chunk.length;if(size>32768)return send(res,413,{error:'Request too large'});body+=chunk}
  const headers={'X-WT-Public':'1'};for(const h of ['content-type','x-member','range'])if(req.headers[h])headers[h]=req.headers[h];
  const r=await fetcher(upstream+url.pathname+url.search,{method:req.method,headers,body:body||undefined,signal:abort.signal,redirect:'manual'});
  const out={};if(r.status>=300&&r.status<400){if(!cloud||r.status!==307)return send(res,502,{error:'不允许的播放重定向'});const location=new URL(r.headers.get('location'));if(location.protocol!=='https:'||location.username||location.password||location.port||!['quark.cn','uc.cn','aliyuncs.com'].some(d=>location.hostname===d||location.hostname.endsWith('.'+d)))return send(res,502,{error:'CDN 地址不在允许范围'});out.location=location.href;out['referrer-policy']='no-referrer'}for(const h of ['content-type','content-length','content-range','accept-ranges','permissions-policy','referrer-policy'])if(r.headers.has(h))out[h]=r.headers.get(h);out['cache-control']='private, no-store';out['x-content-type-options']='nosniff';
  if(isRoom)out['set-cookie']='WT-Member='+member+'; HttpOnly; Secure; SameSite=Lax; Path=/';
  if(isPage){let html=await r.text();html=html.replace(/<meta\b[^>]*name=["']wt-local-key["'][^>]*>/gi,'');html=html.replace('</style>','#create{display:none!important}</style>');delete out['content-length'];res.writeHead(r.status,out);return res.end(html)}
  res.writeHead(r.status,out);if(!r.body||req.method==='HEAD')return res.end();const stream=Readable.fromWeb(r.body);res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);
 }catch(e){if(abort.signal.aborted)return;if(!res.headersSent)send(res,502,{error:'本机服务暂不可用，请确认房主电脑和服务仍在运行'});else res.destroy()}});
}
