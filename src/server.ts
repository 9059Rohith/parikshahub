import express from 'express';
import { resolve,join } from 'node:path';
import { timingSafeEqual,randomUUID } from 'node:crypto';
import { z } from 'zod';
import { connect } from './db.js';
import { command,getOutbox,init,lookup,project,replay,sent,state,ticketId,type Release } from './ledger.js';
import { id, invariants,hash } from './domain.js';
import { objects } from './store.js';
import { producer,queues } from './queue.js';
import { cardToken,sign,finishCoreJob,finishReadJob } from './work.js';
const service=process.env.SERVICE??'local';
const local=service==='local', core=local||service==='core', read=local||service==='read';
const app=express();
app.disable('x-powered-by');
app.use(express.json({limit:'12mb'}));
app.use((req,res,next)=>{res.set('X-Content-Type-Options','nosniff').set('X-Trace-Id',randomUUID());next();});
const localDir=process.env.LOCAL_DATA_DIR??'.local';
const persist=local&&process.env.TEST_IN_MEMORY!=='1';
const coreDB=core?await connect(process.env.CORE_DB,persist?join(localDir,'core'):undefined):null;
const readDB=read?await connect(process.env.READ_DB,persist?join(localDir,'read'):undefined):null;
const files=objects();
if(coreDB){await init(coreDB);await files.init();}
const opsKey=process.env.OPS_KEY??'demo-ops';
const simulatorKey=process.env.SIM_KEY??'demo-simulator-key';
let fakeTime:number|null=null;
const now=()=>fakeTime??Date.now();
const same=(a:string,b:string)=>{const lhs=Buffer.from(a),rhs=Buffer.from(b);return lhs.length===rhs.length&&timingSafeEqual(lhs,rhs);};
const auth=(req:express.Request)=>req.header('authorization')?.replace(/^Bearer /,'')??'';
const requireOps:express.RequestHandler=(req,res,next)=>same(auth(req),opsKey)?next():res.status(401).json({error:'Operator access required'});
const candidate=(req:express.Request)=>{
  const [p,s]=auth(req).split('.');
  return p&&s&&id.safeParse(p).success&&same(s,sign('candidate:'+p))?p:null;
};
app.get('/health',(_q,r)=>r.json({service,status:'ready'}));
if(service==='simulator'){
  const delivered=new Map<string,'delivered'|'unknown'>();
  const failures=new Set<string>();
  app.post('/fault/:channel',requireOps,(q,r)=>{const channel=String(q.params.channel);q.body.down?failures.add(channel):failures.delete(channel);r.json({ok:true});});
  app.post('/deliver/:channel',(q,r)=>{
    if(!same(q.header('x-signature')??'',sign(JSON.stringify(q.body))))return r.sendStatus(401);
    if(failures.has(q.params.channel))return r.sendStatus(503);
    const key=q.params.channel+':'+q.body.id;
    if(!delivered.has(key))delivered.set(key,q.params.channel==='sms'&&parseInt(sign(q.body.id).slice(0,4),16)%50===0?'unknown':'delivered');
    r.json({delivery:delivered.get(key)});
  });
  app.post('/pay',requireOps,async(q,r)=>{
    const d=z.object({candidate:id,reference:id,failFirst:z.boolean().default(false)}).parse(q.body);
    const events=d.failFirst?[false,true,true]:[true,true];
    for(const success of events){
      const p=await fetch((process.env.CORE_URL??'http://core:8080')+'/api/payment',{method:'POST',headers:{'Content-Type':'application/json','x-sim-key':simulatorKey},body:JSON.stringify({candidate:d.candidate,reference:d.reference,success,amount:500})});
      if(!p.ok)throw new Error('Payment callback rejected');
    }
    r.json({callbacks:events.length});
  });
}
app.post('/api/login',(q,r)=>{
  const p=id.parse(q.body.candidate);
  const demoCodes:Record<string,string>={'demo-a':'demo-a-access','demo-b':'demo-b-access'};
  if(!Object.hasOwn(demoCodes,p)||!same(String(q.body.password??''),demoCodes[p]))return r.sendStatus(401);
  r.json({token:p+'.'+sign('candidate:'+p)});
});
app.put('/ops/clock',requireOps,(q,r)=>{fakeTime=z.number().int().nonnegative().nullable().parse(q.body.at);r.json({at:now()});});
if(coreDB){
  app.post('/ops/command/:kind',requireOps,async(q,r)=>{
    const commandId=q.get('Idempotency-Key')??ticketId();
    if(commandId.length>180)throw new Error('Command ID is too long');
    r.json(await command(coreDB,{id:commandId,kind:String(q.params.kind),data:q.body,at:now()}));
  });
  app.post('/api/payment',async(q,r)=>{
    if(!same(q.header('x-sim-key')??'',simulatorKey))return r.sendStatus(401);
    const d=z.object({candidate:id,reference:id,success:z.boolean(),amount:z.literal(500)}).parse(q.body);
    r.json(await command(coreDB,{id:'payment:'+d.reference+':'+d.success,kind:'pay',data:d,at:now()}));
  });
  app.post('/ops/photo',requireOps,async(q,r)=>{
    const d=z.object({candidate:id,png:z.string().max(2000000)}).parse(q.body);
    const data=Buffer.from(d.png,'base64');
    if(!data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('Expected PNG');
    const key=await files.put(data);
    r.json(await command(coreDB,{id:ticketId(),kind:'photo',data:{candidate:d.candidate,photo:key},at:now()}));
  });
  app.put('/ops/uploads/:batch/:part',requireOps,async(q,r)=>{
    const p=z.object({total:z.number().int().positive(),data:z.string()}).parse(q.body);
    const content=Buffer.from(p.data,'base64');
    const checksum=await files.put(content);
    const part=Number(q.params.part);
    r.json(await command(coreDB,{id:'chunk:'+q.params.batch+':'+part+':'+checksum,kind:'chunk',data:{batch:q.params.batch,part,total:p.total,checksum},at:now()}));
  });
  app.post('/ops/uploads/:batch/complete',requireOps,async(q,r)=>{
    const s=await state(coreDB.session);
    const batch=s.batches[id.parse(q.params.batch)];
    if(!batch||Object.keys(batch.chunks).length!==batch.total)throw new Error('Incomplete upload');
    const pieces=await Promise.all(Array.from({length:batch.total},(_,i)=>files.get(batch.chunks[i])));
    const wire=z.array(z.object({candidate:id,shift:z.number(),answers:z.array(z.string().nullable()),status:z.enum(['ready','review','corrupt']),image:z.string()})).parse(JSON.parse(Buffer.concat(pieces).toString('utf8')));
    const rows=[];
    for(const row of wire){
      const {image,...meta}=row;
      rows.push({...meta,object:await files.put(Buffer.from(image,'base64'))});
    }
    r.json(await command(coreDB,{id:'ingest:'+q.params.batch,kind:'ingest',data:{batch:q.params.batch,rows},at:now()}));
  });
  app.get('/ops/state',requireOps,async(_q,r)=>r.json(await state(coreDB.session)));
  app.get('/ops/invariants',requireOps,async(_q,r)=>r.json(invariants(await state(coreDB.session))));
  app.get('/ops/replay',requireOps,async(_q,r)=>{
    const rebuilt=await replay(coreDB);
    r.json({invariants:invariants(rebuilt),revisions:rebuilt.revisions.map(x=>({number:x.number,digest:hash(JSON.stringify(x.results))}))});
  });
  app.get('/api/admit',async(q,r)=>{
    r.set('Cache-Control','private, no-store');
    const p=candidate(q); if(!p)return r.sendStatus(401);
    const s=await state(coreDB.session),c=s.cards[p]?.at(-1);
    return r.json(c?{status:c.status,version:c.version,verify:'/api/verify/'+cardToken(p,c.version)}:{status:'not allocated'});
  });
  app.get('/api/admit/download',async(q,r)=>{
    const p=candidate(q); if(!p)return r.sendStatus(401);
    const c=(await state(coreDB.session)).cards[p]?.at(-1);
    if(c?.status!=='ready'||!c.object)return r.status(409).json({error:'Admit card is not ready'});
    r.set('Cache-Control','private, no-store').type('pdf').send(await files.get(c.object));
  });
  app.get('/api/verify/:token',async(q,r)=>{
    const [p,v]=q.params.token.split('.');
    const safe=id.safeParse(p).success&&same(cardToken(p,Number(v)),q.params.token);
    const c=safe?(await state(coreDB.session)).cards[p]?.at(-1):null;
    r.set('Cache-Control','no-store').json({valid:Boolean(c&&v===String(c.version)&&c.status==='ready')});
  });
  app.post('/internal/job/:queue',requireOps,async(q,r)=>{
    const queue=z.enum(['cards','score','notifications']).parse(q.params.queue);
    const job=z.object({id:z.string(),data:z.record(z.unknown())}).parse(q.body);
    await finishCoreJob(coreDB,files,{...job,queue,at:now()});r.json({ok:true});
  });
  if(local){
    app.get('/ops/outbox/:queue',requireOps,async(q,r)=>{
      const queue=z.enum(queues).parse(q.params.queue);
      const entries=await getOutbox(coreDB,now());
      r.json(entries.filter(entry=>entry.queue===queue));
    });
    app.post('/ops/outbox/:id/ack',requireOps,async(q,r)=>{
      await sent(coreDB,String(q.params.id));r.json({ok:true});
    });
    app.post('/ops/drain',requireOps,async(_q,r)=>{
      let completed=0;
      for(let batch=await getOutbox(coreDB,now());batch.length;batch=await getOutbox(coreDB,now())){
        for(const j of batch){
          const task={id:j.id,queue:j.queue,data:j.payload,at:now()};
          if(j.queue==='projection')await finishReadJob(readDB!,task);
          else await finishCoreJob(coreDB,files,task);
          await sent(coreDB,j.id);completed++;
        }
      }
      r.json({completed});
    });
  }else{
    const producers=Object.fromEntries(queues.map(q=>[q,producer(q)]));
    let relaying=false;
    setInterval(async()=>{
      if(relaying)return;relaying=true;
      try{
        for(const j of await getOutbox(coreDB)){
          const delay=typeof j.payload.notBefore==='number'?Math.max(0,j.payload.notBefore-now()):0;
          const retry=j.queue==='notifications'?{attempts:120,backoff:{type:'fixed',delay:900000}}:{attempts:8,backoff:{type:'exponential',delay:1000}};
          await producers[j.queue].add(j.queue,j.payload,{jobId:j.id,priority:j.priority,delay,...retry});
          await sent(coreDB,j.id);
        }
      }catch(e){console.error('Outbox relay:',(e as Error).message);}finally{relaying=false;}
    },350);
  }
}
if(readDB){
  app.get('/api/results',async(q,r)=>{
    r.set('Cache-Control','private, no-store');
    const p=candidate(q);if(!p)return r.sendStatus(401);
    const records=await lookup(readDB,p,now());
    r.json({results:records.map(({object,sheet,candidate,...result})=>result)});
  });
  app.post('/internal/project',requireOps,async(q,r)=>{
    if(![1,2].includes(q.body.version))throw new Error('Unsupported event version');
    const payload=(q.body.version===2?q.body.release:q.body) as Release;
    await project(readDB,payload,'publish-'+payload.revision);
    r.json({ok:true});
  });
  app.post('/ops/rebuild',requireOps,async(q,r)=>{
    const response=local?null:await fetch((process.env.CORE_URL??'http://core:8080')+'/ops/state',{headers:{authorization:'Bearer '+opsKey}});
    const source=local?await replay(coreDB!):await response!.json() as Awaited<ReturnType<typeof replay>>;
    await readDB.transaction(async tx=>{
      await tx.query('DELETE FROM results');await tx.query('DELETE FROM inbox');
      for(const revision of source.revisions) {
        await tx.query('INSERT INTO inbox(id) VALUES($1)',['publish-'+revision.number]);
        for(const x of revision.results)await tx.query('INSERT INTO results VALUES($1,$2,$3,$4)',[revision.number,x.candidate,revision.at,JSON.stringify(x)]);
      }
    });
    r.json({revisions:source.revisions.length});
  });
}
if(local||read){app.use(express.static(resolve('dist')));}
if(local||read){
  app.get(['/api/admit','/api/admit/download'],async(q,r)=>{
    if(local)return r.sendStatus(404);
    const response=await fetch((process.env.CORE_URL??'http://core:8080')+q.originalUrl,{headers:{authorization:q.header('authorization')??''}});
    r.status(response.status).set('content-type',response.headers.get('content-type')??'application/json').set('Cache-Control','private, no-store').send(Buffer.from(await response.arrayBuffer()));
  });
  if(!local)app.get('/api/verify/:token',async(q,r)=>{
    const response=await fetch((process.env.CORE_URL??'http://core:8080')+q.originalUrl);
    r.status(response.status).json(await response.json());
  });
}
app.use((_q,r)=>r.status(404).json({error:'Route unavailable'}));
app.use((e:Error,_q:express.Request,r:express.Response,_next:express.NextFunction)=>{
  console.error(e.message);
  r.status(e instanceof z.ZodError?422:409).json({error:e.message});
});
app.listen(Number(process.env.PORT??8080),()=>console.log(service+' ready'));
