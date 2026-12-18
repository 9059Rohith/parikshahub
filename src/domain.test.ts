import test from 'node:test';
import assert from 'node:assert/strict';
import {connect} from './db.js';
import {command,init,lookup,project,replay,state} from './ledger.js';
import {empty,invariants,trans,type State} from './domain.js';
const moment=1700000000000;
function apply(s:State,id:string,accessible=false,waived=true){
  return trans(s,'apply',{id,name:id,dob:'1999-01-01',districts:['north','east','south'],accessible,scribe:false,waived,photo:'demo'},moment);
}
const centres=[
  {id:'a',district:'north',shift:1,capacity:4,accessible:2,scribes:0},
  {id:'b',district:'east',shift:1,capacity:20,accessible:8,scribes:0}
];
test('randomized seat and admit sequences preserve capacity and invalidate prior cards',()=>{
  for(let seed=1;seed<=100;seed++){
    let rng=seed;
    function draw(){rng=(rng*1664525+1013904223)>>>0;return rng/2**32;}
    const s=empty();
    trans(s,'centres',centres,moment);
    for(let i=0;i<12;i++)apply(s,'person'+i,i<5);
    trans(s,'allocate',{},moment);
    assert.equal(Object.keys(s.seats).length,12);
    const before=structuredClone(s.seats);
    trans(s,'allocate',{},moment);
    assert.deepEqual(s.seats,before);
    for(let j=0;j<30;j++){
      const candidate='person'+Math.floor(draw()*12);
      if(draw()<.12&&!s.centres.a.closed){
        trans(s,'cancel',{centre:'a'},moment);
        for(const [person,seat] of Object.entries(before))if(seat!=='a')assert.equal(s.seats[person],seat);
        assert.equal(Object.keys(s.seats).length,12);
      }else{
        const old=s.cards[candidate].at(-1)!;
        if(draw()<.5){
          const jobs=trans(s,'photo',{candidate,photo:'p'+j},moment);
          assert.equal(jobs[0].priority,1);assert.equal(old.status,'revoked');
        }
        trans(s,'cardReady',{candidate,version:old.version,object:'image-'+j},moment);
      }
      invariants(s);
    }
  }
});
test('a corrupt, absent or unreviewed sheet cannot slip into final publication',()=>{
  const s=empty();
  trans(s,'centres',centres,moment);
  apply(s,'person');
  trans(s,'allocate',{},moment);
  trans(s,'attendance',{candidate:'person',seq:2,present:true},moment);
  trans(s,'chunk',{batch:'batch',part:0,total:1,checksum:'a'.repeat(64)},moment);
  const answers=Array(150).fill('A');
  trans(s,'ingest',{batch:'batch',rows:[{candidate:'person',shift:1,object:'object-hash',answers,status:'review'}]},moment);
  const key=Array(150).fill(['A']);key[0]=['A','B'];key[3]=[];
  trans(s,'key',{shifts:{1:key,2:key,3:key}},moment);
  const params={key:1,at:moment+500,reason:'Final keys',quota:1};
  assert.throws(()=>trans(s,'publish',params,moment),/incomplete/);
  trans(s,'review',{candidate:'person',answers},moment);
  trans(s,'attendance',{candidate:'person',seq:3,present:false},moment);
  trans(s,'score',{candidate:'person',key:1},moment);
  assert.equal(Object.hasOwn(s.marks[1],'person'),false);
  trans(s,'attendance',{candidate:'person',seq:2,present:true},moment);
  assert.equal(s.attendance.person.present,false);
  trans(s,'attendance',{candidate:'person',seq:4,present:true},moment);
  trans(s,'score',{candidate:'person',key:1},moment);
  trans(s,'score',{candidate:'person',key:1},moment);
  assert.equal(s.marks[1].person.raw,150);
  assert.equal(Object.keys(s.marks[1]).length,1);
  trans(s,'publish',params,moment);
  assert.equal(s.revisions[0].results[0].object,'object-hash');
});
test('concurrent duplicate callbacks, replay and transaction rollback',async()=>{
  const db=await connect();
  try{
    await init(db);
    const send=(id:string,kind:string,data:unknown)=>command(db,{id,kind,data,at:moment});
    await send('person','apply',{id:'person',name:'Person',dob:'1999-01-01',districts:['north','east','south'],accessible:false,scribe:false,waived:false,photo:'demo'});
    await send('bad','pay',{candidate:'person',reference:'receipt',amount:500,success:false});
    const paid={candidate:'person',reference:'receipt',amount:500,success:true};
    const calls=await Promise.all(Array.from({length:12},()=>send('payment','pay',paid)));
    assert.equal(calls.filter(x=>!x.duplicate).length,1);
    await assert.rejects(send('payment','pay',{...paid,reference:'different'}),/different input/);
    await send('centres','centres',[centres[0]]);
    await send('allocate','allocate',{});
    await assert.rejects(send('cancel','cancel',{centre:'a'}),/replacement capacity/);
    const s=await state(db.session);
    assert.equal(s.centres.a.closed,undefined);
    assert.deepEqual(s.paid,{person:'receipt'});
    assert.deepEqual(await replay(db),s);
  }finally{await db.close();}
});
test('read model publishes at boundary and retains previous revision after replayed events',async()=>{
  const db=await connect();
  try{
    const row={candidate:'a',sheet:'a',object:'image',shift:1,raw:137,wrong:12,key:1,normalisation:1,score:108.5,rank:1,selected:true,revision:1,reason:'Initial release',previousScore:null};
    await project(db,{revision:2,at:moment+1000,reason:'Correction',results:[{...row,revision:2,score:108,normalisation:2,previousScore:108.5}]},'event-2');
    await project(db,{revision:1,at:moment,reason:'Initial',results:[row]},'event-1');
    await project(db,{revision:1,at:moment,reason:'Initial',results:[row]},'event-1');
    assert.equal((await lookup(db,'a',moment-1)).length,0);
    assert.equal((await lookup(db,'a',moment))[0].score,108.5);
    assert.deepEqual((await lookup(db,'a',moment+1000)).map(x=>x.revision),[2,1]);
    assert.deepEqual(await lookup(db,'b',moment+1000),[]);
  }finally{await db.close();}
});
