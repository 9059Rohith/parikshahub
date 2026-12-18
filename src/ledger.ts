import { randomUUID } from 'node:crypto';
import type {DB,Session} from './db.js';
import {empty,parse,trans,invariants,type State,type Job,type Result} from './domain.js';
type CommandInput={id:string;kind:string;data:unknown;at:number;trace?:string};
export async function state(s:Session){return (await s.query<{value:State}>("SELECT value FROM state WHERE id='exam'")).rows[0]?.value??empty();}
export async function init(db:DB){await db.session.query("INSERT INTO state(id,value) VALUES('exam',$1) ON CONFLICT DO NOTHING",[JSON.stringify(empty())]);}
export async function command(db:DB,input:CommandInput){
  const {kind,data}=parse(input.kind,input.data);
  return db.transaction(async tx=>{
    const current=(await tx.query<{value:State}>("SELECT value FROM state WHERE id='exam' FOR UPDATE")).rows[0].value;
    const trace=input.trace??input.id;
    const exists=await tx.query<{kind:string; matches:boolean}>('SELECT kind, data=$2::jsonb AS matches FROM journal WHERE id=$1',[input.id,JSON.stringify(data)]);
    if(exists.rows[0]) {
      if(exists.rows[0].kind!==kind||!exists.rows[0].matches)throw new Error('Command ID already used with different input');
      return {duplicate:true};
    }
    const jobs=trans(current,kind,data,input.at);
    await tx.query('INSERT INTO journal(id,kind,trace,at,data) VALUES ($1,$2,$3,$4,$5)',[input.id,kind,trace,input.at,JSON.stringify(data)]);
    await tx.query("UPDATE state SET value=$1 WHERE id='exam'",[JSON.stringify(current)]);
    for(const job of jobs)await tx.query('INSERT INTO outbox(id,queue,priority,payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',[job.id,job.queue,job.priority,JSON.stringify({...job.data,trace,version:1})]);
    return {duplicate:false,queued:jobs.length};
  });
}
export async function getOutbox(db:DB,until=Number.MAX_SAFE_INTEGER){
  return (await db.session.query<{id:string;queue:Job['queue'];priority:number;payload:Record<string,unknown>}>("SELECT id,queue,priority,payload FROM outbox WHERE sent_at IS NULL AND COALESCE((payload->>'notBefore')::bigint,0)<=$1 ORDER BY priority,id LIMIT 100",[until])).rows;
}
export async function sent(db:DB,id:string){await db.session.query('UPDATE outbox SET sent_at=NOW() WHERE id=$1',[id]);}
export async function replay(db:DB) {
  const re=empty();
  for(const entry of (await db.session.query<{kind:string;data:unknown;at:string}>('SELECT kind,data,at FROM journal ORDER BY seq')).rows){
    const parsed=parse(entry.kind,entry.data);trans(re,parsed.kind,parsed.data,Number(entry.at));
  }
  invariants(re);return re;
}
export type Release={revision:number;at:number;reason:string;results:Result[]};
export async function project(db:DB,event:Release,id:string){
  return db.transaction(async tx=>{
    const accepted=await tx.query<{id:string}>('INSERT INTO inbox(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id',[id]);
    if(!accepted.rows.length)return;
    for(const r of event.results)await tx.query('INSERT INTO results(revision,candidate,available_at,data) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[event.revision,r.candidate,event.at,JSON.stringify(r)]);
  });
}
export async function lookup(db:DB,candidate:string,now:number){
  return (await db.session.query<{data:Result}>('SELECT data FROM results WHERE candidate=$1 AND available_at<=$2 ORDER BY revision DESC',[candidate,now])).rows.map(x=>x.data);
}
export function ticketId(){return randomUUID();}
