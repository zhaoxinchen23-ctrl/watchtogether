// Share immutable video ranges in memory. No credentials or video data are persisted.
export function createSharedRangeFetch(fetcher,{maxBytes=64*1024*1024,maxEntryBytes=8*1024*1024,idleMs=20000}={}){
 const entries=new Map();let reserved=0,hits=0,misses=0;
 function notify(entry){for(const wake of entry.waiters)wake();entry.waiters.clear()}
 function remove(key,entry){if(entries.get(key)===entry){entries.delete(key);reserved-=entry.reserved}}
 async function readWithTimeout(reader,entry){let timer;try{return await Promise.race([reader.read(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('shared-range-idle')),idleMs)})])}finally{clearTimeout(timer)}}
 async function pump(key,entry,response){const reader=response.body.getReader();try{while(true){const part=await readWithTimeout(reader,entry);if(part.done){if(entry.bytes!==entry.expected)throw Error('shared-range-truncated');entry.done=true;notify(entry);return}if(entry.bytes+part.value.byteLength>entry.expected)throw Error('shared-range-overflow');entry.chunks.push(part.value);entry.bytes+=part.value.byteLength;notify(entry)}}catch(error){entry.error=error;entry.done=true;entry.abort.abort();reader.cancel().catch(()=>{});remove(key,entry);notify(entry)}}
 function subscribe(entry,signal){if(signal?.aborted)throw new DOMException('Aborted','AbortError');let index=0,active=true,wake=null,consumer;entry.users++;entry.used=Date.now();
  function finish(){if(!active)return;active=false;entry.users--;signal?.removeEventListener('abort',onAbort);if(wake){entry.waiters.delete(wake);wake();wake=null}}
  function onAbort(){finish();try{consumer.error(new DOMException('Aborted','AbortError'))}catch{}}
  const body=new ReadableStream({start(c){consumer=c},async pull(c){while(active){if(index<entry.chunks.length){c.enqueue(entry.chunks[index++]);return}if(entry.error){finish();c.error(Error('shared-range-transfer-failed'));return}if(entry.done){finish();c.close();return}await new Promise(resolve=>{wake=resolve;entry.waiters.add(resolve)});wake=null}},cancel(){finish()}});
  signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)onAbort();return new Response(body,{status:entry.status,headers:entry.headers});
 }
 async function shared(url,options={}){const headers=new Headers(options.headers),range=/^bytes=(\d+)-(\d+)$/.exec(headers.get('range')||'');const length=range?Number(range[2])-Number(range[1])+1:0;
  if((options.method||'GET')!=='GET'||length<65536||length>maxEntryBytes||Number(range[1])%maxEntryBytes!==0)return fetcher(url,options);
  // Cookie participates only in this private in-memory key; it is never returned or logged.
  const key=String(url)+'\n'+headers.get('range')+'\n'+headers.get('cookie')+'\n'+headers.get('user-agent');let entry=entries.get(key);
  if(entry){hits++;entry.used=Date.now();await entry.ready;if(entry.raw)return fetcher(url,options);return subscribe(entry,options.signal)}
  for(const[k,item]of [...entries].sort((a,b)=>a[1].used-b[1].used)){if(reserved+length<=maxBytes)break;if(item.done&&item.users===0)remove(k,item)}
  if(reserved+length>maxBytes)return fetcher(url,options);
  misses++;entry={reserved:length,bytes:0,expected:0,chunks:[],waiters:new Set(),done:false,error:null,users:0,used:Date.now(),abort:new AbortController()};entries.set(key,entry);reserved+=length;
  entry.ready=(async()=>{let timer;try{timer=setTimeout(()=>entry.abort.abort(),20000);const response=await fetcher(url,{...options,signal:entry.abort.signal});clearTimeout(timer);const cr=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range')||'');
   if(response.status!==206||!cr||Number(cr[1])!==Number(range[1])||Number(cr[2])>Number(range[2])||/text\/|json|xml/i.test(response.headers.get('content-type')||'')||!response.body){entry.raw=response;remove(key,entry);return}
   entry.expected=Number(cr[2])-Number(cr[1])+1;if(entry.expected<1||entry.expected>length){await response.body.cancel();throw Error('invalid-shared-range')}
   entry.status=response.status;entry.headers=new Headers(response.headers);void pump(key,entry,response);
  }catch(e){entry.error=e;entry.done=true;remove(key,entry);notify(entry);throw e}finally{clearTimeout(timer)}})();
  await entry.ready;if(entry.raw)return entry.raw;return subscribe(entry,options.signal);
 }
 return{fetch:shared,stats(){return{hits,misses,entries:entries.size,reservedBytes:reserved,maxBytes}},clear(){for(const entry of entries.values()){entry.error=Error('shared-range-cleared');entry.done=true;entry.abort.abort();notify(entry)}entries.clear();reserved=0}};
}
