import assert from'node:assert/strict';import{relayCloudBody}from'./quark-cloud.mjs';
const tick=()=>new Promise(r=>setTimeout(r,0));
// Read completes in the same turn that the browser cancels a range request.
for(let n=0;n<50;n++){
 let resolveRead,cancelled=0;const stats={},fake={body:{getReader:()=>({read:()=>new Promise(r=>resolveRead=r),cancel:async()=>{cancelled++}})}};
 const body=relayCloudBody(fake,{stats,idleMs:100}),reader=body.getReader(),pending=reader.read();await tick();resolveRead({done:false,value:new Uint8Array([1,2,3])});await reader.cancel();await pending;await tick();assert.equal(cancelled,1);assert.equal(stats.cancelled,1);assert.equal(stats.streamErrors,undefined);assert.equal(stats.lastError,undefined);
}
const stats={lastError:'stale'},response=new Response(new Uint8Array([1,2,3]));const reader=relayCloudBody(response,{stats}).getReader();assert.deepEqual([...(await reader.read()).value],[1,2,3]);assert((await reader.read()).done);assert.equal(stats.lastError,null);assert.equal(stats.proxyBytes,3);
const abort=new AbortController(),cancelStats={};let cancelRead;
const cancelBody=relayCloudBody({body:{getReader:()=>({read:()=>new Promise(r=>cancelRead=r),cancel:async()=>cancelRead?.({done:true})})}},{stats:cancelStats,signal:abort.signal});const cancelReader=cancelBody.getReader(),pending=cancelReader.read();const rejected=assert.rejects(pending,e=>e.name==='AbortError');await tick();abort.abort();await rejected;assert.equal(cancelStats.cancelled,1);assert.equal(cancelStats.lastError,undefined);
const errorStats={},broken=relayCloudBody({body:{getReader:()=>({read:()=>Promise.reject(Error('upstream failed')),cancel:async()=>{}})}},{stats:errorStats});await assert.rejects(broken.getReader().read(),/upstream failed/);assert.equal(errorStats.streamErrors,1);assert.equal(errorStats.lastError,'upstream failed');
const idleStats={},idle=relayCloudBody({body:{getReader:()=>({read:()=>new Promise(()=>{}),cancel:async()=>{}})}},{stats:idleStats,idleMs:10});await assert.rejects(idle.getReader().read(),/20 秒/);assert.equal(idleStats.streamErrors,1);
console.log('PASS: 50 cancel/read races without closed-controller errors; aborts counted as cancellation; successful completion clears stale errors; real upstream errors and idle timeout still surface.');
