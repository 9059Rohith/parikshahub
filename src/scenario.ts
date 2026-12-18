import assert from 'node:assert/strict';
import {setTimeout} from 'node:timers/promises';
import QRCode from 'qrcode';
import {sign} from './work.js';
import type {State} from './domain.js';

const core=process.env.CORE_URL??'http://localhost:8080',read=process.env.READ_URL??core;
const ops=process.env.OPS_KEY??'demo-ops';
const mode=process.argv[2]??'journey', seed=(process.argv[3]??'demo').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,20);
const initial=Date.now()-120_000, a=seed+'-a',b=seed+'-b';
async function http(base:string,path:string,method='GET',body?:unknown,priv=ops,headers:Record<string,string>={}){
  const res=await fetch(base+path,{method,headers:{'content-type':'application/json',authorization:'Bearer '+priv,...headers},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  const content=res.headers.get('content-type')?.includes('application/json')?await res.json():await res.text();
  return {status:res.status,content};
}
async function call(base:string,path:string,method='GET',body?:unknown,priv?:string,headers?:Record<string,string>){
  const r=await http(base,path,method,body,priv,headers);assert.ok(r.status<300,path+' '+r.status+' '+JSON.stringify(r.content));return r.content;
}
const cmd=(kind:string,suffix:string,data:unknown)=>call(core,'/ops/command/'+kind,'POST',data,ops,{'Idempotency-Key':seed+'-'+kind+'-'+suffix});
const state=():Promise<State>=>call(core,'/ops/state');
const token=(p:string)=>p+'.'+sign('candidate:'+p);
const result=(p:string)=>call(read,'/api/results','GET',undefined,token(p));
async function until(label:string,check:()=>Promise<boolean>){
  for(let i=0;i<90;i++){
    if(core===read)await call(core,'/ops/drain','POST',{});
    if(await check())return;
    await setTimeout(350);
  }
  throw new Error('Timed out: '+label);
}
async function clock(at:number|null){for(const base of new Set([core,read]))await call(base,'/ops/clock','PUT',{at});}
async function run(){
  for(const base of new Set([core,read]))for(let i=0;i<25;i++){
    try{await call(base,'/health');break;}catch(e){if(i===24)throw e;await setTimeout(500);}
  }
  if(mode!=='seed'&&mode!=='journey')throw new Error('Use seed or journey');
  if((await state()).people[a])return console.log('This fixture is already seeded. Use a fresh database for a repeat run.');
  await clock(initial);
  try{
    for(const [p,waived,accessible] of [[a,false,true],[b,true,false]] as const){
      await cmd('apply',p,{id:p,name:'Demo '+p,dob:waived?'2002-02-02':'2001-01-01',districts:[seed+'-north',seed+'-east',seed+'-south'],accessible,scribe:false,waived,photo:'demo'});
    }
    const paid={candidate:a,reference:seed+'-receipt',success:true,amount:500};
    const headers={'x-sim-key':process.env.SIM_KEY??'demo-simulator-key'};
    await call(core,'/api/payment','POST',{...paid,success:false},ops,headers);
    assert.equal((await state()).paid[a],undefined);
    await Promise.all([1,2,3].map(()=>call(core,'/api/payment','POST',paid,ops,headers)));
    assert.equal((await state()).paid[a],paid.reference);
    await cmd('centres','create',[
      {id:seed+'-centre-1',district:seed+'-north',shift:1,capacity:2,accessible:1,scribes:0},
      {id:seed+'-centre-2',district:seed+'-east',shift:1,capacity:4,accessible:1,scribes:0}]);
    await cmd('allocate','first',{});
    const assigned=(await state()).seats;
    await cmd('allocate','repeat',{});
    assert.deepEqual((await state()).seats,assigned);
    console.log('PASS — timeout, repeated callback, deterministic seats');
    await until('cards',async()=>{const s=await state();return [a,b].every(p=>s.cards[p]?.at(-1)?.status==='ready');});
    const card=await call(core,'/api/admit','GET',undefined,token(a));
    if(mode==='journey'){
      await cmd('photo',a,{candidate:a,photo:'demo-updated'});
      assert.equal((await call(core,card.verify)).valid,false);
      await until('replacement card',async()=>(await state()).cards[a].at(-1)?.status==='ready');
      assert.equal((await state()).cards[b].length,1);
      console.log('PASS — photo update revokes QR and regenerates only one card');
    }
    for(const p of [a,b])await cmd('attendance',p,{candidate:p,present:true,seq:2});
    await cmd('attendance','reordered',{candidate:a,present:false,seq:1});
    assert.equal((await state()).attendance[a].present,true);
    const rows=await Promise.all([a,b].map(async(p,i)=>({candidate:p,shift:1,answers:Array(150).fill(i?'B':'A'),status:'ready',image:(await QRCode.toBuffer('synthetic-sheet-'+p)).toString('base64')})));
    const batch=Buffer.from(JSON.stringify(rows)), midpoint=Math.floor(batch.length/2);
    const slices=[batch.subarray(0,midpoint),batch.subarray(midpoint)];
    const upload=(part:number,batchId=seed+'-hub')=>call(core,'/ops/uploads/'+batchId+'/'+part,'PUT',{total:2,data:slices[part].toString('base64')});
    await upload(0);
    assert.equal((await http(core,'/ops/uploads/'+seed+'-hub/complete','POST',{})).status,409);
    await upload(0);await upload(1);
    await call(core,'/ops/uploads/'+seed+'-hub/complete','POST',{});
    await call(core,'/ops/uploads/'+seed+'-hub/complete','POST',{});
    await upload(0,seed+'-hub-2');await upload(1,seed+'-hub-2');
    await call(core,'/ops/uploads/'+seed+'-hub-2/complete','POST',{});
    assert.equal(Object.keys((await state()).sheets).filter(p=>p.startsWith(seed+'-')).length,2);
    console.log('PASS — upload resumes, duplicate manifests and stale attendance are ignored');
    const key=()=>({shifts:{1:Array(150).fill(['A']),2:Array(150).fill(['A']),3:Array(150).fill(['A'])}});
    await cmd('key','first',key());
    let version=(await state()).keys.length;
    const scored=async()=>{const s=await state();return [a,b].every(p=>Boolean(s.marks[version][p]));};
    await until('provisional scoring',scored);
    assert.equal((await state()).marks[version][a].raw,150);
    if(mode==='journey'){
      await cmd('objection','paid',{candidate:a,shift:1,question:0,paid:true});
      await cmd('decide','first',{candidate:a,shift:1,question:0,decision:'upheld'});
      await cmd('decide','duplicate',{candidate:a,shift:1,question:0,decision:'upheld'});
      assert.equal((await state()).objectives[a+':1:0'].refunded,true);
      const revised=key();revised.shifts[1][0]=[];for(const i of [1,2,3])revised.shifts[1][i]=['B'];
      await cmd('key','revised',revised);version=(await state()).keys.length;
      await until('revised scoring',scored);
      assert.equal((await state()).marks[version][a].raw,146.25);
      assert.equal((await state()).marks[version][b].raw,-32.5);
      console.log('PASS — refund ledger idempotency and revised-key rescoring');
    }
    const at=mode==='seed'?initial:initial+60000;
    await cmd('publish','first',{key:version,at,reason:'Final key and attendance reconciled',quota:1});
    if(mode==='journey'){assert.equal((await result(a)).results.length,0);await clock(at);}
    await until('published read model',async()=>(await result(a)).results.length>0);
    const published=await result(a);
    assert.equal(published.results[0].raw,mode==='seed'?150:146.25);
    assert.equal((await http(read,'/api/results')).status,401);
    const before=await call(core,'/ops/replay');
    await call(read,'/ops/rebuild','POST',{});
    assert.deepEqual(await result(a),published);
    assert.deepEqual(await call(core,'/ops/replay'),before);
    console.log('PASS — timed release, authenticated lookup and journal replay');
    console.log('Invariant counts',await call(core,'/ops/invariants'));
  }finally{await clock(null);}
}
await run();
