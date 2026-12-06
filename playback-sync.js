// Playback stays at 1x. Isolated clock jitter must not repeatedly flush a phone decoder.
window.createPlaybackSync=function(){
 let previous=null,driftSamples=0,driftDirection=0,lastSeek=-Infinity,suspendedUntil=0,seeks=0,reason='尚未校正',smoothUntil=0,deltaSeconds=0,targetSeconds=0,actualSeconds=0,automaticSeeks=0;
 return{
 reset(){previous=null;driftSamples=0;driftDirection=0;lastSeek=-Infinity;suspendedUntil=0;seeks=0;automaticSeeks=0;smoothUntil=0;deltaSeconds=0;targetSeconds=0;actualSeconds=0;reason='片源已切换'},
 suspend(now){suspendedUntil=now+30000;driftSamples=0},
 stats(now){return{seeks,automaticSeeks,reason,deltaSeconds,targetSeconds,actualSeconds,smoothingSeconds:Math.max(0,Math.ceil((smoothUntil-now)/1000)),suspendedSeconds:Math.max(0,Math.ceil((suspendedUntil-now)/1000))}},
 decide({remote,now,currentTime,readyState,seeking,force=false,frameDropRatio=0,frameSamples=0}){
  const target=remote.position+(remote.playing?Math.max(0,(now-remote.updated)/1000):0),delta=target-currentTime;
  deltaSeconds=delta;targetSeconds=target;actualSeconds=currentTime;if(frameSamples>=12&&frameDropRatio>=.08)smoothUntil=Math.max(smoothUntil,now+15000);
  let hostSeek=false,pauseChange=false;
  if(previous&&previous.updated!==remote.updated){const projected=previous.position+(previous.playing?Math.max(0,(remote.updated-previous.updated)/1000):0);hostSeek=Math.abs(remote.position-projected)>1.25;pauseChange=previous.playing!==remote.playing}
  previous={...remote};
  const finish=(seek,why)=>{reason=why;if(seek!==null){lastSeek=now;driftSamples=0;seeks++}return{seek,delta,target,reason:why}};
  if(readyState<1||seeking)return finish(null,'等待播放器就绪，暂缓跳转');
  if(!force&&now<suspendedUntil)return finish(null,'已暂缓进度校正，保持原速播放');
  if(!force&&remote.playing&&readyState<3)return finish(null,'正在缓冲，暂缓进度校正');
  if(Math.abs(delta)<=((force||pauseChange||!remote.playing)?0.15:1.0)){driftSamples=0;return finish(null,'保持原速播放')}
  if(force||hostSeek||pauseChange||!remote.playing)return finish(target,hostSeek?'跟随房主跳转':'对齐播放进度');
  if(now<smoothUntil){driftSamples=0;return finish(null,'近期丢帧偏高，暂缓自动追赶，保持原速')}
  if(Math.sign(delta)!==driftDirection){driftDirection=Math.sign(delta);driftSamples=0}driftSamples++;
  if(driftSamples<5||now-lastSeek<15000)return finish(null,'观察持续偏差，避免反复跳转');
  automaticSeeks++;return finish(target,'校正持续进度偏差');
 }
 };
};
window.createRoomClock=function(){const samples=[];return{observe(server,start,end){samples.push({rtt:end-start,offset:server-(start+end)/2});if(samples.length>20)samples.shift();const best=[...samples].sort((a,b)=>a.rtt-b.rtt).slice(0,5).map(x=>x.offset).sort((a,b)=>a-b);return best[Math.floor(best.length/2)]}}};
