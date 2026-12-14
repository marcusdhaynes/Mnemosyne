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
 const aggregate=block('web'),preflight=block('web-preflight'),browser=block('web-browser');
 if(!aggregate.includes('needs: [web-preflight, web-browser]')||!browser.includes('needs: [web-preflight]')||!browser.includes('shard: [0, 1, 2]')||!browser.includes('i+=3')||!browser.includes('python "${tests[i]}"')||!preflight.includes('run: npm test')||!preflight.includes('tested-browser-fixture-')||!browser.includes('tested-browser-fixture-')||/continue-on-error: true|if: always\(\)/.test(aggregate)||/continue-on-error: true/.test(browser))throw Error('All web checks and browser shards must be mandatory');
 if(!browser.includes('runs-on: ubuntu-24.04')||!browser.includes('playwright==1.65.3')||!browser.includes('sudo --preserve-env=GITHUB_ACTIONS python3 tools/configure-browser-apt.py')||!browser.includes('python -m playwright install-deps chromium')||!browser.includes('python -m playwright install chromium')||!browser.includes('timeout-minutes: 60')||!browser.includes('Execute every assigned browser test'))throw Error('Browser dependency and execution safeguards must remain intact');
 const assetGuard='run: python3 tools/verify-staged-assets.py';
 if(!preflight.includes(assetGuard+' --with-fixture')||!browser.includes(assetGuard+' --with-fixture'))throw Error('Staged asset integrity guard missing');
 for(const name of ['deploy','deploy-web-hotfix']){
  const b=block(name),guard=b.indexOf(assetGuard),stamp=b.indexOf('run: node tools/stamp-build.mjs');
  if(guard<0||stamp<=guard)throw Error('Publication asset integrity guard missing: '+name);
 }
 const nativeEvidenceBlock=block('native');
 if(!nativeEvidenceBlock.includes("hashFiles('mobile/pubspec.yaml', 'mobile/pubspec.lock', 'mobile/tool/bootstrap.sh', 'mobile/tool/configure.py')")||!nativeEvidenceBlock.includes('flutter --version --machine | python tool/dependency_provenance.py --target')||!nativeEvidenceBlock.includes('name: dependency-evidence-'))throw Error('Native dependency provenance or manifest-aware cache key missing');
 if((nativeEvidenceBlock.match(/run: git diff --exit-code -- pubspec\.lock/g)||[]).length!==2||!nativeEvidenceBlock.includes('Reject lockfile drift after native bootstrap')||!nativeEvidenceBlock.includes('Reject lockfile drift after native acceptance'))throw Error('Native committed lockfile drift checks missing');
 const linuxProvision=block('native');
 for(const phase of ['build','smoke'])if(!linuxProvision.includes('timeout-minutes: 15\n        run: bash ../tools/install-linux-ci-deps.sh '+phase))throw Error('Unbounded Linux dependency provisioning: '+phase);
 if(!preflight.includes('run: python3 tests/test-linux-ci-deps.py'))throw Error('Missing Linux provisioning regression tests');
 const finalDependency=block('native');
 const finalCheck=finalDependency.indexOf('run: python tool/verify_dependency_provenance.py --target');
 const finalArtifact=finalDependency.indexOf('name: mnemosyne-beta-');
 if(finalCheck<0||finalArtifact<=finalCheck||!finalDependency.includes('name: post-build-dependency-')||!preflight.includes('run: python3 tests/test-post-build-dependency.py'))throw Error('Missing final native dependency verification');
 const pinnedActions=["actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09","actions/setup-node@a0853c24544627f65ddf259abe73b1d18a591444","actions/setup-python@ece7cb06caefa5fff74198d8649806c4678c61a1","actions/setup-java@b6effb05e454b25005698d916606bdc6ffcbf961","actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f","actions/download-artifact@37930b1c2abaa49bbe596cd826c3c89aef350131","subosito/flutter-action@1a449444c387b1966244ae4d4f8c696479add0b2","android-actions/setup-android@9fc6c4e9069bf8d3d10b2204b1fb8f6ef7065407","reactivecircus/android-emulator-runner@b530d96654c385303d652368551fb075bc2f0b6b","actions/configure-pages@983d7736d9b0ae728b81ab479565c72886d7745b","actions/upload-pages-artifact@56afc609e74202658d3ffba0e8f6dda462b719fa","actions/deploy-pages@d6db90164ac5ed86f2b6aed7e0febac5b3c0c03e"];
 const usedActions=[...workflow.matchAll(/^[ \t]*(?:- )?uses:\s+([^\s#]+)/gm)].map(m=>m[1]);
 if(usedActions.some(action=>!pinnedActions.includes(action))||pinnedActions.some(action=>!usedActions.includes(action)))throw Error('Workflow action pin inventory changed; review upstream provenance before changing the allowlist');
 if((workflow.match(/package-manager-cache: false/g)||[]).length!==(workflow.match(/uses: actions\/setup-node@/g)||[]).length)throw Error('Explicit Node cache policy required');
 const expected=["tests/browser_test.py","tests/browser_scale_test.py","tests/browser_backup_test.py","tests/browser_rollback_rehearsal_test.py","tests/browser_recognition_backup_test.py","tests/browser_encrypted_backup_test.py","tests/browser_legacy_migration_test.py","tests/browser_thumbnail_cache_test.py","tests/browser_persistent_thumbnail_budget_test.py","tests/browser_album_tree_test.py","tests/browser_bulk_test.py","tests/browser_filing_rules_test.py","tests/browser_smart_collections_test.py","tests/browser_indexed_search_test.py","tests/browser_catalog_journal_test.py","tests/browser_deferred_index_test.py","tests/browser_import_session_test.py","tests/browser_image_metadata_test.py","tests/browser_visual_duplicates_test.py","tests/browser_visual_groups_test.py","tests/browser_indexed_visual_groups_test.py","tests/browser_visual_index_job_test.py","tests/browser_timeline_test.py","tests/browser_people_groups_test.py","tests/browser_library_integrity_test.py","tests/browser_library_recovery_test.py","tests/browser_source_reconciliation_test.py","tests/browser_source_sync_test.py","tests/browser_storage_management_test.py","tests/browser_advanced_search_test.py","tests/browser_advanced_index_test.py","tests/browser_related_media_test.py","tests/browser_memory_collections_test.py","tests/browser_media_classification_test.py","tests/browser_visual_content_test.py","tests/browser_content_index_test.py","tests/browser_face_regions_test.py","tests/browser_face_batch_test.py","tests/browser_document_text_test.py","tests/browser_local_ocr_test.py","tests/browser_unified_search_test.py","tests/browser_document_signatures_test.py","tests/browser_document_relevance_test.py","tests/browser_context_search_test.py","tests/browser_subject_vision_test.py"];
 const scheduled=[...browser.matchAll(/^            (tests\/browser[\w_]*\.py)$/gm)].map(m=>m[1]);
 if(JSON.stringify(scheduled)!==JSON.stringify(expected))throw Error('Browser test inventory changed; review required');
 if(!workflow.includes('branches-ignore: [ci-completion-register]')||!workflow.includes('cancel-in-progress: false')||workflow.includes('cancelWorkflowRun('))throw Error('CI tracking branch and publication concurrency guard must remain intact');
 for(const name of ['deploy','deploy-web-hotfix','publish-release']){
  const b=block(name),guard='bash tools/assert-current-main.sh "$GITHUB_SHA"';
  const actions=name==='publish-release'?['gh release create','gh release edit']:['uses: actions/deploy-pages@d6db90164ac5ed86f2b6aed7e0febac5b3c0c03e'];
  for(const action of actions){const at=b.indexOf(action);if(at<0||!b.slice(0,at).trimEnd().endsWith(guard)&&name==='publish-release'||name!=='publish-release'&&!b.slice(0,at).includes(guard))throw Error('Missing current-main publication guard: '+name+' '+action)}
 }
 for(const name of ['deploy','deploy-web-hotfix']){
  const b=block(name),upload=b.indexOf('uses: actions/upload-pages-artifact@56afc609e74202658d3ffba0e8f6dda462b719fa'),wait=b.indexOf('run: python3 tools/wait-pages-artifact.py'),deployAt=b.indexOf('uses: actions/deploy-pages@d6db90164ac5ed86f2b6aed7e0febac5b3c0c03e');
  if(upload<0||wait<=upload||deployAt<=wait||!b.includes('actions: read'))throw Error('Pages artifact visibility gate missing: '+name);
 }
 const deploy=block('deploy'),publish=block('publish-release'),native=block('qualify-release'),web=block('qualify-web-hotfix'),hotfix=block('deploy-web-hotfix');
 if(!deploy.includes('needs: [qualify-release, qualify-web-hotfix]')||!publish.includes('needs: [qualify-release]')||!native.includes('needs: [web, native]'))throw Error('Full native release qualification must remain intact');
 if(!nativeEvidenceBlock.includes('needs: [qualify-web-hotfix]')||!nativeEvidenceBlock.includes("if: needs.qualify-web-hotfix.outputs.eligible != 'true'")||!web.includes('run: python3 tools/select-web-hotfix.py')||!preflight.includes('run: python3 tests/test-web-hotfix-scope.py')||!preflight.includes('run: python3 tests/test-select-web-hotfix.py')||web.includes('needs: [web]')||!hotfix.includes('needs: [web, qualify-web-hotfix]')||!hotfix.includes("needs.qualify-web-hotfix.outputs.eligible == 'true'")||!hotfix.includes('Verify publicly served build revision and cache stamp'))throw Error('Browser hotfix must pass scoped qualification and live revision verification');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const summary=checkRegister(JSON.parse(readFileSync('docs/audit-register.json','utf8')));checkGate(readFileSync('.github/workflows/verify.yml','utf8'));console.log(JSON.stringify({audit:summary,publicationGate:'full native qualification; scoped verified browser hotfix'}))}
