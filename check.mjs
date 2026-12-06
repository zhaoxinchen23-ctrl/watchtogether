import{spawnSync}from'node:child_process';
import{findMediaTool}from'./media-tools.mjs';
const scripts=['build.mjs','test.mjs','test-import.mjs','test-invite-codes.mjs','test-public-gateway.mjs','test-quark-23018.mjs','test-quark-chunks.mjs','test-quark-errors.mjs','test-quark-resume.mjs','test-quark-stream.mjs','test-shared-range-fetch.mjs','test-quark-cloud.mjs','test-cloud-relay.mjs','test-playback-sync.mjs'];
if(process.argv.includes('--media')){if(!findMediaTool('ffmpeg')||!findMediaTool('ffprobe'))throw Error('--media requires FFmpeg and ffprobe');scripts.push('test-mobile-remux.mjs')}
for(const script of scripts){const result=spawnSync(process.execPath,['--experimental-vm-modules',script],{stdio:'inherit',windowsHide:true});if(result.status!==0)process.exit(result.status||1)}
console.log('All development-preview checks passed.');
