import { consumer,queues } from './queue.js';
const kind=queues.find(q=>q===process.env.WORKER);
if(!kind)throw new Error('Select WORKER=cards, score, projection or notifications');
const worker=consumer(kind,async job=>{
  if(job.data.version!==1&&job.data.version!==2)throw new Error('Unsupported envelope version');
  const isProjection=kind==='projection';
  const url=isProjection?(process.env.READ_URL??'http://read:8080')+'/internal/project'
    :(process.env.CORE_URL??'http://core:8080')+'/internal/job/'+kind;
  const body=isProjection?job.data:{id:job.id,data:job.data};
  const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+(process.env.OPS_KEY??'demo-ops')},
    body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  if(!res.ok)throw new Error('Worker target returned '+res.status+': '+(await res.text()).slice(0,300));
  console.log(JSON.stringify({queue:kind,id:job.id,trace:job.data.trace,status:'complete'}));
});
for(const s of ['SIGINT','SIGTERM'] as const)process.on(s,()=>void worker.close().then(()=>process.exit(0)));
