import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
const executable=process.argv[2]||'release/Smooth-Music-1.0.0-x64.exe';
const directory=await mkdtemp(path.join(process.env.TEMP||'.','smooth-portable-test-'));
const resultFile=path.join(directory,'startup-result.json');
const child=spawn(path.resolve(executable),[],{windowsHide:true,env:{...process.env,SMOOTH_DATA_DIR:directory,SMOOTH_STARTUP_SMOKE_TEST:'1',SMOOTH_DISCORD_RPC_ENABLED:'false',SMOOTH_STARTUP_SMOKE_RESULT_FILE:resultFile},stdio:['ignore','pipe','pipe']});
let output='';let errors='';
child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>errors+=chunk);
try{
  let saved;
  const deadline=Date.now()+90000;
  while(Date.now()<deadline){
    try{saved=JSON.parse(await readFile(resultFile,'utf8'));break;}catch{}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  if(output.trim())console.log(output.trim());if(errors.trim())console.error(errors.trim());
  assert(saved,'Portable startup result not written');
  assert.equal(saved.ok,true,'Portable desktop startup failed');
  assert(saved.result?.appShell&&saved.result?.titlebar&&saved.result?.bridge);
  console.log('PASS Actual portable EXE, renderer, native preload and custom titlebar');
}finally{
  // Always close the launched app and its extracted child tree so it never keeps the EXE
  // locked for subsequent builds or holds the single-instance lock.
  if(child.pid){
    try{execFileSync('taskkill',['/pid',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});}catch{}
  }
  await new Promise(resolve=>setTimeout(resolve,1200));
  // Portable inner Electron process runs from a temp extraction folder, kill by temp extraction path of child if still alive.
  await rm(directory,{recursive:true,force:true}).catch(()=>{});
}
