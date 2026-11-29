export const COLORS=['none','red','orange','yellow','green','blue','purple','gray'];
export function classification(p){
 const rating=p.rating===undefined?0:p.rating,color=p.color===undefined?'none':p.color,archived=p.archived===undefined?false:p.archived;
 if(!Number.isInteger(rating)||rating<0||rating>5||!COLORS.includes(color)||typeof archived!=='boolean')throw Error('Invalid media classification');
 return {rating,color,archived};
}
export function optionalClassification(p){
 const clean=classification(p),out={};
 for(const k of Object.keys(clean))if(p[k]!==undefined)out[k]=clean[k];
 return out;
}
export function classificationMatches(p,view){
 if(view==='trash')return true;
 if(view==='archive')return p.archived===true;
 if(p.archived===true)return false;
 if(view.startsWith('rating:'))return /^[0-5]$/.test(view.slice(7))&&(p.rating??0)===Number(view.slice(7));
 if(view.startsWith('color:'))return COLORS.includes(view.slice(6))&&(p.color??'none')===view.slice(6);
 return true;
}
export function classificationAction(type,value){
 if(type==='classify')return classification(value);
 if(type==='rating')return {rating:classification({rating:typeof value==='string'&&/^[0-5]$/.test(value)?Number(value):value}).rating};
 if(type==='color')return {color:classification({color:value}).color};
 if(type==='archive'||type==='unarchive')return {archived:type==='archive'};
 return null;
}
