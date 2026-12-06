import{findMediaTool}from'./media-tools.mjs';
import{spawn}from'node:child_process';import{resolve}from'node:path';import{existsSync}from'node:fs';
let active=0;
// Probe only a fixed loopback proxy path. Drive cookies never enter process arguments or output.
export function probeCloudStream(session){
 const binary=findMediaTool('ffprobe');
 if(!binary||!existsSync(binary)){session.verified={status:'unavailable',message:'本机缺少 ffprobe，尚未检测实际编码'};return}
 if(active>=2){session.verified={status:'unavailable',message:'其他编码检测正在运行'};return}
 const source=session.source;if(!/^\/quark\/cloud\/[a-f0-9-]{36}\/(index\.m3u8|video\.mp4)$/.test(source))return;
 session.verified={status:'probing'};active++;let settled=false,data='';
 const port=Number(process.env.WT_PORT||4173),args=['-v','error','-rw_timeout','10000000','-probesize','2097152','-analyzeduration','1000000'];
 if(source.endsWith('m3u8'))args.push('-allowed_extensions','ALL','-allowed_segment_extensions','ALL','-extension_picky','0');
 args.push('-show_entries','stream=codec_type,codec_name,profile,level,pix_fmt,width,height,r_frame_rate,color_transfer,color_primaries,channels,channel_layout,sample_rate','-of','json','http://127.0.0.1:'+port+source+'?proxy=1');
 const child=session.probeChild=spawn(binary,args,{windowsHide:true,stdio:['ignore','pipe','ignore']});
 const timer=setTimeout(()=>{child.kill();finish('unavailable','编码检测超时，播放不受此检测阻止')},20000);
 function finish(status,message){if(settled)return;settled=true;clearTimeout(timer);active--;if(status!=='complete'){session.verified={status,message};return}try{const tracks=JSON.parse(data).streams||[];session.verified={status:'complete',video:tracks.find(s=>s.codec_type==='video')||null,audio:tracks.find(s=>s.codec_type==='audio')||null}}catch{session.verified={status:'unavailable',message:'未取得实际编码信息'}}}
 child.stdout.on('data',b=>{data+=b;if(data.length>65536){child.kill();finish('unavailable','编码检测输出超限')}});child.on('error',()=>finish('unavailable','无法启动编码检测'));child.on('exit',code=>finish(code===0?'complete':'unavailable','暂时无法读取实际编码'));
}
