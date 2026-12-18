import { Queue, Worker, type Job } from 'bullmq';
export const queues=['cards','score','projection','notifications'] as const;
export type QueueName=typeof queues[number];
export function redis(){
  const u=new URL(process.env.REDIS_URL??'redis://localhost:6379');
  return {host:u.hostname,port:Number(u.port||6379),password:u.password||undefined,maxRetriesPerRequest:null};
}
export function producer(queue:QueueName){return new Queue(queue,{connection:redis()});}
export function consumer(queue:QueueName,work:(job:Job<Record<string,unknown>>)=>Promise<void>){
  const w=new Worker<Record<string,unknown>>(queue,work,{connection:redis(),concurrency:Number(process.env.CONCURRENCY??4),lockDuration:6000,stalledInterval:3000,maxStalledCount:5,
    ...(queue==='notifications'?{limiter:{max:100,duration:1000}}:{})});
  w.on('error',e=>console.error(queue,e.message));
  w.on('failed',(j,e)=>console.error(JSON.stringify({queue,id:j?.id,trace:j?.data.trace,attempt:j?.attemptsMade,error:e.message})));
  return w;
}
