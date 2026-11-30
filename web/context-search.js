// Deliberately constrained English phrase grammar; unsupported intent is rejected.
export const CONCEPTS={bright:'bright',dark:'dark',colorful:'colorful',monochrome:'monochrome',detailed:'detailed',smooth:'smooth','low color':'monochrome','high detail':'detailed','low detail':'smooth','possible screenshot':'screenshot','possible document':'document','text-like':'text'};
const SUBJECT_PHRASES={'cats':'cats','dogs':'dogs','other animals':'animals','vehicles':'vehicles','food and drink':'food','plants and flowers':'plants','natural scenery':'nature','everyday objects':'objects'};
export const EXAMPLES=['bright photos from 2024','favorite landscape photos; with "Ann"','receipts; containing "total"','videos from last month','possible screenshots; from 2025','photos; in album "Travel"','cats from 2024'];
const iso=d=>d.toISOString().slice(0,10);
function yearRange(y){return [y+'-01-01',y+'-12-31']}
function monthRange(y,m){const a=new Date(Date.UTC(y,m,1)),b=new Date(Date.UTC(y,m+1,0));return [iso(a),iso(b)]}
export function interpretQuery(raw,now=new Date()){
 if(typeof raw!=='string'||raw.trim().length<1||raw.length>500)throw Error('Enter a phrase of 1–500 characters');
 if(!(now instanceof Date)||!Number.isFinite(now.getTime()))throw Error('Invalid search date');
 const filter={},explanations=[];
 function set(k,v,label){if(filter[k]!==undefined&&filter[k]!==v)throw Error('Conflicting '+k+' filters');filter[k]=v;if(!explanations.includes(label))explanations.push(label)}
 function range(a,b,label){set('from',a,label);set('to',b,label)}
 function dateClause(clause){
  let m=/^(?:from|in)\s+((?:19|20)\d{2})$/i.exec(clause);if(m){range(...yearRange(m[1]),'Year '+m[1]+' (UTC)');return true}
  m=/^(?:from|in)\s+((?:19|20)\d{2})-(0[1-9]|1[0-2])$/i.exec(clause);if(m){range(...monthRange(+m[1],+m[2]-1),'Month '+m[1]+'-'+m[2]+' (UTC)');return true}
  m=/^(?:from|in)\s+(this|last)\s+(month|year)$/i.exec(clause);if(m){const prior=m[1].toLowerCase()==='last'?1:0,y=now.getUTCFullYear(),unit=m[2].toLowerCase();if(unit==='year')range(...yearRange(String(y-prior)),m[1]+' year (UTC)');else range(...monthRange(y,now.getUTCMonth()-prior),m[1]+' month (UTC)');return true}
  m=/^(after|before|on)\s+(\d{4}-\d{2}-\d{2})$/i.exec(clause);if(m){const d=new Date(m[2]+'T00:00:00Z');if(!Number.isFinite(d.getTime())||iso(d)!==m[2])throw Error('Invalid calendar date');const verb=m[1].toLowerCase();if(verb==='on')range(m[2],m[2],'On '+m[2]);else if(verb==='after'){d.setUTCDate(d.getUTCDate()+1);set('from',iso(d),'After '+m[2]+' (exclusive)')}else{d.setUTCDate(d.getUTCDate()-1);set('to',iso(d),'Before '+m[2]+' (exclusive)')}return true}
  return false;
 }
 function quoted(clause){const m=/^(with|containing|in album|from source|taken with|tagged|named)\s+"([^"]{1,120})"$/i.exec(clause);if(!m)return false;const v=m[2].trim();if(!v)throw Error('Empty quoted value');const verb=m[1].toLowerCase(),map={'with':'people','containing':'documentExpression','in album':'album','from source':'source','taken with':'camera','tagged':'tags','named':'expression'};if(['with','tagged'].includes(verb)&&v.includes(','))throw Error('Use one name or tag per clause');set(map[verb],['containing','named'].includes(verb)?'"'+v+'"':v,(verb==='named'?'Metadata contains':verb)+': '+v);return true}
 for(let clause of raw.split(';').map(s=>s.trim()).filter(Boolean)){
  if(dateClause(clause)||quoted(clause))continue;
  const suffix=/^(.*?)\s+((?:from|in)\s+(?:(?:19|20)\d{2}(?:-(?:0[1-9]|1[0-2]))?|(?:this|last)\s+(?:month|year)))$/i.exec(clause);
  if(suffix){if(!dateClause(suffix[2]))throw Error('Unsupported date phrase');clause=suffix[1]}
  let rest=clause.toLowerCase().replace(/\s+/g,' ').replace(/^(?:show me|find|show)\s+/,'');
  if(/^favorites?$/.test(rest)){set('favorite','yes','Favorites');continue}
  if(rest.startsWith('favorite ')){set('favorite','yes','Favorites');rest=rest.slice(9)}
  const orientation=/^(landscape|portrait|square)\s+/.exec(rest);if(orientation){set('orientation',orientation[1],'Orientation: '+orientation[1]);rest=rest.slice(orientation[0].length)}
  const type=/^(?:photos?|images?|pictures?)$/.test(rest)?'images':/^videos?$/.test(rest)?'videos':/^short videos?$/.test(rest)?'shorts':/^long videos?$/.test(rest)?'long-videos':null;
  if(type){set('kind',type,'Media: '+type);continue}
  const doc=/^(receipts?|invoices?|documents?|transcriptions?)$/.exec(rest);if(doc){set('kind','images','Media: images');set('documentKind',rest.startsWith('receipt')?'receipt':rest.startsWith('invoice')?'invoice':rest.startsWith('document')?'document':'all','Document category: '+rest);if(rest.startsWith('transcription'))set('hasDocument','yes','Visible nonempty text');continue}
  if(Object.hasOwn(SUBJECT_PHRASES,rest)){set('kind','images','Media: images');set('subjectConcept',SUBJECT_PHRASES[rest],'Model subject suggestion: '+rest);continue}
  let concept=rest.replace(/\s+(?:photos?|images?|pictures?)$/,'');if(concept==='possible screenshots')concept='possible screenshot';if(concept==='possible documents')concept='possible document';
  if(Object.hasOwn(CONCEPTS,concept)){set('kind','images','Media: images');set('visualConcept',CONCEPTS[concept],'Pixel-analysis suggestion: '+concept);continue}
  throw Error('Unsupported phrase: '+clause+'. Try a suggested phrase or use Advanced Search directly.');
 }
 if(!explanations.length)throw Error('No recognized search clauses');
 return {filter,explanations};
}
