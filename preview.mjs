import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import{readFileSync,readdirSync}from'node:fs';
import worker from './dist/server/index.js';
import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {createQuarkLocal} from './quark-local.mjs';
import {createLocalMedia} from './local-media.mjs';
import {createMobileRemux} from './mobile-remux.mjs';
const port=Number(process.env.WT_PORT||4173);
const key=randomUUID(),quark=createQuarkLocal({key}),local=createLocalMedia();
const mobile=createMobileRemux({origin:'http://127.0.0.1:'+port});
const sqlite=new DatabaseSync(':memory:');for(const migration of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync('drizzle/'+migration,'utf8'));
const DB={prepare(sql){return{bind(...args){return{async run(){return sqlite.prepare(sql).run(...args)},async first(){return sqlite.prepare(sql).get(...args)||null},async all(){return{results:sqlite.prepare(sql).all(...args)}}}}}}};
const server=http.createServer(async(req,res)=>{try{
 const host=req.headers.host;if(!['localhost:'+port,'127.0.0.1:'+port].includes(host)){res.writeHead(403);return res.end('Localhost only')}
 const origin='http://'+host;if(req.headers.origin&&req.headers.origin!==origin){res.writeHead(403);return res.end('Origin denied')}
 const url=new URL(req.url,origin);
 if(url.pathname==='/assets/hls.min.js'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'public, max-age=86400'});return res.end(readFileSync('vendor/hls.min.js'))}
 if(url.pathname.startsWith('/local/mobile-remux')&&req.headers['x-wt-local']!==key){res.writeHead(403);return res.end('Denied')}
 if(url.pathname==='/local/public-info'&&req.method==='GET'){if(req.headers['x-wt-local']!==key){res.writeHead(403);return res.end('Denied')}let info={url:null,connected:false};try{const r=await fetch('http://127.0.0.1:4175/gateway/status',{signal:AbortSignal.timeout(1500)});if(r.ok)info=await r.json()}catch{}res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify(info))}
 if(url.pathname==='/local/upload'&&req.method==='POST'){if(req.headers['x-wt-local']!==key){res.writeHead(403);return res.end('Denied')}return await local.upload(req,res)}
 if(url.pathname.startsWith('/local/media/')&&['GET','HEAD'].includes(req.method))return local.serve(req,res,url.pathname.split('/')[3]);
 let body='',size=0;for await(const chunk of req){size+=chunk.length;if(size>32768){res.writeHead(413);return res.end('Too large')}body+=chunk}
 const abort=new AbortController();res.on('close',()=>abort.abort());
 const request=new Request(origin+req.url,{signal:abort.signal,method:req.method,headers:req.headers,body:body||undefined});
 let r;
 if(url.pathname==='/api/media-diagnostics'&&req.method==='GET'){
  const source=url.searchParams.get('source')||'';const access=await worker.fetch(new Request(origin+'/api/media-access?source='+encodeURIComponent(source),{headers:{'X-Member':req.headers['x-member']||''}}),{DB});
  if(!access.ok)r=access;else if(source.startsWith('/quark/cloud/'))r=await quark(new Request(origin+'/quark/cloud-diagnostics?id='+encodeURIComponent(source.split('/')[3]),{headers:{'X-WT-Local':key}}));else if(source.startsWith('/quark/media/'))r=await quark(new Request(origin+'/quark/diagnostics?id='+encodeURIComponent(source.split('/')[3]),{headers:{'X-WT-Local':key}}));else r=Response.json({stats:null});
 }else{r=await mobile.handle(request);if(!r)r=await quark(request);if(!r)r=await worker.fetch(request,{DB,LOCAL_MEDIA:true});}
 if(r.headers.get('Content-Type')?.startsWith('text/html')){let html=readFileSync('dist/client.html','utf8');await r.body?.cancel();if(req.headers['x-wt-public']!=='1')html=html.replace('<meta charset="utf-8">','<meta charset="utf-8"><meta name="wt-local-key" content="'+key+'">');const headers=new Headers(r.headers);headers.delete('Content-Length');headers.set('X-WT-Bridge-Version','1');r=new Response(html,{headers,status:r.status})}
 res.writeHead(r.status,Object.fromEntries(r.headers));if(r.body){const stream=Readable.fromWeb(r.body);res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res)}else res.end();
 }catch{if(!res.headersSent){res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'本机服务请求失败'}))}else res.destroy()}});
server.listen(port,'127.0.0.1',()=>console.log('Local: http://127.0.0.1:'+port+'\nQuark and local video import enabled. Cookie is memory-only.'));
server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'4173 端口已占用。请先在旧服务窗口按 Ctrl+C，然后重试。':'服务无法启动：'+e.code);local.close();process.exitCode=1});
process.on('exit',()=>mobile.close());
process.on('SIGINT',()=>{mobile.close();local.close();server.close();process.exit()});
process.on('SIGTERM',()=>{mobile.close();local.close();server.close();process.exit()});
