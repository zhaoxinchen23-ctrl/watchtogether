const HTML="__HTML__";
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export default {async fetch(req,env){
 const u=new URL(req.url); if(!u.pathname.startsWith('/api/'))return new Response(HTML,{headers:{'Content-Type':'text/html; charset=utf-8','Permissions-Policy':'microphone=(self)','Referrer-Policy':'strict-origin-when-cross-origin'}});
 try{
 if(!env.DB)return json({error:'房间数据库尚未配置'},503);
 const db=env.DB,now=Date.now(),rawToken=req.headers.get('X-Member');
 if(!rawToken||! /^[a-f0-9-]{36}$/.test(rawToken))return json({error:'无效会话'},401);
 const token=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(rawToken))),x=>x.toString(16).padStart(2,'0')).join('');
 const b=req.method==='POST'?await req.json():{};
 if(u.pathname==='/api/rooms/resolve'&&req.method==='POST'){
  if(!/^\d{6}$/.test(String(b.code||'')))return json({error:'请输入六位数字邀请码'},400);
  const invite=await db.prepare('SELECT i.room AS id FROM room_invites i JOIN rooms r ON r.id=i.room WHERE i.code=? AND i.expires>?').bind(String(b.code),now).first();
  return invite?json({id:invite.id}):json({error:'邀请码不存在或已过期，请向房主确认'},404);
 }
 if(u.pathname==='/api/media-access'&&req.method==='GET'){const source=u.searchParams.get('source')||'';if(!/^(?:\/(?:quark|local)\/media\/[a-f0-9-]{36}|\/mobile\/media\/[a-f0-9-]{36}\/index\.m3u8|\/quark\/cloud\/[a-f0-9-]{36}\/(?:index\.m3u8|video\.mp4))$/.test(source))return json({error:'无效片源'},400);const access=await db.prepare('SELECT r.id FROM rooms r JOIN members m ON m.room=r.id WHERE r.source=? AND m.token=? LIMIT 1').bind(source,token).first();return access?json({ok:true}):json({error:'未加入该影片的房间'},403)}
 if(u.pathname==='/api/rooms'&&req.method==='POST'){
  const id=crypto.randomUUID().replaceAll('-','');
  await db.prepare('INSERT INTO rooms(id,host,title,updated) VALUES(?,?,?,?)').bind(id,token,String(b.title||'今晚一起看').slice(0,60),now).run();
  await db.prepare('INSERT INTO members(room,token,name,seen) VALUES(?,?,?,?)').bind(id,token,String(b.name||'房主').slice(0,24),now).run();
  await db.prepare('DELETE FROM room_invites WHERE expires<=?').bind(now).run();let invite;
  for(let attempt=0;attempt<12&&!invite;attempt++){let random;do{random=crypto.getRandomValues(new Uint32Array(1))[0]}while(random>=4294800000);const code=String(100000+random%900000);invite=await db.prepare('INSERT INTO room_invites(room,code,expires) VALUES(?,?,?) ON CONFLICT(code) DO NOTHING RETURNING code').bind(id,code,now+86400000).first()}
  if(!invite)throw Error('Unable to allocate room code');return json({id,code:invite.code});
 }
 const id=u.pathname.split('/')[3];
 const room=await db.prepare('SELECT * FROM rooms WHERE id=?').bind(id).first();
 if(!room)return json({error:'房间不存在，请检查邀请链接'},404);
 if(u.pathname.endsWith('/join')&&req.method==='POST'){
  const count=await db.prepare('SELECT COUNT(*) AS n FROM members WHERE room=? AND seen>?').bind(id,now-25000).first();
  const existing=await db.prepare('SELECT token FROM members WHERE room=? AND token=?').bind(id,token).first();
  if(count.n>=8&&!existing)return json({error:'房间已满（最多 8 人）'},409);
  await db.prepare('INSERT INTO members(room,token,name,seen) VALUES(?,?,?,?) ON CONFLICT(room,token) DO UPDATE SET seen=excluded.seen,name=excluded.name').bind(id,token,String(b.name||'朋友').slice(0,24),now).run();return json({ok:true});
 }
 const member=await db.prepare('SELECT * FROM members WHERE room=? AND token=?').bind(id,token).first();
 if(!member)return json({error:'请先加入房间'},403);
 if(req.method==='GET'){
  await db.prepare('UPDATE members SET seen=? WHERE room=? AND token=?').bind(now,id,token).run();
  const members=await db.prepare('SELECT token,name FROM members WHERE room=? AND seen>?').bind(id,now-25000).all();
  const after=Math.max(0,Number(u.searchParams.get('after'))||0);
  const events=await db.prepare('SELECT * FROM events WHERE room=? AND id>? AND created>? ORDER BY id LIMIT 100').bind(id,after,now-3600000).all();
  const {host,...safe}=room;const invite=host===token?await db.prepare('SELECT code FROM room_invites WHERE room=? AND expires>?').bind(id,now).first():null;return json({room:safe,isHost:host===token,inviteCode:invite?.code||null,members:members.results,events:events.results,now});
 }
 if(u.pathname.endsWith('/control')&&req.method==='POST'){
  if(room.host!==token)return json({error:'只有房主可以控制播放'},403);
  let source=room.source;
  if(b.source!==undefined){if(env.LOCAL_MEDIA&&/^(?:\/(?:quark|local)\/media\/[a-f0-9-]{36}|\/mobile\/media\/[a-f0-9-]{36}\/index\.m3u8|\/quark\/cloud\/[a-f0-9-]{36}\/(?:index\.m3u8|video\.mp4))$/.test(b.source)){source=b.source}else{let v;try{v=new URL(b.source)}catch{return json({error:'请使用有效的视频网址或本机已导入片源'},400)}if(v.protocol!=='https:')return json({error:'请使用 HTTPS 视频直链'},400);if(v.hostname==='pan.quark.cn'||v.hostname.endsWith('.pan.quark.cn'))return json({error:'夸克分享页不是视频直链，请使用合法获取的可播放地址'},400);source=v.href;}}
  const position=Number(b.position);if(!Number.isFinite(position)||position<0)return json({error:'无效进度'},400);
  await db.prepare('UPDATE rooms SET source=?,position=?,playing=?,updated=?,revision=revision+1 WHERE id=?').bind(source,position,b.playing?1:0,now,id).run();return json({ok:true});
 }
 if(u.pathname.endsWith('/events')&&req.method==='POST'){
  if(!['chat','signal'].includes(b.kind))return json({error:'无效消息'},400);
  const payload=JSON.stringify(b.kind==='chat'?{text:String(b.text||'').slice(0,1000),name:member.name}:b.payload);
  if(payload.length>24000)return json({error:'消息过长'},413);
  const rate=await db.prepare('SELECT COUNT(*) AS n FROM events WHERE room=? AND sender=? AND created>?').bind(id,token,now-10000).first();if(rate.n>60)return json({error:'发送过于频繁'},429);
  await db.prepare('INSERT INTO events(room,sender,kind,payload,created) VALUES(?,?,?,?,?)').bind(id,token,b.kind,payload,now).run();return json({ok:true});
 }
 return json({error:'不支持的操作'},405);
 }catch(e){console.error(e);return json({error:'请求失败，请稍后重试'},500);}
}};
