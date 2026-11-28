"""Independent password verifier and marked stage cleanup protocol fixtures."""
import hashlib, hmac, secrets, json, base64, tempfile, pathlib, time, os, re, shutil
password=b'a strong unique password'
a,b=secrets.token_bytes(32),secrets.token_bytes(32)
def derive(p,s):return hashlib.pbkdf2_hmac('sha256',p,s,600000,32)
v=derive(password,a)
assert hmac.compare_digest(v,derive(password,a))
assert not hmac.compare_digest(v,derive(b'wrong password',a))
assert not hmac.compare_digest(v,derive(password,b))
print('PASS correct password, wrong password, unique salt')
raw=json.dumps({'format':1,'salt':base64.b64encode(a).decode(),'verifier':base64.b64encode(v).decode()})
assert password.decode() not in raw
assert len(base64.b64decode(json.loads(raw)['verifier']))==32
print('PASS verifier serialization without password')
with tempfile.TemporaryDirectory() as tmp:
    home=pathlib.Path(tmp); now=time.time()
    old=home/'Mnemosyne-crypto-stage-old'; fresh=home/'Mnemosyne-ocr-stage-new'
    fake=home/'Mnemosyne-crypto-stage-unmarked'; library=home/'Iris'; marker='.mnemosyne-stage-v1'
    for d in [old,fresh,fake,library]:d.mkdir()
    (old/marker).write_text('Mnemosyne stage v1:crypto')
    (fresh/marker).write_text('Mnemosyne stage v1:ocr')
    os.utime(old/marker,(now-172800,now-172800))
    alias=home/'Mnemosyne-crypto-stage-alias';alias.symlink_to(old,target_is_directory=True)
    def eligible(d):
        m=re.fullmatch(r'Mnemosyne-(crypto|ocr)-stage-[A-Za-z0-9_-]+',d.name)
        return bool(m and not d.is_symlink() and d.is_dir() and d.resolve().parent==home.resolve() and (d/marker).is_file() and not (d/marker).is_symlink() and (d/marker).read_text()=='Mnemosyne stage v1:'+m[1] and now-(d/marker).stat().st_mtime>=86400)
    selected=[d for d in home.iterdir() if eligible(d)]
    assert selected==[old]
    print('PASS stage age, marker, scope and symlink exclusion')
    shutil.rmtree(selected[0])
    assert fresh.exists() and fake.exists() and library.exists()
    print('PASS unrelated folders preserved')
