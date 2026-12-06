import{existsSync,statSync}from'node:fs';import{resolve,join,delimiter}from'node:path';
// Local administrator configuration only; no request parameter becomes an executable.
export function findMediaTool(name,root=process.cwd()){
 if(!['ffmpeg','ffprobe'].includes(name))throw Error('Unknown media tool');
 const suffix=process.platform==='win32'?'.exe':'',override=process.env['WT_'+name.toUpperCase()];
 const candidates=override?[resolve(override)]:[resolve(root,'tools',name+suffix),...(process.env.PATH||process.env.Path||'').split(delimiter).filter(Boolean).map(dir=>join(dir.replace(/^"|"$/g,''),name+suffix))];
 for(const file of candidates)try{if(existsSync(file)&&statSync(file).isFile())return file}catch{}
 return null;
}
