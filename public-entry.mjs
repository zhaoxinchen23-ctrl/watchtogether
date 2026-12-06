import{spawn}from'node:child_process';import{readFileSync,writeFileSync,existsSync,unlinkSync}from'node:fs';import{resolve,dirname}from'node:path';import{fileURLToPath}from'node:url';import{randomUUID}from'node:crypto';import{createPublicGateway}from'./public-gateway.mjs';
const root=dirname(fileURLToPath(import.meta.url));process.chdir(root);const statusFile=resolve(root,'.public-entry.json'),stopToken=randomUUID();let backend=null,tunnel=null,url=null,connected=false,stopping=false;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function cleanup(){if(stopping)return;stopping=true;tunnel?.kill();backend?.kill();try{unlinkSync(statusFile)}catch{}gateway.close();}
const gateway=createPublicGateway({getStatus:()=>({url,connected}),stopToken,onStop:()=>{cleanup();setTimeout(()=>process.exit(),200)}});
process.on('SIGINT',()=>{cleanup();process.exit()});process.on('SIGTERM',()=>{cleanup();process.exit()});process.on('exit',cleanup);
async function probe(){try{return(await fetch('http://127.0.0.1:4173/',{signal:AbortSignal.timeout(1500)})).headers.get('x-wt-bridge-version')==='1'}catch{return false}}
try{
 if(!await probe()){
  try{const r=await fetch('http://127.0.0.1:4173/',{signal:AbortSignal.timeout(1500)});if(r.ok)throw Error('旧版本服务正在运行。请先在旧窗口按 Ctrl+C，再启动公网入口。')}catch(e){if(e.message.startsWith('旧版本'))throw e}
  backend=spawn(process.execPath,['preview.mjs'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});backend.stdout.on('data',b=>process.stdout.write(b));backend.stderr.on('data',b=>process.stderr.write(b));backend.on('exit',()=>{if(!stopping){console.error('本机服务已停止');cleanup();process.exitCode=1}});for(let i=0;i<30&&!await probe();i++)await pause(300);if(!await probe())throw Error('本机网站未能启动');
 }
 await new Promise((ok,bad)=>{gateway.once('error',bad);gateway.listen(4175,'127.0.0.1',ok)});
 const localBinary=resolve(root,'tools/cloudflared.exe');const binary=existsSync(localBinary)?localBinary:'cloudflared';
 tunnel=spawn(binary,['tunnel','--no-autoupdate','--protocol','http2','--url','http://127.0.0.1:4175','--http-host-header','watchtogether.public'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});
 function log(data){const text=data.toString();process.stdout.write(text);const match=text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);if(match){url=match[0];writeFileSync(statusFile,JSON.stringify({pid:process.pid,url,stopToken}));console.log('\nPublic URL: '+url+'\n房主请在 http://127.0.0.1:4173 连接夸克并创建房间，然后点击“邀请朋友”。\n');}if(text.includes('Registered tunnel connection'))connected=true}
 tunnel.stdout.on('data',log);tunnel.stderr.on('data',log);tunnel.on('error',e=>{console.error('无法启动公网连接：'+e.code+'。请先安装 Cloudflare 官方 cloudflared，或放到 tools/cloudflared.exe。');cleanup();process.exitCode=1});tunnel.on('exit',code=>{if(!stopping){console.error('公网连接已关闭：'+code);cleanup();process.exitCode=code||1}});
}catch(e){console.error(e.message);cleanup();process.exitCode=1}
