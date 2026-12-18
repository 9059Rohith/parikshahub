import { createHash } from 'node:crypto';
import { z } from 'zod';

export type Candidate = {id:string; name:string; dob:string; districts:string[]; accessible:boolean; scribe:boolean; waived:boolean; photo:string; applied:number};
export type Centre = {id:string; district:string; shift:number; capacity:number; accessible:number; scribes:number; closed?:boolean};
type Card = {version:number; status:'queued'|'ready'|'revoked'; photo:string; seat:string; object?:string};
type Sheet = {id:string; object:string; answers:(string|null)[]; status:'ready'|'review'|'corrupt'; shift:number};
type Key = {version:number; shifts:Record<number,string[][]>};
type Mark = {candidate:string; sheet:string; object:string; shift:number; raw:number; wrong:number; key:number};
export type Result = Mark & {normalisation:number; score:number; rank:number; selected:boolean; revision:number; reason:string; previousScore:number|null};
type Revision = {number:number; at:number; reason:string; results:Result[]};
type Objective = {candidate:string; shift:number; question:number; paid:boolean; decision?:'upheld'|'rejected'; refunded:boolean};
export type State = {
  people:Record<string,Candidate>; centres:Record<string,Centre>; paid:Record<string,string>; seats:Record<string,string>;
  cards:Record<string,Card[]>; sheets:Record<string,Sheet>; batches:Record<string,{total:number; chunks:Record<number,string>; complete:boolean}>;
  attendance:Record<string,{seq:number; present:boolean}>; objectives:Record<string,Objective>;
  keys:Key[]; marks:Record<number,Record<string,Mark>>; revisions:Revision[]; notices:Record<string,string>;
};
export function empty():State {return {people:{},centres:{},paid:{},seats:{},cards:{},sheets:{},batches:{},attendance:{},objectives:{},keys:[],marks:{},revisions:[],notices:{}};}
export type Job = {queue:'cards'|'score'|'projection'|'notifications'; id:string; priority:number; data:Record<string,unknown>};
export const hash=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
export const id=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).refine(v=>!['__proto__','prototype','constructor','toString','hasOwnProperty','valueOf','isPrototypeOf','propertyIsEnumerable','toLocaleString','__defineGetter__','__lookupGetter__','__defineSetter__','__lookupSetter__'].includes(v));
const shift=z.number().int().min(1).max(3), count=z.number().int().nonnegative();
const option=z.string().regex(/^[A-D]$/);
const answers=z.array(option.nullable()).length(150);
const candidate=z.object({id,name:z.string().min(1).max(120),dob:z.string().date(),districts:z.array(id).length(3).refine(x=>new Set(x).size===3),accessible:z.boolean(),scribe:z.boolean(),waived:z.boolean(),photo:z.string().max(200)});
const centre=z.object({id,district:id,shift,capacity:count,accessible:count,scribes:count}).refine(c=>c.capacity>=c.accessible && c.capacity>=c.scribes);
const schemas={
  apply:candidate, centres:z.array(centre).min(1).max(2000), pay:z.object({candidate:id, reference:id, amount:z.literal(500), success:z.boolean()}),
  allocate:z.object({}), cancel:z.object({centre:id}), photo:z.object({candidate:id, photo:z.string().min(1).max(200)}),
  cardReady:z.object({candidate:id, version:count, object:z.string()}),
  attendance:z.object({candidate:id, seq:count,present:z.boolean()}),
  chunk:z.object({batch:id,part:count,total:count.min(1).max(10000),checksum:z.string().length(64)}),
  ingest:z.object({batch:id, rows:z.array(z.object({candidate:id, shift, object:z.string().min(1), answers,status:z.enum(['ready','review','corrupt'])})).max(3000)}),
  review:z.object({candidate:id,answers}), key:z.object({shifts:z.record(z.array(z.array(option).max(4)).length(150))}).refine(k=>Object.keys(k.shifts).sort().join(',')==='1,2,3'),
  score:z.object({candidate:id,key:count}), objection:z.object({candidate:id,shift,question:count.max(149),paid:z.literal(true)}),
  decide:z.object({candidate:id,shift,question:count.max(149),decision:z.enum(['upheld','rejected'])}),
  publish:z.object({key:count,at:count,reason:z.string().min(3).max(500),quota:count}),
  notice:z.object({id, channel:z.enum(['sms','whatsapp','department']), delivery:z.enum(['delivered','unknown'])}),
};
export type Command=keyof typeof schemas;
export function parse(kind:string, data:unknown): {kind:Command; data:unknown} {
  if(!Object.hasOwn(schemas,kind)) throw new Error('Unknown command');
  return {kind:kind as Command,data:schemas[kind as Command].parse(data)};
}
function need<T>(value:T|undefined, error:string):T {if(value===undefined)throw new Error(error);return value;}
function card(s:State,candidate:string,priority:number,jobs:Job[]) {
  const cards=s.cards[candidate]??=([]);
  const current=cards.at(-1);
  const seat=need(s.seats[candidate],'No seat');
  const photo=s.people[candidate].photo;
  if(current?.seat===seat && current.photo===photo && current.status!=='revoked')return;
  if(current)current.status='revoked';
  const version=cards.length+1;
  cards.push({version,seat,photo,status:'queued'});
  jobs.push({queue:'cards',id:'card-'+candidate+'-'+version,priority,data:{candidate,cardVersion:version,seat,photo}});
}
export function allocate(s:State) {
  const choices=Object.values(s.centres).filter(c=>!c.closed).sort((a,b)=>a.id.localeCompare(b.id));
  const used=Object.fromEntries(choices.map(c=>[c.id,{all:0,accessible:0,scribes:0}]));
  function place(p:Candidate,c:Centre) {
    const u=used[c.id];
    s.seats[p.id]=c.id;u.all++;u.accessible+=Number(p.accessible);u.scribes+=Number(p.scribe);
  }
  for(const [person,seat] of Object.entries(s.seats))place(s.people[person],s.centres[seat]);
  const people=Object.values(s.people).filter(p=>(p.waived||s.paid[p.id])&&!s.seats[p.id])
    .sort((a,b)=>a.applied-b.applied||a.id.localeCompare(b.id));
  const districts=new Map<string,Centre[]>();
  for(const centre of choices) (districts.get(centre.district) ?? (districts.set(centre.district,[]),districts.get(centre.district)!)).push(centre);
  for(let preference=0;preference<3;preference++) for(const p of people) {
    if(s.seats[p.id])continue;
    const candidates=districts.get(p.districts[preference])??[];
    const c=candidates.find(c=>{
      const u=used[c.id];
      const reservedAccessible=c.accessible-u.accessible;
      const reservedScribes=c.scribes-u.scribes;
      return u.all<c.capacity && (!p.accessible||reservedAccessible>0) && (!p.scribe||reservedScribes>0)
        && (p.accessible||c.capacity-u.all>reservedAccessible)
        && (p.scribe||c.capacity-u.all>reservedScribes);
    });
    if(c)place(p,c);
  }
}
function scheduleScore(s:State,candidate:string,jobs:Job[]) {
  const sh=s.sheets[candidate],key=s.keys.at(-1);
  if(sh?.status==='ready' && key && s.attendance[candidate]?.present)jobs.push({queue:'score',id:'score-'+candidate+'-'+key.version+'-'+s.attendance[candidate].seq,priority:10,data:{candidate,key:key.version}});
}
export function trans(s:State,kind:Command,raw:unknown,at:number):Job[] {
  const jobs:Job[]=[];
  switch(kind) {
    case 'apply': {
      const p=schemas.apply.parse(raw);
      if(s.people[p.id])throw new Error('Candidate already exists');
      s.people[p.id]={...p,applied:at};break;
    }
    case 'centres': for(const c of schemas.centres.parse(raw)) {if(s.centres[c.id])throw new Error('Centre already exists');s.centres[c.id]=c;} break;
    case 'pay': {
      const d=schemas.pay.parse(raw);
      const p=need(s.people[d.candidate],'Unknown candidate');
      if(d.success && !p.waived && !s.paid[p.id])s.paid[p.id]=d.reference;
      break;
    }
    case 'allocate': {
      allocate(s);
      for(const p of Object.keys(s.seats))card(s,p,10,jobs);
      break;
    }
    case 'cancel': {
      const d=schemas.cancel.parse(raw);
      const c=need(s.centres[d.centre],'Unknown centre');
      if(c.closed) break;
      const displaced=Object.keys(s.seats).filter(p=>s.seats[p]===c.id);
      c.closed=true;
      for(const p of displaced)delete s.seats[p];
      allocate(s);
      for(const p of displaced){
        if(!s.seats[p])throw new Error('Insufficient replacement capacity');
        card(s,p,1,jobs);
        jobs.push({queue:'notifications',id:'move-'+p+'-'+s.cards[p].length,priority:1,data:{candidate:p,type:'rerouted'}});
      }
      break;
    }
    case 'photo': {
      const d=schemas.photo.parse(raw);
      need(s.people[d.candidate],'Unknown candidate').photo=d.photo;
      if(s.seats[d.candidate])card(s,d.candidate,1,jobs);
      break;
    }
    case 'cardReady': {
      const d=schemas.cardReady.parse(raw);
      const c=s.cards[d.candidate]?.at(-1);
      if(c?.version===d.version&&c.status==='queued'){c.object=d.object;c.status='ready';}
      break;
    }
    case 'attendance': {
      const d=schemas.attendance.parse(raw);
      need(s.people[d.candidate],'Unknown candidate');
      const prior=s.attendance[d.candidate];
      if(prior && prior.seq>=d.seq)break;
      s.attendance[d.candidate]={seq:d.seq,present:d.present};
      if(!d.present)for(const entries of Object.values(s.marks))delete entries[d.candidate];
      scheduleScore(s,d.candidate,jobs);
      break;
    }
    case 'chunk': {
      const d=schemas.chunk.parse(raw);
      const batch=s.batches[d.batch]??={total:d.total,chunks:{},complete:false};
      if(batch.total!==d.total||d.part>=d.total)throw new Error('Invalid part');
      if(batch.chunks[d.part]&&batch.chunks[d.part]!==d.checksum)throw new Error('Conflicting chunk');
      batch.chunks[d.part]=d.checksum;
      break;
    }
    case 'ingest': {
      const d=schemas.ingest.parse(raw);
      const b=need(s.batches[d.batch],'Missing manifest');
      if(b.complete)break;
      if(Object.keys(b.chunks).length!==b.total)throw new Error('Incomplete upload');
      for(const row of d.rows) {
        const seat=need(s.seats[row.candidate],'Unknown seat for sheet');
        if(s.centres[seat].shift!==row.shift)throw new Error('Wrong paper shift');
        const existing=s.sheets[row.candidate];
        if(existing && existing.object!==row.object)throw new Error('Conflicting sheet for candidate');
        if(!existing)s.sheets[row.candidate]={id:row.candidate,object:row.object,answers:row.answers,status:row.status,shift:row.shift};
        if(row.status==='corrupt')jobs.push({queue:'notifications',id:'corrupt-'+row.candidate,priority:1,data:{candidate:row.candidate,type:'operator-alert'}});
        scheduleScore(s,row.candidate,jobs);
      }
      b.complete=true;break;
    }
    case 'review': {
      const d=schemas.review.parse(raw);const sheet=need(s.sheets[d.candidate],'Missing sheet');
      if(sheet.status!=='review')throw new Error('Sheet is not in review');
      sheet.answers=d.answers;sheet.status='ready';scheduleScore(s,d.candidate,jobs);break;
    }
    case 'key':{
      const d=schemas.key.parse(raw);const version=s.keys.length+1;
      s.keys.push({version,shifts:d.shifts});s.marks[version]={};
      for(const candidate of Object.keys(s.sheets))scheduleScore(s,candidate,jobs);
      break;
    }
    case 'score': {
      const d=schemas.score.parse(raw);const key=need(s.keys[d.key-1],'Unknown key');
      const m=s.marks[key.version];
      const sh=s.sheets[d.candidate];
      if(m[d.candidate]||sh?.status!=='ready'||!s.attendance[d.candidate]?.present)break;
      let quarters=0,wrong=0;
      for(const [i,valid] of key.shifts[sh.shift].entries()){
        if(!valid.length){quarters+=4;continue;}
        const a=sh.answers[i];if(a===null)continue;
        if(valid.includes(a))quarters+=4;else {quarters--;wrong++;}
      }
      m[d.candidate]={candidate:d.candidate,sheet:sh.id,object:sh.object,shift:sh.shift,raw:quarters/4,wrong,key:key.version};break;
    }
    case 'objection': {
      const d=schemas.objection.parse(raw);
      need(s.people[d.candidate],'Unknown candidate');
      if(!s.keys.length)throw new Error('No provisional key');
      const key=[d.candidate,d.shift,d.question].join(':');
      s.objectives[key]??={...d,refunded:false};break;
    }
    case 'decide': {
      const d=schemas.decide.parse(raw);
      const o=need(s.objectives[[d.candidate,d.shift,d.question].join(':')],'Unknown objection');
      if(o.decision&&o.decision!==d.decision)throw new Error('Decision already final');
      o.decision=d.decision;o.refunded=d.decision==='upheld'&&o.paid;break;
    }
    case 'publish': {
      const d=schemas.publish.parse(raw);
      if(!d.key||d.key!==s.keys.length)throw new Error('Publication requires latest key');
      const prior=s.revisions.at(-1);
      if(prior && d.at<prior.at)throw new Error('Revision may not precede prior release');
      if(d.at<at)throw new Error('Publication time is in the past');
      const marks=Object.values(s.marks[d.key]), allSeats=Object.keys(s.seats);
      if(!allSeats.length||allSeats.some(p=>!s.attendance[p]||(s.attendance[p].present&&!s.marks[d.key][p])))throw new Error('Attendance or final scoring incomplete');
      const revision=s.revisions.length+1, results=merit(s,marks,revision,d.reason,d.quota);
      s.revisions.push({number:revision,at:d.at,reason:d.reason,results});
      jobs.push({queue:'projection',id:'publish-'+revision,priority:1,data:{revision,at:d.at,reason:d.reason,results}});
      for(const result of results)jobs.push({queue:'notifications',id:'result-'+revision+'-'+result.candidate,priority:10,
        data:{candidate:result.candidate,type:'result',revision,notBefore:d.at}});
      const before=new Set(prior?.results.filter(x=>x.selected).map(x=>x.candidate)??[]);
      const after=new Set(results.filter(x=>x.selected).map(x=>x.candidate));
      const changes=[...new Set([...before,...after])].filter(x=>before.has(x)!==after.has(x))
        .map(candidate=>({candidate,selected:after.has(candidate)}));
      if(changes.length)jobs.push({queue:'notifications',id:'department-'+revision,priority:5,
        data:{type:'department',revision,reason:d.reason,changes,notBefore:d.at}});
      break;
    }
    case 'notice': {
      const d=schemas.notice.parse(raw);s.notices[d.id+':'+d.channel]=d.delivery;break;
    }
  }
  return jobs;
}
function moments(m:Mark[]) {
  if(!m.length)return {mean:0,sd:0};
  const mean=m.reduce((t,v)=>t+v.raw,0)/m.length;
  return {mean,sd:Math.sqrt(m.reduce((t,v)=>t+(v.raw-mean)**2,0)/m.length)};
}
function merit(s:State,marks:Mark[],revision:number,reason:string,quota:number):Result[]{
  const all=moments(marks);
  const shifts=[1,2,3].map(sh=>moments(marks.filter(m=>m.shift===sh)));
  const prior=new Map(s.revisions.at(-1)?.results.map(x=>[x.candidate,x.score])??[]);
  return marks.map(x=>{
    const sh=shifts[x.shift-1];
    const score=Math.round((sh.sd?(x.raw-sh.mean)/sh.sd*all.sd+all.mean:all.mean)*100)/100;
    return {...x,normalisation:revision,score,revision,reason,previousScore:prior.get(x.candidate)??null};
  }).sort((a,b)=>b.score-a.score||a.wrong-b.wrong||s.people[a.candidate].dob.localeCompare(s.people[b.candidate].dob)||a.candidate.localeCompare(b.candidate))
    .map((x,i)=>({...x,rank:i+1,selected:i<quota}));
}
export function invariants(s:State) {
  for(const c of Object.values(s.centres)) {
    const seats=Object.entries(s.seats).filter(([,seat])=>seat===c.id).map(([p])=>s.people[p]);
    if((c.closed&&seats.length)||seats.length>c.capacity||seats.filter(p=>p.accessible).length>c.accessible||seats.filter(p=>p.scribe).length>c.scribes)throw new Error('Capacity invariant failed: '+c.id);
  }
  for(const [p,cards] of Object.entries(s.cards))if(cards.slice(0,-1).some(c=>c.status!=='revoked')||cards.at(-1)?.seat!==s.seats[p])throw new Error('Card invariant failed: '+p);
  for(const o of Object.values(s.objectives))if(o.refunded!==Boolean(o.decision==='upheld'&&o.paid))throw new Error('Refund invariant failed');
  for(const r of s.revisions)if(new Set(r.results.map(x=>x.candidate)).size!==r.results.length||r.results.some(x=>!x.object||!x.key||x.normalisation!==r.number))throw new Error('Result provenance invariant failed');
  return {candidates:Object.keys(s.people).length,seats:Object.keys(s.seats).length,sheets:Object.keys(s.sheets).length,revisions:s.revisions.length};
}
