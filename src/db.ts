import { mkdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';
export type Session = { query: <T=Record<string, unknown>>(statement:string,params?:unknown[])=>Promise<{rows:T[]}> };
export type DB = {transaction:<T>(fn:(s:Session)=>Promise<T>)=>Promise<T>; session:Session; close:()=>Promise<void>};
const migration=await readFile(new URL('../drizzle/001_initial.sql',import.meta.url),'utf8');
export async function connect(url?:string,local?:string):Promise<DB>{
  if(url){
    const pool=new pg.Pool({connectionString:url,max:10});
    await drizzle(pool).execute(sql.raw(migration));
    const session:Session={query:(s,p)=>pool.query(s,p) as never};
    return {session,close:()=>pool.end(),transaction:async fn=>{
      const c=await pool.connect();
      try {
        await c.query('BEGIN');
        const result=await fn({query:(s,p)=>c.query(s,p) as never});
        await c.query('COMMIT');return result;
      }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
    }};
  }
  if(local)await mkdir(local,{recursive:true});
  const db=new PGlite(local);
  await db.exec(migration);
  return {session:db as Session,close:()=>db.close(),transaction:fn=>db.transaction(tx=>fn(tx as Session))};
}
