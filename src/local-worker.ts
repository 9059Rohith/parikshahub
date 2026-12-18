import {setTimeout} from 'node:timers/promises';
const base=process.env.CORE_URL??'http://localhost:8080';
const queue=process.env.WORKER??'cards';
const header={authorization:'Bearer '+(process.env.OPS_KEY??'demo-ops'),'content-type':'application/json'};
async function request(path:string,method='GET',body?:unknown){
  const r=await fetch(base+path,{method,headers:header,body:body===undefined?undefined:JSON.stringify(body)});
  if(!r.ok)throw new Error(path+' '+r.status+' '+await r.text());
  return r.json();
}
while(true){
  const jobs=await request('/ops/outbox/'+queue) as {id:string;payload:Record<string,unknown>}[];
  if(jobs.length===0){await setTimeout(100);continue;}
  for(const {id,payload} of jobs){
    await request('/internal/job/'+queue,'POST',{id,data:payload});
    console.log('Committed '+id);
    if(process.env.HOLD_BEFORE_ACK==='1')await setTimeout(90000);
    await request('/ops/outbox/'+id+'/ack','POST',{});
  }
}
