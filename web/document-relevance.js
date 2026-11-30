// Local lexical relevance; no semantic inference or remote calls.
const WORD=/[\p{L}\p{N}\p{M}]+/gu,SINGLE=/^[\p{L}\p{N}\p{M}]+$/u;
export function oneEdit(a,b){
 const x=[...a],y=[...b];if(Math.abs(x.length-y.length)>1)return false;
 if(x.length===y.length){const dif=[];for(let i=0;i<x.length;i++)if(x[i]!==y[i]){dif.push(i);if(dif.length>2)return false}return dif.length<=1||dif[1]===dif[0]+1&&x[dif[0]]===y[dif[1]]&&x[dif[1]]===y[dif[0]]}
 const short=x.length<y.length?x:y,long=x.length<y.length?y:x;let i=0,j=0,skip=0;while(i<short.length&&j<long.length){if(short[i]===long[j]){i++;j++}else{j++;if(++skip>1)return false}}return true;
}
export function prepareRelevance(groups,{fuzzy=false}={}){
 return groups.map(g=>g.map(t=>({...t,approx:fuzzy&&!t.negate&&SINGLE.test(t.text)&&[...t.text].length>=5&&[...t.text].length<=32})));
}
export function scoreDocument(prepared,text){
 if(!prepared.length)return 0;
 let tokens=null,words=null,best=null;const getWords=()=>{if(!words){tokens=text.match(WORD)||[];words=new Set(tokens)}return words};
 const scores=new Map();
 function positive(t){
  const key=JSON.stringify([t.text,t.approx]);if(scores.has(key))return scores.get(key);
  let score=null;
  if(text.includes(t.text)){
   const phrase=t.text.includes(' ');const whole=!phrase&&getWords().has(t.text);
   score=phrase?12:whole?8:5;
  }else if(t.approx){for(const w of getWords()){if(Math.abs(w.length-t.text.length)<=2&&oneEdit(t.text,w)){score=2;break}}}
  scores.set(key,score);return score;
 }
 for(const g of prepared){let sum=0,valid=true;const unique=new Set();for(const t of g){if(t.negate){if(text.includes(t.text)){valid=false;break}continue}const score=positive(t);if(score===null){valid=false;break}if(!unique.has(t.text)){unique.add(t.text);sum+=score}}
 if(valid&&(best===null||sum>best))best=sum}
 return best;
}
export function compareRelevance(a,b,scores){return (scores?.get(b.id)??0)-(scores?.get(a.id)??0)}
