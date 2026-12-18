import assert from 'node:assert/strict';
import {spawn,type ChildProcess} from 'node:child_process';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {createServer} from 'node:net';
import {setTimeout} from 'node:timers/promises';
import type {State} from './domain.js';
const root=resolve(process.env.SCENARIO_DATA_DIR??'.local');
await mkdir(root,{recursive:true});
const scratch=await mkdtemp(join(root,'restart-'));
const socket=createServer().listen(0,'127.0.0.1');
await once(socket,'listening');
const addr=socket.address();
assert.ok(addr&&typeof addr==='object');
const port=String(addr.port);
await new Promise<void>((done,reject)=>socket.close(e=>e?reject(e):done()));
const base='http://127.0.0.1:'+port;
const header={authorization:'Bearer demo-ops','content-type':'application/json'};
const children:ChildProcess[]=[];
function child(file:string,env:Record<string,string>){
  const p=spawn(process.execPath,['--import','tsx',file],{stdio:['ignore','pipe','inherit'],env:{...process.env,...env},windowsHide:true});
  children.push(p);return p;
}
async function wait(ready:()=>Promise<boolean>,label:string){
  for(let i=0;i<400;i++){try{if(await ready())return;}catch{}await setTimeout(150);}
  throw new Error('Timeout waiting for '+label);
}
async function call(path:string,method='GET',body?:unknown){
  const r=await fetch(base+path,{method,headers:header,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(3000)});
  if(!r.ok)throw new Error(path+' '+r.status+' '+await r.text());
  return r.json();
}
try{
  const server=child('src/server.ts',{PORT:port,LOCAL_DATA_DIR:scratch,SERVICE:'local',PUBLIC_ORIGIN:base,TEST_IN_MEMORY:'1'});
  server.stdout?.on('data',b=>process.stdout.write(b));
  await wait(async()=>(await call('/health')).status==='ready','core server');
  const cmd=(kind:string,data:unknown)=>call('/ops/command/'+kind,'POST',data);
  const ids=Array.from({length:8},(_,i)=>'restart-'+i);
  for(const id of ids)await cmd('apply',{id,name:'Synthetic '+id,dob:'1999-01-01',districts:['north','east','south'],accessible:false,scribe:false,waived:true,photo:'demo'});
  await cmd('centres',[{id:'a',district:'north',shift:1,capacity:30,accessible:0,scribes:0}]);
  await cmd('allocate',{});
  const before=await call('/ops/outbox/cards') as unknown[];
  assert.equal(before.length,8);
  console.log('Queued 8 card jobs.');
  const worker=child('src/local-worker.ts',{CORE_URL:base,WORKER:'cards',HOLD_BEFORE_ACK:'1'});
  let committed=false;
  worker.stdout?.on('data',b=>{const line=String(b);process.stdout.write(line);committed ||= line.includes('Committed ');});
  await wait(async()=>committed,'first PDF commit before acknowledgement');
  const exit=once(worker,'exit');
  assert.ok(worker.kill('SIGKILL'));
  await exit;
  assert.equal((await call('/ops/outbox/cards')).length,8);
  console.log('Worker killed after one commit, before acknowledgement. All 8 jobs still durable.');
  const replacement=child('src/local-worker.ts',{CORE_URL:base,WORKER:'cards',HOLD_BEFORE_ACK:'0'});
  replacement.stdout?.on('data',b=>process.stdout.write(b));
  await wait(async()=>(await call('/ops/outbox/cards')).length===0,'replacement worker drain');
  const final:State=await call('/ops/state');
  for(const id of ids){
    assert.equal(final.cards[id].length,1);
    assert.equal(final.cards[id][0].status,'ready');
    assert.match(final.cards[id][0].object??'',/^[a-f0-9]{64}$/);
  }
  assert.equal((await call('/ops/invariants')).seats,8);
  console.log('PASS — 8 ready cards, 8 seats, zero gaps or duplicate card versions.');
}finally{
  for(const p of children)if(p.exitCode===null&&p.signalCode===null)p.kill();
}
