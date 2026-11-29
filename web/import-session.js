export const IMPORT_KEY='import-session-v1';
export const BATCH_FILES=8,BATCH_BYTES=32*1024*1024;
export function mustFlush(batch,bytes,nextBytes){
 return batch.length>0&&(batch.length>=BATCH_FILES||bytes+nextBytes>BATCH_BYTES);
}
export function beginSession(old,{token,label,resume,now}){
 if(typeof token!=='string'||!token||typeof label!=='string'||!label)throw Error('Invalid import source');
 if(resume&&(!old||!['running','paused','interrupted','issues'].includes(old.state)||old.label!==label))throw Error('Reselect the same source to resume');
 return {token,label,state:'running',attempt:resume?old.attempt+1:1,started:resume?old.started:now,updated:now,scanned:0,added:0,duplicates:0,failed:0,previousAdded:resume?old.previousAdded+old.added:0};
}
export function advanceSession(session,token,delta,now){
 if(!session||session.token!==token||session.state!=='running')throw Error('Import session changed in another tab');
 for(const k of ['added','duplicates','failed'])if(!Number.isSafeInteger(delta[k])||delta[k]<0)throw Error('Invalid import counts');
 return {...session,updated:now,scanned:session.scanned+delta.added+delta.duplicates+delta.failed,added:session.added+delta.added,duplicates:session.duplicates+delta.duplicates,failed:session.failed+delta.failed};
}
export function endSession(session,token,state,now){
 if(!session||session.token!==token||session.state!=='running'||!['finished','paused','interrupted','issues'].includes(state))throw Error('Import session changed in another tab');
 return {...session,state,updated:now};
}
export function resumable(session){return !!session&&['running','paused','interrupted','issues'].includes(session.state)}
