import {pathToFileURL} from 'node:url';
class PropagationError extends Error {}
export function validatePublished({buildText,workerText,expected}){
 if(!/^[a-f0-9]{40}$/.test(expected))throw Error('Invalid expected commit');
 const match=/^export const build = (\{[^\n]+\});\s*$/.exec(buildText);
 if(!match)throw Error('Unexpected build metadata format');
 const info=JSON.parse(match[1]);
 if(!info||typeof info.version!=='string'||!/^([a-f0-9]{40}|local-development)$/.test(info.commit)||!['development','beta','stable'].includes(info.channel)||!Number.isInteger(info.schema))throw Error('Invalid build metadata fields');
 const worker=/^const CACHE=(['"])iris-shell-v\d+-([a-f0-9]{40}|local-development)\1;/.exec(workerText);
 if(!worker)throw Error('Unexpected worker cache declaration');
 if(info.commit!==expected||worker[2]!==expected)throw new PropagationError('Published revision has not propagated');
 if(info.channel!=='beta'||info.schema!==2)throw Error('Published build metadata differs from expected beta schema or channel');
 return info;
}
export async function verifyPublished(base,expected,{attempts=12,delay=10000,fetcher=fetch}={}){
 const root=new URL(base.endsWith('/')?base:base+'/');
 if(root.protocol!=='https:'||root.username||root.password||root.search||root.hash)throw Error('Expected plain HTTPS deployment URL');
 if(!/^[a-f0-9]{40}$/.test(expected)||!Number.isInteger(attempts)||attempts<1||attempts>12||!Number.isFinite(delay)||delay<0||delay>10000)throw Error('Invalid publication verification policy');
 let error;
 for(let i=0;i<attempts;i++){
  const read=async path=>{
   const url=new URL(path,root);url.searchParams.set('verify',expected+'-'+i);
   let response;
   try{response=await fetcher(url,{cache:'no-store',signal:AbortSignal.timeout(15000)});}
   catch(e){if(e instanceof TypeError||['TimeoutError','AbortError'].includes(e?.name))throw new PropagationError(path+' network request failed: '+e.message);throw e;}
   if(response.url&&new URL(response.url).origin!==root.origin)throw Error(path+' redirected outside deployment origin');
   if(!response.ok){const message=path+' HTTP '+response.status;if([404,408,429].includes(response.status)||response.status>=500&&response.status<=599)throw new PropagationError(message);throw Error(message);}
   try{return await response.text();}
   catch(e){if(e instanceof TypeError||['TimeoutError','AbortError'].includes(e?.name))throw new PropagationError(path+' response transfer failed: '+e.message);throw e;}
  };
  try{
   const results=await Promise.allSettled([read('build-info.js'),read('sw.js')]);
   const failures=results.filter(r=>r.status==='rejected').map(r=>r.reason);
   if(failures.length)throw failures.find(e=>!(e instanceof PropagationError))??failures[0];
   return validatePublished({buildText:results[0].value,workerText:results[1].value,expected});
  }catch(e){if(!(e instanceof PropagationError))throw e;error=e;if(i+1<attempts)await new Promise(r=>setTimeout(r,delay));}
 }
 throw Error('Unable to verify live deployment: '+error?.message);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const info=await verifyPublished(process.argv[2],process.argv[3]);console.log(JSON.stringify({verified:true,...info}))}
