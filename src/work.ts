import type {DB} from './db.js';
import {command,project,state,type Release} from './ledger.js';
import {cardPdf,objects} from './store.js';
import {createHmac} from 'node:crypto';
import type {QueueName} from './queue.js';
const secret=process.env.SIGNING_SECRET??'local-demo-only-change-for-production';
export const sign=(s:string)=>createHmac('sha256',secret).update(s).digest('hex');
export const cardToken=(id:string,v:number)=>id+'.'+v+'.'+sign(id+'.'+v);
type Task={id:string;queue:QueueName;data:Record<string,unknown>;at:number};
export async function finishReadJob(read:DB,job:Task) {
  if(job.queue!=='projection')throw new Error('Not a projection job');
  await project(read,job.data as unknown as Release,job.id);
}
export async function finishCoreJob(core:DB,files:ReturnType<typeof objects>,job:Task){
  const {id,queue,data,at}=job;
  const trace=String(data.trace??id);
  const candidate=String(data.candidate);
  switch(queue){
    case 'score':await command(core,{id,kind:'score',data:{candidate,key:data.key},at,trace});break;
    case 'cards':{
      const current=await state(core.session);
      const row=current.cards[candidate]?.at(-1);
      if(row?.version!==data.cardVersion||row?.status!=='queued')return;
      const bytes=await cardPdf({candidate,version:row.version,photo:row.photo,seat:row.seat,
        name:current.people[candidate].name,shift:current.centres[row.seat].shift,token:cardToken(candidate,row.version)},files.get);
      const object=await files.put(bytes);
      await command(core,{id,kind:'cardReady',data:{candidate,version:row.version,object},at,trace});
      break;
    }
    case 'notifications':{
      if(data.type==='department'){
        await callback('department',id,data);
        await command(core,{id:id+'-department',kind:'notice',data:{id,channel:'department',delivery:'delivered'},at,trace});
        break;
      }
      if(data.type==='operator-alert'){
        console.error(JSON.stringify({event:'sheet.needs_attention',trace,candidate}));return;
      }
      const sms=await callback('sms',id,data);
      await command(core,{id:id+'-sms',kind:'notice',data:{id,channel:'sms',delivery:sms},at,trace});
      if(sms==='unknown'){
        const fallback=await callback('whatsapp',id,data);
        if(fallback!=='delivered')throw new Error('No delivery receipt yet');
        await command(core,{id:id+'-wa',kind:'notice',data:{id,channel:'whatsapp',delivery:fallback},at,trace});
      }
      break;
    }
  }
}
export async function callback(channel:'sms'|'whatsapp'|'department',id:string,data:unknown):Promise<'delivered'|'unknown'>{
  const base=process.env.SIM_URL;
  if(!base)return channel==='sms'&&parseInt(sign(id).slice(0,4),16)%50===0?'unknown':'delivered';
  const body=JSON.stringify({id,data});
  const r=await fetch(base+'/deliver/'+channel,{method:'POST',headers:{'content-type':'application/json','x-signature':sign(body)},body,signal:AbortSignal.timeout(3500)});
  if(!r.ok)throw new Error('Vendor temporarily unavailable');
  return (await r.json() as {delivery:'delivered'|'unknown'}).delivery;
}
