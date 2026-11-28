import sys
import tempfile
import pathlib
import tarfile
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'mobile/tool'))
from qualify import package, TARGETS, sha256

with tempfile.TemporaryDirectory() as d:
    root=pathlib.Path(d)
    (root/'pubspec.yaml').write_text('version: 0.3.3+15\n')
    for target,(path,suffix) in TARGETS.items():
        src=root/path
        if target=='apk':
            src.parent.mkdir(parents=True,exist_ok=True)
            src.write_bytes(b'fixture')
        else:
            src.mkdir(parents=True,exist_ok=True)
            (src/'test.bin').write_bytes(b'fixture')
        out=root/'output'/target
        m=package(root,out,target,'a'*40,'1','1')
        a=out/m['artifact']
        assert sha256(a)==m['sha256']
        assert a.stat().st_size==m['bytes']
        if target!='apk':
            with tarfile.open(a) as t:
                assert t.extractfile(src.name+'/test.bin').read()==b'fixture'
    try:
        package(root,root/'bad','apk','wrong','1','1')
        raise AssertionError('invalid commit accepted')
    except ValueError:
        pass
    try:
        package(root/'missing',root/'bad','linux','a'*40,'1','1')
        raise AssertionError('missing build accepted')
    except FileNotFoundError:
        pass
print('PASS: 5 target packaging fixtures, invalid commit rejection, absent build rejection')
