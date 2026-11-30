import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export function checkRegister(register){
 const rows=register?.requirements;if(!Array.isArray(rows)||rows.length!==125)throw Error('Audit must have 125 requirements');
 const ids=new Set(),counts={P0:0,P1:0,P2:0},verified={P0:0,P1:0,P2:0};
 for(const r of rows){if(!/^(0[1-9]|1[0-8])\.\d{2}$/.test(r.id)||ids.has(r.id)||!Object.hasOwn(counts,r.priority)||!['F','N'].includes(r.kind)||!r.title?.trim()||!r.acceptance?.trim()||!r.remaining?.trim()||r.page!==Number(r.id.slice(0,2))+4)throw Error('Invalid audit row '+r.id);
 ids.add(r.id);counts[r.priority]++;if(!['open','implemented-unverified','blocked','failed','verified','not-applicable'].includes(r.status)||!Array.isArray(r.evidence))throw Error('Invalid status or evidence '+r.id);
 if(r.status==='verified'){if(!r.evidence.length||r.evidence.some(e=>!(/^[a-f0-9]{40}$/.test(e.sha)&&Number.isSafeInteger(e.run)&&e.run>0&&e.url==='https://github.com/marcusdhaynes/Mnemosyne/actions/runs/'+e.run&&typeof e.scope==='string'&&e.scope.trim())))throw Error('Verified row lacks exact-SHA run evidence: '+r.id);verified[r.priority]++}
 if(r.status==='not-applicable'&&!r.evidence.some(e=>e.scope?.trim()))throw Error('Not-applicable row lacks documented scope '+r.id);
 }
 if(counts.P0!==73||counts.P1!==43||counts.P2!==9)throw Error('Baseline priority counts changed');
 return {total:rows.length,verified:Object.values(verified).reduce((a,b)=>a+b,0),counts,verifiedByPriority:verified};
}
export function checkGate(workflow){const deploy=workflow.split('\n  deploy:\n')[1]?.split('\n  publish-beta:\n')[0],publish=workflow.split('\n  publish-beta:\n')[1];if(!deploy?.includes('needs: [qualify-release]')||!publish?.includes('needs: [qualify-release]')||!workflow.includes('needs: [web, native]'))throw Error('Publication gate must require complete native and web qualification')}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const summary=checkRegister(JSON.parse(readFileSync('docs/audit-register.json','utf8')));checkGate(readFileSync('.github/workflows/verify.yml','utf8'));console.log(JSON.stringify({audit:summary,publicationGate:'full qualification required'}))}
