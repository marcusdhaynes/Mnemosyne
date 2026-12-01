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
export function checkGate(workflow){
 const block=name=>workflow.split('\n  '+name+':\n')[1]?.split(/\n  [a-z][a-z-]+:\n/)[0]||'';
 const deploy=block('deploy'),publish=block('publish-beta'),native=block('qualify-release'),web=block('qualify-web-hotfix'),hotfix=block('deploy-web-hotfix');
 if(!deploy.includes('needs: [qualify-release, qualify-web-hotfix]')||!publish.includes('needs: [qualify-release]')||!native.includes('needs: [web, native]'))throw Error('Full native release qualification must remain intact');
 if(!web.includes('needs: [web]')||!web.includes('git diff --no-renames --name-only -z')||!web.includes('git diff --quiet "$BASELINE" "$GITHUB_SHA" -- mobile')||!web.includes('.conclusion == "success"')||!web.includes('46539112632')||!web.includes('82bead67e628198d4d794b457afc658b8766e293')||!hotfix.includes('needs: [web, qualify-web-hotfix]')||!hotfix.includes("needs.qualify-web-hotfix.outputs.eligible == 'true'")||!hotfix.includes('Verify publicly served build revision and cache stamp'))throw Error('Browser hotfix must pass scoped qualification and live revision verification');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const summary=checkRegister(JSON.parse(readFileSync('docs/audit-register.json','utf8')));checkGate(readFileSync('.github/workflows/verify.yml','utf8'));console.log(JSON.stringify({audit:summary,publicationGate:'full native qualification; scoped verified browser hotfix'}))}
