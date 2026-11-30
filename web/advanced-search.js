import {SUBJECTS,subjectInventory,planSubjects} from './subject-vision.js';
import {interpretQuery,EXAMPLES} from './context-search.js';
import {contentInventory,planContent} from './content-index.js';
import {VISUAL_LABELS} from './visual-content.js';
import {prepareRelevance,scoreDocument} from './document-relevance.js';
import {searchSignatures} from './document-signatures.js';
import {findText,searchable,TEXT_KINDS,textEligible} from './document-text.js';
import {searchText} from './fingerprint.js';
import {mediaMatches} from './media.js';
import {personKey,personKeys} from './people-groups.js';
export const ADVANCED_KEY='advanced-search-presets-v1',MAX_PRESETS=50;
const lower=x=>x.trim().toLocaleLowerCase();
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
export function parseExpression(value){
 if(typeof value!=='string'||value.length>500)throw Error('Search expression exceeds 500 characters');
 const tokens=[];let i=0;
 while(i<value.length){
  if(/\s/.test(value[i])){i++;continue}
  if(value[i]==='"'){const end=value.indexOf('"',i+1);if(end<0)throw Error('Unclosed quoted phrase');const text=lower(value.slice(i+1,end));if(!text)throw Error('Empty phrase');tokens.push({term:text});i=end+1}
  else{let end=i;while(end<value.length&&!/\s|"/.test(value[end]))end++;const word=value.slice(i,end);i=end;
   if(['AND','OR','NOT'].includes(word))tokens.push({op:word});
   else if(word==='-'||word.startsWith('-')){tokens.push({op:'NOT'});if(word.length>1)tokens.push({term:lower(word.slice(1))})}
   else tokens.push({term:lower(word)});
  }
  if(tokens.length>80)throw Error('Maximum 80 expression tokens');
 }
 if(!tokens.length)return [];
 const groups=[[]];let negate=false,expect=true;
 for(const token of tokens){
  if(token.op==='NOT'){if(negate)throw Error('Repeated NOT');negate=true;expect=true;continue}
  if(token.op==='AND'||token.op==='OR'){
   if(expect||negate)throw Error('Expected search term before '+token.op);
   if(token.op==='OR')groups.push([]);expect=true;continue;
  }
  groups.at(-1).push({text:token.term,negate});negate=false;expect=false;
 }
 if(expect||negate)throw Error('Expression must end with a search term');
 return groups;
}
export function expressionMatches(groups,text){return !groups.length||groups.some(g=>g.every(t=>text.includes(t.text)!==t.negate))}
const enums={kind:['all','images','videos','shorts','long-videos','unknown-duration'],orientation:['any','landscape','portrait','square'],favorite:['any','yes','no'],tagMode:['all','any'],peopleMode:['all','any']};
const split=(v,max=20)=>{if(typeof v!=='string'||v.length>1000)throw Error('Invalid list');const list=[...new Set(v.split(',').map(lower).filter(Boolean))];if(list.length>max||list.some(x=>x.length>120))throw Error('Maximum 20 values, 120 characters each');return list.join(', ')};
const num=(v,label)=>{if(v===''||v===null||v===undefined)return null;if(typeof v!=='number'&&typeof v!=='string'||typeof v==='string'&&!/^\d+(\.\d+)?$/.test(v))throw Error('Invalid '+label);const n=Number(v);if(!Number.isFinite(n)||n<0||n>1e9)throw Error('Invalid '+label);return n};
const date=v=>{if(v===''||v===null||v===undefined)return '';if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T00:00:00Z'))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)throw Error('Invalid date');return v};
export function validateFilter(input={}){
 const out={subjectConcept:input.subjectConcept??'any',visualConcept:input.visualConcept??'any',hasDocument:input.hasDocument??'any',documentExpression:input.documentExpression??'',documentKind:input.documentKind??'all',documentMatch:input.documentMatch??'exact',documentOrder:input.documentOrder??'normal',expression:input.expression??'',tags:split(input.tags??''),excludeTags:split(input.excludeTags??''),people:split(input.people??''),camera:input.camera??'',source:input.source??'',album:input.album??'',from:date(input.from),to:date(input.to)};
 if(out.subjectConcept!=='any'&&!Object.hasOwn(SUBJECTS,out.subjectConcept))throw Error('Invalid subject category');
 if(out.visualConcept!=='any'&&!Object.hasOwn(VISUAL_LABELS,out.visualConcept)||!['any','yes'].includes(out.hasDocument))throw Error('Invalid content filter');
 parseExpression(out.expression);parseExpression(out.documentExpression);if(!Object.hasOwn(TEXT_KINDS,out.documentKind))throw Error('Invalid document category');if(!['exact','tolerant'].includes(out.documentMatch)||!['normal','relevance'].includes(out.documentOrder))throw Error('Invalid document search mode');
 for(const k of ['camera','source','album']){if(typeof out[k]!=='string'||out[k].length>250)throw Error('Invalid '+k);out[k]=out[k].trim()}
 for(const [key,values] of Object.entries(enums)){out[key]=input[key]??values[0];if(!values.includes(out[key]))throw Error('Invalid '+key)}
 for(const k of ['minMiB','maxMiB','minWidth','maxWidth','minHeight','maxHeight'])out[k]=num(input[k],k);
 for(const k of ['Width','Height'])for(const bound of ['min','max'])if(out[bound+k]!==null&&!Number.isInteger(out[bound+k]))throw Error('Resolution must use whole pixels');
 for(const k of ['MiB','Width','Height'])if(out['min'+k]!==null&&out['max'+k]!==null&&out['min'+k]>out['max'+k])throw Error('Minimum exceeds maximum');
 if(out.from&&out.to&&out.from>out.to)throw Error('Start date follows end date');
 return out;
}
const values=s=>s?s.split(', '):[];
const inRange=(v,min,max)=>min===null&&max===null||Number.isFinite(v)&&v>=0&&(min===null||v>=min)&&(max===null||v<=max);
const setMatches=(wanted,actual,mode)=>!wanted.length||(mode==='any'?wanted.some(t=>actual.has(t)):wanted.every(t=>actual.has(t)));
export function needsDocument(raw){return !!raw.documentExpression?.trim()||!!raw.documentKind&&raw.documentKind!=='all'||raw.hasDocument==='yes'}
export const needsDerived=f=>needsDocument(f)||!!f.visualConcept&&f.visualConcept!=='any'||!!f.subjectConcept&&f.subjectConcept!=='any';
export async function documentCandidates(db,rows,raw,cancelled=()=>false){const f=validateFilter(raw);if(!needsDerived(f))return null;let visual=null;if(f.visualConcept!=='any'){visual=planContent(rows,await contentInventory(db)).labels.get(f.visualConcept);if(cancelled())throw Error('Content search interrupted')}if(f.subjectConcept!=='any'){const {records}=await subjectInventory(db),subjects=planSubjects(rows,records).groups.get(f.subjectConcept);if(cancelled())throw Error('Subject search interrupted');if(visual){for(const id of visual)if(!subjects.has(id))visual.delete(id)}else visual=subjects}if(!needsDocument(f))return visual;const groups=parseExpression(f.documentExpression).map(g=>g.map(t=>({...t,text:searchable(t.text)})));const approximate=f.documentMatch==='tolerant',prepared=prepareRelevance(groups,{fuzzy:approximate}),score=approximate||f.documentOrder==='relevance'?text=>scoreDocument(prepared,text):null;const indexed=await searchSignatures(db,rows.filter(textEligible),{groups,kind:f.documentKind,normalize:searchable,score,approximate,cancelled});const result=indexed??await findText(db,rows,{kind:f.documentKind,predicate:text=>expressionMatches(groups,text),score,cancelled});if(result.cancelled)throw Error('Document search interrupted');if(visual)for(const id of result.ids)if(!visual.has(id)){result.ids.delete(id);result.scores?.delete(id)}Object.defineProperty(result.ids,'scores',{value:result.scores});return result.ids}
export function compileFilter(raw,documentIds=null){
 const f=validateFilter(raw),groups=parseExpression(f.expression),tags=values(f.tags),excluded=values(f.excludeTags),people=values(f.people).map(personKey);
 const from=f.from?Date.parse(f.from+'T00:00:00Z'):null,to=f.to?Date.parse(f.to+'T00:00:00Z')+86400000:null;
 const camera=lower(f.camera),source=lower(f.source),album=lower(f.album);
 return (p,albums)=>{
  if(needsDerived(f)&&!documentIds?.has(p.id))return false;
  if(p.trashed||!mediaMatches(p,f.kind)||f.favorite==='yes'&&!p.favorite||f.favorite==='no'&&p.favorite)return false;
  if((from!==null||to!==null)&&(!Number.isFinite(p.date)||from!==null&&p.date<from||to!==null&&p.date>=to))return false;
  if(!inRange(Number.isFinite(p.size)?p.size/1048576:NaN,f.minMiB,f.maxMiB)||!inRange(p.width,f.minWidth,f.maxWidth)||!inRange(p.height,f.minHeight,f.maxHeight))return false;
  if(f.orientation!=='any'){
   const w=p.width,h=p.height;if(!(Number.isFinite(w)&&Number.isFinite(h)&&w>0&&h>0))return false;
   if((w>h?'landscape':w<h?'portrait':'square')!==f.orientation)return false;
  }
  if(camera&&!lower([p.cameraMake,p.cameraModel].filter(Boolean).join(' ')).includes(camera))return false;
  if(source&&!(p.sources||[]).some(s=>lower(s.label+' '+s.path).includes(source)))return false;
  if(album&&!(p.albums||[]).some(id=>lower(albums.get(id)?.name||'').includes(album)))return false;
  if(groups.length&&!expressionMatches(groups,searchText(p,albums)))return false;
  if(tags.length||excluded.length||people.length){const actual=new Set((p.tags||[]).map(lower));if(!setMatches(tags,actual,f.tagMode)||excluded.some(t=>actual.has(t)))return false;
   const names=personKeys(p);if(!setMatches(people,names,f.peopleMode))return false}
  return true;
 }
}
export function validatePresets(rows){
 if(!Array.isArray(rows)||rows.length>MAX_PRESETS)throw Error('Maximum 50 presets');
 const ids=new Set(),names=new Set();
 return rows.map(r=>{if(!r||typeof r.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(r.id)||ids.has(r.id)||typeof r.name!=='string'||!r.name.trim()||r.name.trim().length>80||names.has(lower(r.name)))throw Error('Invalid or duplicate preset');ids.add(r.id);names.add(lower(r.name));return {id:r.id,name:r.name.trim(),filter:validateFilter(r.filter)}})
}
export async function readPresets(db){const t=db.transaction('settings'),p=done(t);try{const r=await req(t.objectStore('settings').get(ADVANCED_KEY));await p;return {token:r?.token??null,rows:validatePresets(r?.rows||[])}}catch(e){await p.catch(()=>{});throw e}}
export async function savePresets(db,expected,rows){const clean=validatePresets(rows),t=db.transaction('settings','readwrite'),p=done(t);try{const s=t.objectStore('settings'),old=await req(s.get(ADVANCED_KEY));if((old?.token??null)!==expected)throw Error('Presets changed in another tab; reopen search');const r={token:crypto.randomUUID(),rows:clean};s.put(r,ADVANCED_KEY);await p;return r}catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}}
export function wireAdvanced(db,{photos,albums,apply,index=null,recentSearches=null}){
 const $=id=>document.getElementById(id),dialog=$('advancedDialog'),status=$('advancedStatus'),select=$('advancedPreset');
 const keys=['subjectConcept','visualConcept','hasDocument','expression','documentExpression','documentKind','documentMatch','documentOrder','tags','excludeTags','people','camera','source','album','from','to','kind','orientation','favorite','tagMode','peopleMode','minMiB','maxMiB','minWidth','maxWidth','minHeight','maxHeight'];
 let record={token:null,rows:[]},working=false,timer=null,recent=[],previewEpoch=0;
 const historyKey='mnemosyne-advanced-recent-v1';
 function readRecent(){try{const r=JSON.parse(localStorage.getItem(historyKey)||'[]');return Array.isArray(r)?r.slice(0,20).filter(x=>{try{validateFilter(x.filter);return typeof x.name==='string'}catch{return false}}):[]}catch{return []}}
 function drawRecent(){const el=$('advancedRecent');el.replaceChildren(new Option('Recent searches',''));recent.forEach((x,i)=>el.add(new Option(x.name+' · '+new Date(x.at).toLocaleString(),String(i))))}
 function remember(filter,name){if(!recentSearches||needsDerived(filter))return;recent=recentSearches(readRecent(),filter,name);try{localStorage.setItem(historyKey,JSON.stringify(recent))}catch{}drawRecent()}
 function suggest(){if(!index)return;for(const k of ['tags','people','camera','source','album']){const el=$('advSuggest'+k[0].toUpperCase()+k.slice(1));el.replaceChildren();const prefix=field(k).value.split(',').at(-1)||'';for(const x of index.suggestions(k,prefix)){const opt=document.createElement('option');opt.value=['tags','people'].includes(k)&&field(k).value.includes(',')?field(k).value.slice(0,field(k).value.lastIndexOf(',')+1)+' '+x.value:x.value;el.append(opt)}}}
 const field=k=>$('adv'+k[0].toUpperCase()+k.slice(1)),draft=()=>validateFilter(Object.fromEntries(keys.map(k=>[k,field(k).value])));
 function fields(filter){const f=validateFilter(filter);for(const k of keys)field(k).value=f[k]??''}
 function preview(){clearTimeout(timer);const ticket=++previewEpoch;timer=setTimeout(async()=>{try{const f=draft(),a=albums(),rows=photos(),ids=await documentCandidates(db,rows,f,()=>ticket!==previewEpoch||!dialog.open);if(ticket!==previewEpoch||!dialog.open)return;let n=0;if(index){n=index.result(rows,a,f,'','new',ids).length;const counts=index.facets(rows,a,f,ids);$('advancedFacets').textContent=counts.photos+' photos · '+counts.videos+' videos · '+counts.favorites+' favorites · '+counts.landscape+' landscape · '+counts.portrait+' portrait · '+counts.square+' square';suggest()}else{const match=compileFilter(f,ids);for(const p of rows)if(match(p,a))n++}status.textContent=n.toLocaleString()+' matching media items'}catch(e){if(ticket===previewEpoch&&dialog.open)status.textContent=e.message}},200)}
 function controls(v){working=v;for(const id of ['advancedPreset','advancedApply','advancedSave','advancedDelete','advancedReset','advancedOpen','advancedClose'])$(id).disabled=v}
 function draw(id=''){select.replaceChildren(new Option('Custom search',''));for(const r of record.rows)select.add(new Option(r.name,r.id));select.value=id;$('advancedName').value=record.rows.find(r=>r.id===id)?.name||''}
 async function open(){if(working)return;dialog.showModal();controls(true);try{record=await readPresets(db);draw(select.value);recent=readRecent();drawRecent();index?.ensure(photos(),albums());preview()}catch(e){status.textContent=e.message}finally{controls(false)}}
 $('advancedOpen').onclick=open;$('settingsAdvanced').onclick=()=>{$('settingsOverview').close();open()};
 select.onchange=()=>{const r=record.rows.find(x=>x.id===select.value);$('advancedName').value=r?.name||'';fields(r?.filter||{});preview()};
 for(const k of keys)field(k).oninput=preview;
 $('advancedReset').onclick=()=>{draw();fields({});preview()};
 $('advancedApply').onclick=async()=>{if(working)return;controls(true);const ticket=++previewEpoch;clearTimeout(timer);try{const f=draft(),ids=await documentCandidates(db,photos(),f,()=>ticket!==previewEpoch||!dialog.open);if(!dialog.open||ticket!==previewEpoch)return;const name=select.value?record.rows.find(x=>x.id===select.value)?.name:'Advanced search';remember(f,name);dialog.close();apply(f,name,ids)}catch(e){status.textContent=e.message}finally{controls(false)}};
 $('advancedSave').onclick=async()=>{if(working)return;controls(true);try{const filter=draft(),id=select.value||crypto.randomUUID(),name=$('advancedName').value,rows=[...record.rows.filter(r=>r.id!==id),{id,name,filter}];record=await savePresets(db,record.token,rows);draw(id);status.textContent='Search preset saved'}catch(e){status.textContent=e.message}finally{controls(false)}};
 $('advancedDelete').onclick=async()=>{if(working||!select.value||!confirm('Delete this search preset? Media are unchanged.'))return;controls(true);try{record=await savePresets(db,record.token,record.rows.filter(r=>r.id!==select.value));draw();status.textContent='Search preset deleted'}catch(e){status.textContent=e.message}finally{controls(false)}};
 $('advancedRecent').onchange=()=>{const value=$('advancedRecent').value;if(value==='')return;const r=recent[Number(value)];if(r){draw();fields(r.filter);preview()}};
 $('advancedClearRecent').onclick=()=>{recent=[];try{localStorage.removeItem(historyKey)}catch{}drawRecent();status.textContent='Recent searches cleared'};
 window.addEventListener('mnemosyne-text-changed',()=>{if(dialog.open)preview()});window.addEventListener('mnemosyne-subject-changed',()=>{if(dialog.open)preview()});
 dialog.addEventListener('close',()=>{previewEpoch++;clearTimeout(timer)});
 for(const [id,label] of Object.entries(SUBJECTS))$('advSubjectConcept').add(new Option(label,id));
 for(const [id,label] of Object.entries(VISUAL_LABELS))$('advVisualConcept').add(new Option(label,id));
 for(const example of EXAMPLES)$('contextExamples').add(new Option(example,example));
 $('contextExamples').onchange=()=>{$('contextPhrase').value=$('contextExamples').value};
 $('contextInterpret').onclick=()=>{if(working)return;try{const r=interpretQuery($('contextPhrase').value),f=validateFilter(r.filter);draw();fields(f);$('contextExplanation').textContent=r.explanations.join(' · ')+' — Review filters, then apply.';preview()}catch(e){$('contextExplanation').textContent=e.message}};
 dialog.addEventListener('close',()=>{$('contextPhrase').value='';$('contextExamples').value='';$('contextExplanation').textContent=''});
 dialog.addEventListener('focusin',suggest);
 fields({});
}
