import copy,json,tempfile,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'mobile/tool'))
from distribution import stage,verify_remote,digest
from verify_release import verify,SUFFIXES
sha='a'*40; version='0.4.8+30'; run='123'; attempt='2'; tag='beta-test'
with tempfile.TemporaryDirectory() as tmp:
    root=Path(tmp)/'input';root.mkdir();out=Path(tmp)/'output';report=Path(tmp)/'report.json'
    for target,suffix in SUFFIXES.items():
        folder=root/('mnemosyne-beta-'+target+'-'+sha);folder.mkdir()
        name='mnemosyne-'+version.replace('+','-')+'-'+sha[:12]+'-'+suffix
        f=folder/name;f.write_bytes(target.encode())
        (folder/'manifest.json').write_text(json.dumps({'target':target,'version':version,'commit':sha,'run_id':run,'run_attempt':'1','artifact':name,'channel':'stable','bytes':f.stat().st_size,'sha256':digest(f),'signing':'unsigned' if target=='ios' else 'not independently verified'}))
    good=verify(root,sha,version,run,'1');report.write_text(json.dumps(good))
    stage(root,report,out,sha,version,run,attempt)
    assert len(list(out.iterdir()))==7
    assert len((out/'SHA256SUMS.txt').read_text().splitlines())==6
    print('PASS five package staging, qualification and checksum list')
    remote={'tag_name':tag,'target_commitish':sha,'draft':True,'prerelease':True,'assets':[{'name':p.name,'state':'uploaded','size':p.stat().st_size,'digest':'sha256:'+digest(p)} for p in out.iterdir()]}
    verify_remote(out,remote,sha,tag);print('PASS complete uploaded draft inventory')
    def reject(label, fn):
        try:fn()
        except ValueError:print('PASS '+label)
        else:raise AssertionError(label)
    def altered(field,value):
        r=copy.deepcopy(remote);r[field]=value;return r
    reject('wrong commit',lambda:verify_remote(out,altered('target_commitish','b'*40),sha,tag))
    reject('already published',lambda:verify_remote(out,altered('draft',False),sha,tag))
    reject('missing asset',lambda:verify_remote(out,altered('assets',remote['assets'][:-1]),sha,tag))
    r=copy.deepcopy(remote);r['assets'][0]['digest']='sha256:'+'0'*64
    reject('remote digest mismatch',lambda:verify_remote(out,r,sha,tag))
    r=copy.deepcopy(remote);r['assets'][0]['state']='starter'
    reject('incomplete upload',lambda:verify_remote(out,r,sha,tag))
    bad=copy.deepcopy(good);bad['packages'][0]['bytes']+=1;report.write_text(json.dumps(bad))
    reject('altered qualification report',lambda:stage(root,report,Path(tmp)/'bad',sha,version,run,attempt))
