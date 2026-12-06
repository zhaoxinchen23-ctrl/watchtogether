import{readFileSync}from'node:fs';
try{const state=JSON.parse(readFileSync(new URL('./.public-entry.json',import.meta.url),'utf8'));const r=await fetch('http://127.0.0.1:4175/gateway/stop',{method:'POST',headers:{'X-WT-Stop':state.stopToken},signal:AbortSignal.timeout(3000)});console.log(r.ok?'公网入口已停止':'停止失败，请关闭公网服务窗口')}catch{console.log('未发现正在运行的公网入口，或服务已停止')}
