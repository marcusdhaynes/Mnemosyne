"""Validate the complete same-commit native artifact set without extracting packages."""
import argparse
import hashlib
import json
import re
from pathlib import Path

SUFFIXES = {'apk':'android.apk','ios':'ios-unsigned.tar.gz','macos':'macos.tar.gz','windows':'windows.tar.gz','linux':'linux.tar.gz'}

def verify(root, commit, version, run_id, attempt):
    if not re.fullmatch(r'[a-f0-9]{40}',commit) or not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+\+[0-9]+',version):
        raise ValueError('Invalid expected build identity')
    if not str(run_id).isdigit() or int(attempt)<1:
        raise ValueError('Invalid workflow identity')
    expected={'mnemosyne-beta-'+target+'-'+commit for target in SUFFIXES}
    if {p.name for p in root.iterdir()}!=expected:
        raise ValueError('Missing or unexpected artifact directories')
    result=[]
    for target,suffix in SUFFIXES.items():
        folder=root/('mnemosyne-beta-'+target+'-'+commit)
        name='mnemosyne-'+version.replace('+','-')+'-'+commit[:12]+'-'+suffix
        if folder.is_symlink() or not folder.is_dir() or {p.name for p in folder.iterdir()}!={'manifest.json',name}:
            raise ValueError('Invalid package directory: '+target)
        marker=folder/'manifest.json'; artifact=folder/name
        if any(p.is_symlink() or not p.is_file() for p in (marker,artifact)) or marker.stat().st_size>16384:
            raise ValueError('Invalid package files: '+target)
        m=json.loads(marker.read_text(encoding='utf-8'))
        if any(m.get(k)!=v for k,v in {'target':target,'version':version,'commit':commit,'run_id':str(run_id),'artifact':name,'channel':'stable'}.items()):
            raise ValueError('Mismatched provenance: '+target)
        a=m.get('run_attempt')
        if not isinstance(a,str) or not a.isdigit() or not 1<=int(a)<=int(attempt):
            raise ValueError('Invalid attempt: '+target)
        if target=='ios' and m.get('signing')!='unsigned':
            raise ValueError('Incorrect iOS signing declaration')
        size=artifact.stat().st_size
        with artifact.open('rb') as f: digest=hashlib.file_digest(f,'sha256').hexdigest()
        if size<=0 or type(m.get('bytes')) is not int or m['bytes']!=size or m.get('sha256')!=digest:
            raise ValueError('Package size or hash mismatch: '+target)
        result.append({'target':target,'artifact':name,'bytes':size,'sha256':digest,'run_attempt':a,'signing':m.get('signing')})
    return {'commit':commit,'version':version,'run_id':str(run_id),'verification_attempt':str(attempt),'channel':'stable','qualification':'package provenance and integrity only; device acceptance not established','packages':result}

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    for name in ('root','commit','version','run-id','attempt','output'): parser.add_argument('--'+name,required=True)
    args=parser.parse_args()
    report=verify(Path(args.root),args.commit,args.version,args.run_id,args.attempt)
    Path(args.output).write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(report,indent=2))
