import React,{useState,type FormEvent} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
type Admit={status:string;version?:number};
type Score={revision:number;score:number;rank:number;selected:boolean;reason:string;previousScore:number|null;raw:number;key:number;normalisation:number};
function App(){
  const [person,setPerson]=useState('demo-a'),[password,setPassword]=useState(''),[token,setToken]=useState('');
  const [card,setCard]=useState<Admit|null>(null),[scores,setScores]=useState<Score[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function request(path:string,key:string){const r=await fetch(path,{headers:{authorization:'Bearer '+key}});if(!r.ok)throw new Error('This information is temporarily unavailable.');return r;}
  async function refresh(key:string){
    const [admit,result]=await Promise.allSettled([request('/api/admit',key).then(x=>x.json()),request('/api/results',key).then(x=>x.json())]);
    setCard(admit.status==='fulfilled'?admit.value:null);setScores(result.status==='fulfilled'?result.value.results:[]);
    setError(admit.status==='rejected'||result.status==='rejected'?'Some information is temporarily unavailable. Try Refresh.':'');
  }
  async function login(e:FormEvent){
    e.preventDefault();setBusy(true);setError('');
    try{
      const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({candidate:person,password})});
      if(!r.ok)throw new Error('The candidate ID or access code is incorrect.');
      const {token:key}=await r.json();setPassword('');setToken(key);await refresh(key);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function download(){
    try{
      const blob=await (await request('/api/admit/download',token)).blob();
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ParikshaHub-Admit-Card.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){setError((e as Error).message);}
  }
  const latest=scores[0];
  return <><header><div className="wrap brand"><span className="monogram">P</span><div>ParikshaHub <small>Candidate portal</small></div></div></header><main className="wrap">
  <section className="intro"><p>Saptagiri State Recruitment Board · Demo</p><h1>Your exam, in one place.</h1><p>Check your admit card and see your published results.</p></section>
  {error&&<p className="error" role="alert">{error}</p>}
  {token?<><div className="bar"><strong>Candidate {person}</strong><button className="secondary" onClick={()=>void refresh(token)}>Refresh</button><button className="secondary" onClick={()=>{setToken('');setCard(null);setScores([]);setError('');}}>Sign out</button></div><div className="cards">
  <article><h2>Admit card</h2><p role="status">{card?.status==='ready'?'Ready to download':card?.status==='queued'?'Generation in progress':card?.status==='not allocated'?'A centre has not yet been assigned.':'Admit card status unavailable.'}</p>{card?.status==='ready'&&<button onClick={()=>void download()}>Download PDF</button>}</article>
  <article><h2>Result</h2>{latest?<><div className="metrics"><strong>{latest.score.toFixed(2)}<span>Score</span></strong><strong>{latest.rank}<span>Rank</span></strong></div><p>{latest.selected?'Selected':'Outside selection quota'} · Revision {latest.revision}</p><p>{latest.reason}</p>{latest.previousScore!==null&&<p>Previous score {latest.previousScore.toFixed(2)}</p>}<p className="muted">Raw {latest.raw.toFixed(2)} · Key {latest.key} · Normalisation {latest.normalisation}</p></>:<p role="status">No published results are available.</p>}</article>
  </div>{scores.length>1&&<article><h2>Revision history</h2><ul>{scores.map(s=><li key={s.revision}>Revision {s.revision} · {s.score.toFixed(2)} · {s.reason}</li>)}</ul></article>}</>:<article className="login"><h2>Candidate sign in</h2><form onSubmit={login}><label>Candidate ID<input value={person} onChange={e=>setPerson(e.target.value)} required autoComplete="username"/></label><label>Access code<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required autoComplete="current-password"/></label><button disabled={busy}>{busy?'Signing in…':'Sign in'}</button></form></article>}</main></>;
}
createRoot(document.getElementById('root')!).render(<App/>);
