import assert from 'node:assert/strict';
const base='http://127.0.0.1:4174';const html=await(await fetch(base)).text();const key=html.match(/name="wt-local-key" content="([^"]+)"/)[1];
assert.equal((await fetch(base+'/local/upload',{method:'POST',body:'x'})).status,403);
let r=await fetch(base+'/local/upload',{method:'POST',headers:{'X-WT-Local':key,'Content-Type':'video/mp4'},body:new Uint8Array([0,1,2,3,4,5,6,7])});assert.equal(r.status,200);const{source}=await r.json();
r=await fetch(base+source,{headers:{Range:'bytes=2-4'}});assert.equal(r.status,206);assert.equal(r.headers.get('Content-Range'),'bytes 2-4/8');assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],[2,3,4]);
r=await fetch(base+source,{headers:{Range:'bytes=-2'}});assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],[6,7]);
assert.equal((await fetch(base+source,{headers:{Range:'bytes=99-100'}})).status,416);
assert.equal((await fetch(base+source,{method:'HEAD'})).headers.get('content-length'),'8');
assert.equal((await fetch(base+'/quark/status',{headers:{'X-WT-Local':key}})).status,200);
assert.equal((await fetch(base+'/quark/status',{headers:{'X-WT-Local':key,Origin:'https://evil.example'}})).status,403);
const token=crypto.randomUUID();async function api(path,body){return fetch(base+'/api/'+path,{method:'POST',headers:{'X-Member':token,'Content-Type':'application/json'},body:JSON.stringify(body)})}
const room=await(await api('rooms',{title:'Import test'})).json();assert.equal((await api('rooms/'+room.id+'/control',{source,position:0,playing:false})).status,200);
console.log('PASS: real HTTP upload, local request authorization, byte ranges, suffix ranges, invalid ranges, HEAD, origin isolation, local source room import. Fixture is binary transport data, not a playable movie.');
