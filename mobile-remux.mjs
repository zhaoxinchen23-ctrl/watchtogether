import{findMediaTool}from'./media-tools.mjs';
import{spawn}from'node:child_process';
import{Readable}from'node:stream';
import{existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,statSync,statfsSync,createReadStream,unlinkSync,rmdirSync}from'node:fs';
import{resolve,join}from'node:path';
import{randomUUID}from'node:crypto';

// RFC 6381 HEVC string from the generated MP4 configuration, rather than a guessed level.
export function hevcCodec(init){let at=init.indexOf('hvcC');while(at>=4){const length=init.readUInt32BE(at-4),d=at+4;if(length>=21&&at-4+length<=init.length&&init[d]===1){const profile=init[d+1],space=['','A','B','C'][profile>>6];let compat=init.readUInt32BE(d+2),reverse=0;for(let n=0;n<32;n++){reverse=(reverse*2+(compat&1))>>>0;compat>>>=1}const constraints=[...init.subarray(d+6,d+12)];while(constraints.length&&constraints.at(-1)===0)constraints.pop();return'hvc1.'+space+(profile&31)+'.'+reverse.toString(16).toUpperCase()+'.'+(profile&32?'H':'L')+init[d+12]+constraints.map(b=>'.'+b.toString(16).toUpperCase()).join('')}at=init.indexOf('hvcC',at+4)}return null}

// Only the loopback server resolves private source IDs. No drive cookies in child arguments.
export function createMobileRemux({origin,root=process.cwd(),maxBytes=24*1024**3}={}){
 const jobs=new Map(),base=resolve(root,'.media-cache');mkdirSync(base,{recursive:true});
 const executable=name=>findMediaTool(name,root)||resolve(root,'tools',name+(process.platform==='win32'?'.exe':''));
 const view=j=>({id:j.id,state:j.state,error:j.error||null,info:j.info||null,ready:j.ready||false,preparedSeconds:j.preparedSeconds||0,source:'/mobile/media/'+j.id+'/index.m3u8',audioConverted:j.convertAudio,stereoAudio:j.stereoAudio});
 function sweep(j){try{const files=readdirSync(j.dir);let size=0;for(const f of files)size+=statSync(join(j.dir,f)).size;j.bytes=size;const text=existsSync(join(j.dir,'index.m3u8'))?readFileSync(join(j.dir,'index.m3u8'),'utf8'):'';j.preparedSeconds=[...text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((s,m)=>s+Number(m[1]),0);j.ready=j.preparedSeconds>0&&existsSync(join(j.dir,'init.mp4'))&&existsSync(join(j.dir,'master.m3u8'));let total=0;for(const entry of readdirSync(base,{withFileTypes:true})){if(!entry.isDirectory()||!/^job-[a-zA-Z0-9]+$/.test(entry.name))continue;for(const file of readdirSync(join(base,entry.name)))if(/^(?:(?:index|master)\.m3u8(?:\.tmp)?|init\.mp4|seg-\d+\.m4s(?:\.tmp)?)$/.test(file))try{total+=statSync(join(base,entry.name,file)).size}catch{}}if(total>maxBytes||Number(statfsSync(base).bavail)*Number(statfsSync(base).bsize)<1024**3){j.error='兼容片源缓存空间不足，请停止服务清理缓存或释放磁盘后重试';j.state='error';j.child?.kill()}}catch{}}
 async function probe(source,j){return await new Promise((ok,bad)=>{const child=j.child=spawn(executable('ffprobe'),['-v','error','-rw_timeout','15000000','-probesize','16000000','-analyzeduration','10000000','-show_entries','stream=codec_type,codec_name,width,height,channels,pix_fmt,profile,color_transfer:format=duration,bit_rate','-of','json',origin+source],{windowsHide:true,stdio:['ignore','pipe','ignore']});let data='',settled=false;const timer=setTimeout(()=>{child.kill();finish(Error('编码检测超时，请确认片源仍可读取'))},45000);function finish(e,v){if(settled)return;settled=true;clearTimeout(timer);e?bad(e):ok(v)}child.stdout.on('data',b=>{data+=b;if(data.length>65536){child.kill();finish(Error('编码检测返回异常'))}});child.on('error',()=>finish(Error('未找到 FFmpeg / ffprobe，请安装到 PATH 或项目 tools 目录')));child.on('exit',code=>{try{if(code!==0)throw Error();finish(null,JSON.parse(data))}catch{finish(Error('无法读取视频轨道，请重新导入片源后重试'))}})})}
 async function prepare(j){try{
  const data=await probe(j.original,j),video=data.streams?.find(x=>x.codec_type==='video'),audio=data.streams?.find(x=>x.codec_type==='audio');
  if(j.state==='cancelled')return;
  if(!video)throw Error('片源没有可识别的视频轨道');
  j.info={video:video.codec_name,width:video.width,height:video.height,pixelFormat:video.pix_fmt,profile:video.profile,colorTransfer:video.color_transfer,audio:audio?.codec_name||'无音轨',audioProfile:audio?.profile,channels:audio?.channels||0,duration:Number(data.format?.duration)||null,bitrate:Number(data.format?.bit_rate)||null};
  if(!['h264','hevc'].includes(video.codec_name))throw Error('视频编码为 '+video.codec_name+'，此兼容入口只支持 H.264 / HEVC，无法保证该手机原画播放');
  if(video.codec_name==='h264'&&video.pix_fmt!=='yuv420p')throw Error('该 H.264 视频为 '+video.pix_fmt+'，手机可能不支持；为保持画质，未自动重编码');
  if(video.codec_name==='hevc'&&!['yuv420p','yuv420p10le'].includes(video.pix_fmt))throw Error('该 HEVC 像素格式 '+video.pix_fmt+' 无法保证手机解码；未自动重编码');
  if(audio&&audio.codec_name!=='aac'&&!j.convertAudio&&!j.stereoAudio)throw Error('音轨为 '+audio.codec_name+'。为避免改变原音效，已停止；如接受音轨改为 AAC，请勾选后重试（视频仍不重编码）');
  j.convertAudio=!!audio&&(j.stereoAudio||(audio.codec_name!=='aac'&&j.convertAudio));
  const free=Number(statfsSync(base).bavail)*Number(statfsSync(base).bsize);if(free<2*1024**3)throw Error('磁盘剩余空间不足 2GB，请释放空间后重试');
  j.state='preparing';const args=['-hide_banner','-nostdin','-loglevel','error','-rw_timeout','15000000','-i',origin+j.original,'-map','0:v:0','-map','0:a:0?','-c:v','copy'];
  if(video.codec_name==='hevc')args.push('-tag:v','hvc1');
  args.push('-c:a',j.convertAudio?'aac':'copy');if(j.convertAudio)args.push('-profile:a','aac_low','-b:a',j.stereoAudio?'192k':'384k');if(j.stereoAudio&&audio)args.push('-ac','2','-ar','48000');
  args.push('-sn','-dn','-avoid_negative_ts','make_zero','-hls_time','6','-hls_list_size','0','-hls_segment_type','fmp4','-hls_flags','independent_segments+temp_file','-hls_playlist_type','event','-master_pl_name','master.m3u8','-hls_segment_filename','seg-%06d.m4s','-hls_fmp4_init_filename','init.mp4','index.m3u8');
  const child=j.child=spawn(executable('ffmpeg'),args,{cwd:j.dir,windowsHide:true,stdio:['ignore','ignore',process.env.WT_REMUX_TEST_DEBUG==='1'?'inherit':'ignore']});
  j.timer=setInterval(()=>sweep(j),1000);j.timer.unref();
  child.on('error',()=>{j.error='无法启动 FFmpeg';j.state='error';clearInterval(j.timer)});
  child.on('exit',code=>{clearInterval(j.timer);sweep(j);if(j.state==='cancelled'||j.state==='error')return;if(code===0&&j.ready)j.state='complete';else{j.state='error';j.error='兼容分段生成中断，可能是音视频轨道、片源连接或磁盘问题。请重新导入后重试'}});
 }catch(e){if(j.state!=='cancelled'){j.state='error';j.error=e.message}}}
 return{async handle(request){const u=new URL(request.url),path=u.pathname;
  if(path==='/local/mobile-remux'&&request.method==='POST'){
   const b=await request.json();if(!/^\/(?:quark|local)\/media\/[a-f0-9-]{36}$/.test(b.source||''))return Response.json({error:'请先导入本地视频或夸克片源'},{status:400});
   if(!existsSync(executable('ffmpeg'))||!existsSync(executable('ffprobe')))return Response.json({error:'缺少 FFmpeg / ffprobe，请安装到 PATH 或项目 tools 目录'},{status:503});
   const previous=[...jobs.values()].find(j=>j.original===b.source&&j.convertRequested===!!b.convertAudio&&j.stereoAudio===!!b.stereoAudio&&j.state!=='error'&&j.state!=='cancelled');if(previous)return Response.json(view(previous));
   if([...jobs.values()].some(j=>['probing','preparing'].includes(j.state)))return Response.json({error:'已有一个兼容处理任务，请先停止该任务'},{status:409});
   const j={id:randomUUID(),original:b.source,stereoAudio:!!b.stereoAudio,convertAudio:!!b.convertAudio,convertRequested:!!b.convertAudio,state:'probing',dir:mkdtempSync(join(base,'job-'))};jobs.set(j.id,j);void prepare(j);return Response.json(view(j));
  }
  const status=path.match(/^\/local\/mobile-remux\/([a-f0-9-]{36})$/);if(status){const j=jobs.get(status[1]);if(!j)return Response.json({error:'任务已失效'},{status:404});if(request.method==='DELETE'){j.state='cancelled';j.child?.kill();clearInterval(j.timer)}return Response.json(view(j))}
  const media=path.match(/^\/mobile\/media\/([a-f0-9-]{36})\/(index\.m3u8|stream\.m3u8|init\.mp4|seg-\d{6,}\.m4s)$/);if(!media)return null;
  const j=jobs.get(media[1]);if(!j||!j.ready)return new Response('Not ready',{status:404});const file=join(j.dir,media[2]==='stream.m3u8'?'index.m3u8':media[2]==='index.m3u8'?'master.m3u8':media[2]);if(!existsSync(file))return new Response('Not ready',{status:404});
  const type=media[2].endsWith('m3u8')?'application/vnd.apple.mpegurl':media[2].endsWith('mp4')?'video/mp4':'video/iso.segment';
  if(media[2].endsWith('.m3u8')){let text=readFileSync(file,'utf8');if(media[2]==='index.m3u8'){text=text.replace(/^index\.m3u8$/m,'stream.m3u8');if(j.info?.video==='hevc'){const codec=hevcCodec(readFileSync(join(j.dir,'init.mp4')));if(codec){const aac=j.convertAudio||j.info.audioProfile==='LC'?'2':j.info.audioProfile==='HE-AAC'?'5':j.info.audioProfile==='HE-AACv2'?'29':null;const value=codec+(j.info.audio!=='无音轨'&&aac?',mp4a.40.'+aac:'');text=text.replace(/,CODECS="[^"]*"/g,'').replace(/^(#EXT-X-STREAM-INF:[^\r\n]+)/m,'$1,CODECS="'+value+'"')}}const range=j.info?.colorTransfer==='smpte2084'?'PQ':j.info?.colorTransfer==='arib-std-b67'?'HLG':'SDR';text=text.replace(/^(#EXT-X-STREAM-INF:[^\r\n]+)/m,'$1,VIDEO-RANGE='+range)}else text=text.replace('#EXTM3U','#EXTM3U\n#EXT-X-START:TIME-OFFSET=0,PRECISE=YES');return new Response(request.method==='HEAD'?null:text,{headers:{'Content-Type':type,'Content-Length':String(Buffer.byteLength(text)),'Cache-Control':'private, no-store'}})}
  return new Response(request.method==='HEAD'?null:Readable.toWeb(createReadStream(file)),{headers:{'Content-Type':type,'Content-Length':String(statSync(file).size),'Cache-Control':'private, no-store'}});
 },close(){for(const j of jobs.values()){j.child?.kill();clearInterval(j.timer);try{for(const f of readdirSync(j.dir))unlinkSync(join(j.dir,f));rmdirSync(j.dir)}catch{}}},status(id){return jobs.has(id)?view(jobs.get(id)):null}};
}
