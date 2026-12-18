import {performance} from 'node:perf_hooks';
import {sign} from './work.js';
const base=process.env.READ_URL??'http://localhost:8080';
const total=Number(process.argv[2]??1000), concurrency=Number(process.argv[3]??20);
const p=process.argv[4]??'demo-a', token=p+'.'+sign('candidate:'+p);
const times:number[]=[];let errors=0,next=0;
const start=performance.now();
await Promise.all(Array.from({length:concurrency},async()=>{
  while(next++<total){
    const t=performance.now();
    try{
      const r=await fetch(base+'/api/results',{headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(5000)});
      if(!r.ok||!(await r.json() as {results:unknown[]}).results.length)errors++;
    }catch{errors++;}
    times.push(performance.now()-t);
  }
}));
const duration=(performance.now()-start)/1000;
times.sort((a,b)=>a-b);
const quantile=(q:number)=>+times[Math.max(0,Math.ceil(times.length*q)-1)].toFixed(2);
console.log(JSON.stringify({total,concurrency,errors,seconds:+duration.toFixed(2),rps:+(total/duration).toFixed(1),p50Ms:quantile(.5),p95Ms:quantile(.95),p99Ms:quantile(.99)}));
if(errors)process.exitCode=1;
