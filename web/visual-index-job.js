import {eligible,visualMetadata,validFingerprint} from './visual-fingerprint.js';
export const VISUAL_JOB_KEY='visual-index-job-v1',VISUAL_BATCH=8;
export function beginVisualJob(old,token,now){
 if(typeof token!=='string'||!token||!Number.isFinite(now))throw Error('Invalid visual indexing session');
 return {token,state:'running',started:now,updated:now,indexed:0,excluded:0,skipped:0};
}
export function advanceVisualJob(job,token,counts,now){
 if(!job||job.token!==token||job.state!=='running')throw Error('Visual indexing session changed in another tab');
 for(const k of ['indexed','excluded','skipped'])if(!Number.isSafeInteger(counts[k])||counts[k]<0)throw Error('Invalid checkpoint counts');
 return {...job,updated:now,indexed:job.indexed+counts.indexed,excluded:job.excluded+counts.excluded,skipped:job.skipped+counts.skipped};
}
export function finishVisualJob(job,token,state,now){
 if(!['paused','finished','interrupted'].includes(state))throw Error('Invalid visual indexing state');
 return {...advanceVisualJob(job,token,{indexed:0,excluded:0,skipped:0},now),state};
}
export function visualBatch(rows,entries){
 if(!Array.isArray(entries)||!entries.length||entries.length>VISUAL_BATCH||new Set(entries.map(e=>e.id)).size!==entries.length)throw Error('Invalid visual indexing batch');
 const patches=[],counts={indexed:0,excluded:0,skipped:0};
 for(const entry of entries){
  const p=rows.get(entry.id),meta=visualMetadata(entry.meta);
  if(!meta.visualFingerprint&&!meta.visualStatus)throw Error('Invalid visual fingerprint result');
  if(!eligible(p)){counts.skipped++;continue}
  patches.push({...p,...meta});
  if(validFingerprint(meta.visualFingerprint))counts.indexed++;else counts.excluded++;
 }
 return {patches,counts};
}
export function pendingVisualIds(rows){return rows.filter(eligible).map(p=>p.id)}
