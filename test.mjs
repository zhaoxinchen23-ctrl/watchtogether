import {DatabaseSync} from 'node:sqlite';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import worker from './dist/server/index.js';
const sqlite=new DatabaseSync(':memory:');for(const migration of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync('drizzle/'+migration,'utf8'));
const DB={prepare(sql){return{bind(...args){return{async run(){return sqlite.prepare(sql).run(...args)},async first(){return sqlite.prepare(sql).get(...args)||null},async all(){return{results:sqlite.prepare(sql).all(...args)}}}}}}};
const host=crypto.randomUUID(),guest=crypto.randomUUID(),outsider=crypto.randomUUID();
async function call(path,body,token=host,local=false){const r=await worker.fetch(new Request('https://test/api/'+path,{method:body?'POST':'GET',headers:{'X-Member':token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),{DB,LOCAL_MEDIA:local});return{status:r.status,data:await r.json()}}
const room=(await call('rooms',{title:'测试房间',name:'房主'})).data.id;
assert.equal((await call('rooms/'+room+'/join',{name:'朋友'},guest)).status,200);
assert.equal((await call('rooms/'+room+'/control',{position:5,playing:true},guest)).status,403);
assert.equal((await call('rooms/'+room,undefined,outsider)).status,403);
assert.equal((await call('rooms/'+room+'/control',{source:'https://pan.quark.cn/s/abc',position:0},host)).status,400);
assert.equal((await call('rooms/'+room+'/control',{source:'https://example.com/movie.mp4',position:12,playing:true})).status,200);
let state=(await call('rooms/'+room,undefined,guest)).data;assert.equal(state.room.position,12);assert.equal(state.room.playing,1);assert.equal(state.isHost,false);assert.equal(state.members.length,2);assert.equal(state.room.host,undefined);
await call('rooms/'+room+'/events',{kind:'chat',text:'你好'},guest);state=(await call('rooms/'+room)).data;assert.equal(JSON.parse(state.events[0].payload).text,'你好');
await call('rooms/'+room+'/events',{kind:'signal',payload:{to:host,ready:true}},guest);assert.equal((await call('rooms/'+room)).data.events.length,2);
for(let i=0;i<6;i++)assert.equal((await call('rooms/'+room+'/join',{name:'测试成员'},crypto.randomUUID())).status,200);
assert.equal((await call('rooms/'+room+'/join',{name:'满员'},crypto.randomUUID())).status,409);
const localSource='/local/media/'+crypto.randomUUID();sqlite.prepare('UPDATE rooms SET source=? WHERE id=?').run(localSource,room);
assert.equal((await call('media-access?source='+encodeURIComponent(localSource),undefined,guest)).status,200);
assert.equal((await call('media-access?source='+encodeURIComponent(localSource),undefined,outsider)).status,403);
assert.equal((await call('media-access?source='+encodeURIComponent('/quark/list'),undefined,guest)).status,400);
for(const suffix of ['index.m3u8','video.mp4']){const cloud='/quark/cloud/'+crypto.randomUUID()+'/'+suffix;assert.equal((await call('rooms/'+room+'/control',{source:cloud,position:0,playing:false},host,true)).status,200);assert.equal((await call('media-access?source='+encodeURIComponent(cloud),undefined,guest)).status,200);assert.equal((await call('media-access?source='+encodeURIComponent(cloud),undefined,outsider)).status,403)}
const html=readFileSync('index.html','utf8');new vm.SourceTextModule(html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]);
console.log('PASS: room creation, joining, host control, access denial, Quark share rejection, playback state, chat, signaling, capacity, browser JS syntax.');
