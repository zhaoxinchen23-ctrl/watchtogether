import {randomBytes,randomUUID,scrypt as scryptCallback,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(scryptCallback),cookieName='__Host-WT-Account';
const digest=s=>createHash('sha256').update(s).digest('hex');
export function createAccountService({store,clock=Date.now}){
 const sessions=new Map(),rates=new Map();let busy=0;
 const cleanName=s=>String(s||'').trim().toLowerCase();
 const readToken=req=>String(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1)||'';
 function limit(name){const now=clock();for(const[k,v]of rates)if(v.until<=now)rates.delete(k);if(rates.size>2000)throw Object.assign(Error('登录请求较多，请稍后重试'),{status:429});const key=cleanName(name);const r=rates.get(key)||{count:0,until:now+60000};rates.set(key,r);if(++r.count>10)throw Object.assign(Error('尝试过于频繁，请一分钟后重试'),{status:429});}
 async function hash(password,salt){if(busy>=2)throw Object.assign(Error('正在处理其他登录，请稍后重试'),{status:429});busy++;try{return await scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024})}finally{busy--}}
 function sessionCookie(token,age=28800){return cookieName+'='+token+'; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age='+age}
 return {
  limit,
  async register(username,password){const name=cleanName(username);limit('register:'+name);if(!/^[a-z0-9_]{3,32}$/.test(name))throw Object.assign(Error('用户名需为 3–32 位字母、数字或下划线'),{status:400});if(typeof password!=='string'||password.length<12||password.length>128)throw Object.assign(Error('密码需为 12–128 个字符'),{status:400});const salt=randomBytes(16).toString('hex'),key=await hash(password,salt);const user={id:randomUUID(),username:name,salt,hash:key.toString('hex'),created:clock()};const result=await store.setJSON('users/'+name,user,{onlyIfNew:true});if(!result.modified)throw Object.assign(Error('该用户名已注册'),{status:409});return {id:user.id,username:name}},
  async login(username,password){const name=cleanName(username);limit('login:'+name);if(!/^[a-z0-9_]{3,32}$/.test(name)||typeof password!=='string'||password.length>128)throw Object.assign(Error('用户名或密码不正确'),{status:401});const user=await store.get('users/'+name,{type:'json'});const expected=user?.hash||'0'.repeat(128),key=await hash(password,user?.salt||'dummy-login-salt');if(!user||!timingSafeEqual(key,Buffer.from(expected,'hex')))throw Object.assign(Error('用户名或密码不正确'),{status:401});const token=randomBytes(32).toString('hex'),entry={user:{id:user.id,username:user.username},expires:clock()+28800000};await store.setJSON('sessions/'+digest(token),entry);return {cookie:sessionCookie(token),user:entry.user}},
  async resolve(req){const token=readToken(req);if(!/^[a-f0-9]{64}$/.test(token))return null;const key=digest(token),cached=sessions.get(key);if(cached?.until>clock())return cached.user;const entry=await store.get('sessions/'+key,{type:'json'});if(!entry||entry.expires<=clock()){sessions.delete(key);return null}if(sessions.size>=2000)sessions.delete(sessions.keys().next().value);sessions.set(key,{user:entry.user,until:Math.min(entry.expires,clock()+30000)});return entry.user},
  async logout(req){const token=readToken(req);if(/^[a-f0-9]{64}$/.test(token)){const key=digest(token);sessions.delete(key);await store.delete('sessions/'+key)}return sessionCookie('',0)}
 };
}
