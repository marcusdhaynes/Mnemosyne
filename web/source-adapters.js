/** Source adapters for the web path: locate exports and list media + sidecars.
 * No sidecar parsing or grouping here; pass the files to Spin's `resolveMedia`
 * in `web/formats/index.js`, which owns dates, Live/Motion Photos and bursts.
 */
import {mediaKind} from './organizer.js';

export const COMMIT_DEFAULT = 'album_only';

export function isSidecarName(name=''){
  const lower=String(name).toLowerCase().split(/[\\/]/).pop()||'';
  return lower.endsWith('.supplemental-metadata.json')
    || lower.endsWith('.supplemental-meta.json')
    || lower.endsWith('.json')
    || lower.endsWith('.xmp')
    || lower.endsWith('.aae')
    || (lower.endsWith('.html') && lower.includes('memories'));
}

export function virtualPathOf(file){
  return file.virtualPath||file.webkitRelativePath||file.name||'';
}

const GOOGLE_PHOTOS_NAMES=['google photos','google fotos','google foto'];

/** Takeout's per-file sidecar, including truncated names (`.supplemental-metada.json`, `.suppl.json`). */
export function isSupplementalMetadataName(lower){
  return lower.endsWith('.json')&&lower.includes('.suppl');
}
function isMediaJsonName(lower){
  return lower.endsWith('.json')&&!!mediaKind({name:lower.slice(0,-5),type:''});
}
function splitPath(p){
  return String(p).replaceAll('\\','/').split('/').filter(Boolean);
}
const startsWith=(comps,prefix)=>prefix.length<=comps.length&&prefix.every((c,i)=>comps[i]===c);

/** Find each export inside a list of file paths, anchored where it starts.
 * Mirrors `detect_export_regions` in crates/photo_sources/src/sources/export.rs.
 * A Takeout needs real Takeout signals (Google Photos layout, archive_browser.html or
 * Takeout JSON sidecars). Outer regions win. Returns [{prefix, kind}] where prefix is
 * the folder path ('' for the whole set) in its original spelling. */
export function detectExportRegions(paths){
  const cands=new Map();
  const spelled=new Map();
  const mark=(lowerComps,origComps,kind,strong)=>{
    const key=lowerComps.join('/');
    if(!spelled.has(key))spelled.set(key,origComps.join('/'));
    const c=cands.get(key)||{kind:null,confirmed:false,depth:lowerComps.length,comps:lowerComps};
    if(c.kind===null)c.kind=kind;
    else if(c.kind!==kind){
      if(c.confirmed||!strong){cands.set(key,c);return;}
      c.kind=kind;
    }
    c.confirmed=c.confirmed||strong;
    cands.set(key,c);
  };
  for(const p of paths){
    const orig=splitPath(p);
    if(!orig.length)continue;
    const comps=orig.map(c=>c.toLowerCase());
    const n=comps.length, name=comps[n-1], dirUpto=n-1;
    const at=(k)=>[comps.slice(0,k),orig.slice(0,k)];
    // Google Takeout
    for(let i=0;i<dirUpto;i++){
      const c=comps[i];
      if(c==='takeout'){
        const next=comps[i+1];
        const signal=(GOOGLE_PHOTOS_NAMES.includes(next)&&i+1<dirUpto)
          ||(i+2===n&&name==='archive_browser.html')
          ||isSupplementalMetadataName(name)||isMediaJsonName(name);
        mark(...at(i+1),'takeout',signal);
      }else if(GOOGLE_PHOTOS_NAMES.includes(c)&&(i===0||comps[i-1]!=='takeout')){
        const signal=isSupplementalMetadataName(name)||isMediaJsonName(name)||name==='metadata.json';
        mark(...at(i+1),'takeout',signal);
      }
    }
    if(isSupplementalMetadataName(name))mark(...at(n-1),'takeout',true);
    // Instagram
    for(let i=0;i<dirUpto;i++){
      const c=comps[i];
      if(c==='your_instagram_activity')mark(...at(i),'instagram',true);
      else if(c.includes('instagram'))mark(...at(i+1),'instagram',true);
      else if(c==='posts'&&i>0&&comps[i-1]==='media')mark(...at(i-1),'instagram',false);
    }
    if((name==='posts_1.json'||name==='media.json')&&n>=2&&(comps[n-2]==='media'||comps[n-2]==='content'))mark(...at(n-2),'instagram',true);
    // Facebook
    for(let i=0;i<dirUpto;i++){
      const c=comps[i];
      if(c==='your_facebook_activity'||c==='photos_and_videos')mark(...at(i),'facebook',true);
      else if(c.includes('facebook'))mark(...at(i+1),'facebook',true);
    }
    if(name==='your_posts.json')mark(...at(n>=2&&comps[n-2]==='posts'?n-2:n-1),'facebook',true);
    // Snapchat
    for(let i=0;i<dirUpto;i++){
      const c=comps[i];
      if(c.includes('snapchat'))mark(...at(i+1),'snapchat',true);
      else if(c==='memories')mark(...at(i),'snapchat',false);
    }
    if(name.startsWith('memories_history'))mark(...at(n>=2&&(comps[n-2]==='json'||comps[n-2]==='html')?n-2:n-1),'snapchat',true);
    // TikTok
    for(let i=0;i<dirUpto;i++)if(comps[i].includes('tiktok'))mark(...at(i+1),'tiktok',true);
    if(name.startsWith('user_data')&&name.endsWith('.json'))mark(...at(n-1),'tiktok',true);
  }
  const confirmed=[...cands.entries()].filter(([,c])=>c.confirmed&&c.kind).sort((a,b)=>a[1].depth-b[1].depth);
  const kept=[];
  for(const [key,c] of confirmed){
    if(kept.some(k=>startsWith(c.comps,k.comps)))continue;
    kept.push({key,comps:c.comps,kind:c.kind});
  }
  return kept.map(k=>({prefix:spelled.get(k.key)||'',kind:k.kind}));
}

function regionFor(path,regions){
  const comps=splitPath(path).map(c=>c.toLowerCase());
  let best=null,bestDepth=-1;
  for(const r of regions){
    const rc=splitPath(r.prefix).map(c=>c.toLowerCase());
    if(rc.length<comps.length&&startsWith(comps,rc)&&rc.length>bestDepth){best=r;bestDepth=rc.length;}
  }
  return best;
}

function wholeKind(paths,regions){
  if(!regions.length)return null;
  const root=regions.find(r=>r.prefix==='');
  if(root)return root.kind;
  if(regions.some(r=>r.kind!==regions[0].kind))return null;
  const outside=paths.some(p=>{
    const name=splitPath(p).pop()||'';
    const relevant=mediaKind({name,type:''})||isSidecarName(name);
    return relevant&&!regionFor(p,regions);
  });
  return outside?null:regions[0].kind;
}

/** The single export kind for the whole set of paths, or null for none or a mixed set.
 * Use `detectExportRegions` to label the parts of a mixed folder. */
export function detectExportKind(paths){
  return wholeKind(paths,detectExportRegions(paths));
}

function dirOf(path){
  const norm=String(path).replaceAll('\\','/');
  const i=norm.lastIndexOf('/');
  return i===-1?'':norm.slice(0,i);
}

function basename(path){
  return String(path).replaceAll('\\','/').split('/').pop()||'';
}

function sidecarFor(mediaPath, sidecarPaths){
  const name=basename(mediaPath);
  const stem=name.replace(/\.[^.]+$/,'');
  const parent=dirOf(mediaPath);
  const suffixes=[
    `${name}.json`,`${name}.supplemental-metadata.json`,`${name}.supplemental-meta.json`,
    `${stem}.json`,`${stem}.xmp`,`${name}.xmp`,`${stem}.aae`
  ];
  return sidecarPaths.filter(p=>dirOf(p)===parent && suffixes.some(s=>basename(p).toLowerCase()===s.toLowerCase()));
}

/** List media and sidecar records with export kind. Sidecar bodies are not read. */
export function enumerateImportFiles(files,{sidecars=[]}={}){
  const all=[...files,...sidecars];
  const paths=all.map(virtualPathOf);
  const regions=detectExportRegions(paths);
  const whole=wholeKind(paths,regions);
  // Each file gets the kind of the export it is actually inside (or none).
  const kindOf=path=>whole||regionFor(path,regions)?.kind||null;
  const sidecarFiles=all.filter(f=>isSidecarName(virtualPathOf(f)||f.name));
  const sidecarPaths=sidecarFiles.map(virtualPathOf);
  const media=files.filter(f=>mediaKind(f)||mediaKind({name:virtualPathOf(f),type:f.type||''}));
  const records=media.map(file=>{
    const path=virtualPathOf(file);
    return {
      file,
      name:file.name,
      path,
      role:'media',
      mediaKind:mediaKind(file)||mediaKind({name:path,type:file.type||''}),
      exportKind:kindOf(path),
      sidecarPaths:sidecarFor(path,sidecarPaths),
      bytes:file.size||0,
      format:null
    };
  });
  const sidecarRecords=sidecarFiles.map(file=>({
    file,name:file.name,path:virtualPathOf(file),role:'sidecar',mediaKind:null,
    exportKind:kindOf(virtualPathOf(file)),sidecarPaths:[],bytes:file.size||0,format:null
  }));
  return [...records,...sidecarRecords];
}

export const CLOUD_STUBS=[
  {id:'google-drive',name:'Google Drive',route:'Requires an approved OAuth client and the Google Drive API / Picker (drive.file). This build makes no network calls. Until configured, add a synced Drive folder or import a Google Takeout zip.'},
  {id:'google-photos',name:'Google Photos',route:'As of March 2025, Google Photos only lets a third-party app pick items one by one. A full library has to come in through Google Takeout. This build makes no network calls.'},
  {id:'onedrive',name:'OneDrive',route:'Requires a Microsoft Graph app registration. This build makes no network calls. Until configured, add a synced OneDrive folder as a folder source.'},
  {id:'dropbox',name:'Dropbox',route:'Requires a Dropbox app key and the Chooser or Files API. This build makes no network calls. Until configured, add a synced Dropbox folder as a folder source.'},
  {id:'apple-photos',name:'Apple Photos / iCloud',route:'iCloud has no public photos API. On Windows, add the iCloud for Windows synced folder (typically %USERPROFILE%\\\\iCloudPhotos\\\\Photos). Otherwise import an iCloud/Photos export. Native PhotoKit is a future macOS/iOS route.'}
];

export function connectCloud(id){
  const stub=CLOUD_STUBS.find(s=>s.id===id);
  if(!stub)throw new Error(`Unknown cloud source: ${id}`);
  const error=new Error(`${stub.name} is not connected in this build. ${stub.route}`);
  error.code='STUB';
  throw error;
}
