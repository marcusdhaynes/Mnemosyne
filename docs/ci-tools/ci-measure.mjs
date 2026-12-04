// CI audit only. Input: exact run metadata and all pages from its attempt's jobs API.
export function measure(run,pages){
  if(!Number.isSafeInteger(run.id)||!Number.isSafeInteger(run.run_attempt)||run.run_attempt<1||!/^[a-f0-9]{40}$/.test(run.head_sha))throw Error('Invalid run identity');
  if(!Array.isArray(pages)||!pages.length)throw Error('Missing job pages');
  const count=pages[0].total_count, jobs=pages.flatMap(p=>p.jobs);
  if(!Number.isSafeInteger(count)||count<0||pages.some(p=>p.total_count!==count)||jobs.length!==count||new Set(jobs.map(j=>j.id)).size!==count)throw Error('Incomplete or duplicate job inventory');
  if(jobs.some(j=>j.run_id!==run.id||j.run_attempt!==run.run_attempt||j.head_sha!==run.head_sha))throw Error('Job identity mismatch');
  const sec=(s,e)=>{if(!s||!e)return null;const a=Date.parse(s),b=Date.parse(e);return Number.isFinite(a)&&Number.isFinite(b)&&b>=a?(b-a)/1000:null};
  const phases=[
    ['build',/^(Run flutter build |Build exact Android candidate)/],
    ['test',/^(Run flutter test$|Cross-feature and large-catalog acceptance$|Run iOS simulator functional acceptance$|Execute every assigned browser test$|Run python -m http.server |Run npm test$|Run python tests\/|Run node --test |Run node tools\/check-audit-register)/],
    ['package',/^Package native build and SHA-256 manifest$/],
    ['publish',/^(Run actions\/deploy-pages@|Upload draft, verify server digests, publish beta$|Verify publicly served build revision and cache stamp$)/],
    ['dependency',/^(Install verified browser test Python dependencies$|Install Chromium system dependencies$|Install matching Chromium browser$|Ensure FFmpeg fixture tool is available$|Run python -m pip install)/]
  ];
  const rows=jobs.map(j=>{
    const publication=/^(deploy|deploy-web-hotfix|publish-beta)$/.test(j.name);
    const executed=j.conclusion!=='skipped'&&!!j.started_at;
    const duration=executed?sec(j.started_at,j.completed_at):null;
    const stats=Object.fromEntries(phases.map(([k])=>[k,{seconds:0,measured:0,missing:0}]));
    for(const s of j.steps??[]){
      if(s.conclusion==='skipped')continue;
      const phase=phases.find(([,re])=>re.test(s.name));
      if(!phase)continue;
      const v=sec(s.started_at,s.completed_at),p=stats[phase[0]];
      if(v===null)p.missing++;else{p.seconds+=v;p.measured++}
    }
    return {id:j.id,name:j.name,status:j.status,conclusion:j.conclusion,publication,executed,duration_seconds:duration,delay_from_run_creation_seconds:executed?sec(run.created_at,j.started_at):null,phases:stats};
  });
  const started=rows.filter(j=>j.executed);
  const sum=rr=>rr.reduce((n,j)=>n+(j.duration_seconds??0),0);
  const missing=started.filter(j=>j.duration_seconds===null).map(j=>j.id);
  return {run_id:run.id,attempt:run.run_attempt,sha:run.head_sha,branch:run.head_branch,status:run.status,conclusion:run.conclusion,job_count:count,inventory_complete:true,
    run_created_to_updated_seconds:run.status==='completed'?sec(run.created_at,run.updated_at):null,
    run_created_to_run_started_seconds:sec(run.created_at,run.run_started_at),
    initial_job_start_delay_seconds:started.length?Math.min(...started.map(j=>j.delay_from_run_creation_seconds).filter(v=>v!==null)):null,
    observed_runner_wall_seconds:sum(started),qualification_runner_wall_seconds:sum(started.filter(j=>!j.publication)),publication_runner_wall_seconds:sum(started.filter(j=>j.publication)),
    runner_wall_complete:run.status==='completed'&&missing.length===0,missing_job_durations:missing,
    notes:['Runner wall time is not CPU time or billed minutes. Job start delays include dependency scheduling, not just queue time. Phase totals cover only recognized steps; missing or unrecognized timings must not be treated as zero. Cache state and actual public availability require separate evidence.'],jobs:rows};
}
