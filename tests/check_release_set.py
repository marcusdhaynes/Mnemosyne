import hashlib,json,tempfile,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'mobile/tool'))
from verify_release import verify,SUFFIXES
sha='a'*40; version='0.4.7+29'; run='123'; attempt='2'
with tempfile.TemporaryDirectory() as temp:
    root=Path(temp)
    def fixture():
        import shutil
        for d in root.iterdir(): shutil.rmtree(d)
        for target,suffix in SUFFIXES.items():
            folder=root/('mnemosyne-beta-'+target+'-'+sha);folder.mkdir()
            name='mnemosyne-'+version.replace('+','-')+'-'+sha[:12]+'-'+suffix
            data=target.encode();(folder/name).write_bytes(data)
            m={'target':target,'version':version,'commit':sha,'run_id':run,'run_attempt':'1','artifact':name,'channel':'stable','bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'signing':'unsigned' if target=='ios' else 'not independently verified'}
            (folder/'manifest.json').write_text(json.dumps(m))
    def check():return verify(root,sha,version,run,attempt)
    fixture();assert len(check()['packages'])==5;print('PASS same-commit five targets including earlier attempt')
    folder=root/('mnemosyne-beta-apk-'+sha)
    def mutate(key,value):
        f=folder/'manifest.json';m=json.loads(f.read_text());m[key]=value;f.write_text(json.dumps(m))
    def reject(label,fn):
        fixture();fn()
        try:check()
        except ValueError:print('PASS '+label)
        else:raise AssertionError(label)
    reject('missing target',lambda:folder.rename(root/'wrong'))
    reject('unexpected directory',lambda:(root/'extra').mkdir())
    reject('incorrect commit',lambda:mutate('commit','b'*40))
    reject('wrong workflow',lambda:mutate('run_id','999'))
    reject('future attempt',lambda:mutate('run_attempt','3'))
    reject('duplicate target identity',lambda:mutate('target','ios'))
    reject('tampered bytes',lambda:next(p for p in folder.iterdir() if p.suffix=='.apk').write_bytes(b'xyz'))
    reject('unexpected file',lambda:(folder/'extra').write_text('x'))
    reject('invalid hash',lambda:mutate('sha256','0'*64))
