"""Exercise the exact Windows release archive on a disposable CI desktop."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tarfile
import tempfile
import time

def powershell(script, *args):
    env=os.environ.copy()
    for i,arg in enumerate(args):env['MNEMO_ARG_'+str(i)]=str(arg)
    result=subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-Command',script],env=env,capture_output=True,text=True,timeout=30,check=True)
    return result.stdout.strip()

def wait_for(fn, label, process=None, seconds=60):
    until=time.monotonic()+seconds
    while time.monotonic()<until:
        if process is not None and process.poll() is not None:
            raise RuntimeError(f'Exited {process.returncode} before {label}')
        value=fn()
        if value:return value
        time.sleep(.25)
    raise RuntimeError('Timed out: '+label)

def catalog_paths(roots, components):
    # Known-folder candidates only: the packaged Flutter runner's version
    # metadata identifies the company/product names used by path_provider.
    result=set()
    for root in roots:
        for first in components:
            for path in [root/first/'Iris'/'catalog.db',root/first/'catalog.db',*[root/first/second/'Iris'/'catalog.db' for second in components]]:
                if path.is_file():result.add(path.resolve())
    return result

def read_names(path):
    try:
        with sqlite3.connect(path.as_uri()+'?mode=ro',uri=True,timeout=1) as db:
            return {r[0] for r in db.execute('SELECT name FROM albums')}
    except sqlite3.Error:return None

def run(qualified,output,expected_commit,expected_run):
    if os.name!='nt' or os.environ.get('GITHUB_ACTIONS')!='true':
        raise RuntimeError('Only run on a disposable GitHub Windows desktop')
    output.mkdir(parents=True,exist_ok=True)
    manifest=json.loads((qualified/'manifest.json').read_text())
    if manifest['target']!='windows' or manifest['commit']!=expected_commit or manifest['run_id']!=expected_run:
        raise ValueError('Unexpected package provenance')
    name=manifest['artifact']
    if Path(name).name!=name or not name.endswith('-windows.tar.gz'):raise ValueError('Unexpected package name')
    archive=qualified/name
    with archive.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=manifest['sha256'] or archive.stat().st_size!=manifest['bytes']:
            raise ValueError('Package integrity mismatch')
    report={'commit':expected_commit,'source_run':expected_run,'version':manifest['version'],'sha256':manifest['sha256'],'checks':[]}
    with tempfile.TemporaryDirectory(prefix='mnemosyne-win-smoke-') as tmp:
        root=Path(tmp)
        with tarfile.open(archive,'r:gz') as tar:tar.extractall(root,filter='data')
        exe=root/'Release'/'iris.exe'
        for file in [exe,exe.parent/'flutter_windows.dll',exe.parent/'sqlite3.dll',exe.parent/'data'/'app.so']:
            if not file.is_file() or file.stat().st_size==0:raise RuntimeError('Missing package component: '+file.name)
        # Use the actual Windows known folders, not an environment variable
        # override that SHGetKnownFolderPath may ignore.
        roots={Path(x) for x in powershell("[Environment]::GetFolderPath('ApplicationData'); [Environment]::GetFolderPath('LocalApplicationData')").splitlines() if x}
        info=powershell("$v=(Get-Item -LiteralPath $env:MNEMO_ARG_0).VersionInfo; $v.CompanyName; $v.ProductName; $v.InternalName; $v.FileDescription",exe)
        components={'iris','Iris','Mnemosyne','app.iris','app.iris.iris'}
        components.update(x.strip() for x in info.splitlines() if x.strip() and Path(x.strip()).name==x.strip() and x.strip() not in {'.','..'})
        report['candidate_components']=sorted(components)
        if catalog_paths(roots,components):raise RuntimeError('Existing catalog detected; refusing to modify it')
        process=None
        try:
            for phase,album in [(1,'Smoke First Album'),(2,'Smoke Reopened Album')]:
                with (output/f'launch-{phase}.log').open('wb') as log:
                    start=time.monotonic()
                    process=subprocess.Popen([str(exe)],cwd=exe.parent,stdout=log,stderr=subprocess.STDOUT)
                    def window():
                        return powershell("$p=Get-Process -Id ([int]$env:MNEMO_ARG_0) -ErrorAction Stop; if ($p.MainWindowHandle -ne 0) {$p.MainWindowHandle}",process.pid)
                    wait_for(window,'visible window',process)
                    def catalog():
                        paths=catalog_paths(roots,components)
                        if len(paths)>1:raise RuntimeError('Ambiguous catalog path')
                        if paths:
                            db=next(iter(paths))
                            if read_names(db) is not None:return db
                    db=wait_for(catalog,'catalog initialization',process)
                    report['checks'].append({'name':f'launch_{phase}','window_and_catalog_ms':round((time.monotonic()-start)*1000),'status':'passed'})
                    if phase==2:
                        if 'Smoke First Album' not in read_names(db):raise RuntimeError('Album did not persist')
                        report['checks'].append({'name':'album_persisted','status':'passed'})
                    # Send real foreground keyboard input to the running app.
                    powershell("$w=New-Object -ComObject WScript.Shell; if(-not $w.AppActivate([int]$env:MNEMO_ARG_0)){throw 'Activation failed'}; Start-Sleep -Milliseconds 800; $w.SendKeys('^n'); Start-Sleep -Milliseconds 800; $w.SendKeys($env:MNEMO_ARG_1); $w.SendKeys('{ENTER}')",process.pid,album)
                    wait_for(lambda:album in (read_names(db) or set()),'album creation through UI',process)
                    report['checks'].append({'name':f'create_album_{phase}','status':'passed'})
                    # Capture screenshots as diagnostic evidence, not a visual
                    # correctness assertion.
                    powershell("Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $r=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $r.Width,$r.Height; $g=[Drawing.Graphics]::FromImage($b); try{$g.CopyFromScreen($r.Location,[Drawing.Point]::Empty,$r.Size); $b.Save($env:MNEMO_ARG_0,[Drawing.Imaging.ImageFormat]::Png)}finally{$g.Dispose();$b.Dispose()}",output/f'launch-{phase}.png')
                    powershell("$p=Get-Process -Id ([int]$env:MNEMO_ARG_0); if(-not $p.CloseMainWindow()){throw 'Close failed'}",process.pid)
                    process.wait(timeout=30)
                    if process.returncode!=0:raise RuntimeError(f'Unexpected close exit {process.returncode}')
                    report['checks'].append({'name':f'close_{phase}','status':'passed'})
                    process=None
            with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as conn:
                if conn.execute('PRAGMA quick_check').fetchone()!=('ok',) or conn.execute('PRAGMA foreign_key_check').fetchall():raise RuntimeError('Catalog integrity failed')
            report['checks'].append({'name':'catalog_integrity','status':'passed'})
        except Exception as error:
            report['error']=str(error)
            raise
        finally:
            if process is not None and process.poll() is None:
                process.terminate();process.wait(timeout=15)
            (output/'windows-smoke.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    for arg in ('qualified','output','commit','run-id'):parser.add_argument('--'+arg,required=True)
    a=parser.parse_args()
    run(Path(a.qualified).resolve(),Path(a.output).resolve(),a.commit,a.run_id)
