import {pathToFileURL} from 'node:url';
export function validatePublished({buildText,workerText,expected}){
 if(!/^[a-f0-9]{40}$/.test(expected))throw Error('Invalid expected commit');
 const match=/^export const build = (\{[^\n]+\});\s*$/.exec(buildText);
 if(!match)throw Error('Unexpected build metadata format');
 const info=JSON.parse(match[1]);if(info.commit!==expected||info.channel!=='beta'||info.schema!==2)throw Error('Published build metadata differs from expected beta commit');
 if(!new RegExp("iris-shell-v\\d+-"+expected+"['\"]").test(workerText))throw Error('Published worker cache stamp differs');
 return info;
}
export async function verifyPublished(base,expected,{attempts=12,delay=10000,fetcher=fetch}={}){
 const root=new URL(base.endsWith('/')?base:base+'/');if(root.protocol!=='https:')throw Error('Expected HTTPS deployment URL');
 let error;
 for(let i=0;i<attempts;i++){
  try{
   const read=async path=>{const url=new URL(path,root);url.searchParams.set('verify',expected+'-'+i);const response=await fetcher(url,{cache:'no-store',signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error(path+' HTTP '+response.status);return response.text()};
   const [buildText,workerText]=await Promise.all([read('build-info.js'),read('sw.js')]);
   return validatePublished({buildText,workerText,expected});
  }catch(e){error=e;if(i+1<attempts)await new Promise(r=>setTimeout(r,delay))}
 }
 throw Error('Unable to verify live deployment: '+error?.message);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const info=await verifyPublished(process.argv[2],process.argv[3]);console.log(JSON.stringify({verified:true,...info}))}
