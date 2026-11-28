export const SHORT_MS=180000;
export const isVideo=f=>/^video\//i.test(f.type||'')||/\.(mp4|mov|m4v|mkv|webm|avi|mpeg|mpg|3gp|mts|m2ts|wmv)$/i.test(f.name||'');
export function videoDuration(value){return Number.isFinite(value)&&value>0&&value<=315576000?Math.round(value*1000):null}
export function durationLabel(ms){if(!Number.isSafeInteger(ms)||ms<=0)return 'Unknown duration';const s=Math.floor(ms/1000),h=Math.floor(s/3600),m=Math.floor(s/60)%60;return (h?h+':':'')+String(m).padStart(2,'0')+':'+String(s%60).padStart(2,'0')}
export function mediaMatches(p,view){const video=p.kind==='video'||(!p.kind&&isVideo(p)),known=video&&Number.isSafeInteger(p.durationMs)&&p.durationMs>0;
 if(view==='images')return !video;
 if(view==='videos')return video;
 if(view==='shorts')return known&&p.durationMs<=SHORT_MS;
 if(view==='long-videos')return known&&p.durationMs>SHORT_MS;
 if(view==='unknown-duration')return video&&!known;
 return true;
}
// Browser decoding is best effort; unsupported media is still catalogued.
export async function inspectVideo(file,{timeoutMs=12000}={}){
 const video=document.createElement('video'),url=URL.createObjectURL(file);let thumb=null;
 const info={kind:'video',durationMs:null,width:null,height:null};
 function waitFor(event,action){return new Promise((resolve,reject)=>{let timer;const cleanup=()=>{clearTimeout(timer);video.removeEventListener(event,ok);video.removeEventListener('error',bad)};const ok=()=>{cleanup();resolve()};const bad=()=>{cleanup();reject(new Error('Video decode unavailable'))};video.addEventListener(event,ok,{once:true});video.addEventListener('error',bad,{once:true});timer=setTimeout(bad,timeoutMs);try{action()}catch{bad()}})}
 try{
  video.preload='auto';video.muted=true;video.playsInline=true;
  await waitFor('loadedmetadata',()=>{video.src=url;video.load()});
  info.durationMs=videoDuration(video.duration);
  if(video.videoWidth>0&&video.videoHeight>0){info.width=video.videoWidth;info.height=video.videoHeight;}
  if(video.readyState<2)await waitFor('loadeddata',()=>{});
  if(info.width&&info.height){const c=document.createElement('canvas'),k=Math.min(1,320/Math.max(info.width,info.height));c.width=Math.max(1,Math.round(info.width*k));c.height=Math.max(1,Math.round(info.height*k));c.getContext('2d').drawImage(video,0,0,c.width,c.height);thumb=await new Promise(resolve=>c.toBlob(resolve,'image/webp',.75));}
 }catch{}finally{video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url)}
 return {info,thumb};
}
