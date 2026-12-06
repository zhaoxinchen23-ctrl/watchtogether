import{spawnSync}from'node:child_process';
const scripts=['test.mjs','test-import.mjs','test-invite-codes.mjs','test-public-gateway.mjs','test-quark-23018.mjs','test-quark-chunks.mjs','test-quark-errors.mjs','test-quark-resume.mjs','test-quark-stream.mjs'];
for(const script of scripts){const result=spawnSync(process.execPath,['--experimental-vm-modules',script],{stdio:'inherit',windowsHide:true});if(result.status!==0)process.exit(result.status||1)}
console.log('All development-preview checks passed.');
