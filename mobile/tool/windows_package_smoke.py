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

def capture(output, phase, step, handle=None):
    """Best-effort evidence; never turn an interaction failure into success."""
    try:
        from PIL import ImageGrab
        ImageGrab.grab(all_screens=True).save(output/f'phase-{phase}-{step}.png')
    except Exception as error:
        (output/f'phase-{phase}-{step}-capture-error.txt').write_text(str(error),encoding='utf-8')
    if handle:
        try:
            from pywinauto import Desktop
            root=Desktop(backend='uia').window(handle=handle)
            elements=[]
            for item in root.descendants()[:300]:
                info=item.element_info
                elements.append({'name':info.name,'type':info.control_type,'automation_id':info.automation_id})
            (output/f'phase-{phase}-{step}-uia.json').write_text(json.dumps(elements,indent=2),encoding='utf-8')
        except Exception as error:
            (output/f'phase-{phase}-{step}-uia-error.txt').write_text(str(error),encoding='utf-8')


def create_album_ui(handle,pid,album,output,phase,report):
    from pywinauto import Desktop, keyboard
    import win32gui
    import win32process
    native=Desktop(backend='win32').window(handle=handle)
    native.restore()
    native.maximize()
    native.set_focus()
    def foreground():
        hwnd=win32gui.GetForegroundWindow()
        return bool(hwnd and win32process.GetWindowThreadProcessId(hwnd)[1]==pid)
    wait_for(foreground,'verified foreground application',seconds=15)
    # Catalog initialization alone does not prove Flutter has rendered its
    # interactive toolbar. Allow the first frame and accessibility tree to settle.
    time.sleep(2)
    capture(output,phase,'before-input',handle)
    root=Desktop(backend='uia').window(handle=handle)
    mode='native-shortcut'
    try:
        candidates=[item for item in root.descendants(control_type='Button')
                    if item.element_info.name.strip().casefold()=='new album'
                    and item.is_visible() and item.is_enabled()]
    except Exception:
        candidates=[]
    if len(candidates)==1:
        candidates[0].click_input()
        mode='accessible-button'
    else:
        keyboard.send_keys('^n',pause=.15,vk_packet=False)
    report['checks'].append({'name':f'input_route_{phase}','route':mode,'foreground_pid':pid})
    time.sleep(1.2)
    if not foreground():raise RuntimeError('Album dialog input lost foreground focus')
    capture(output,phase,'after-open',handle)
    # Use the actual focused edit control, when exposed by Flutter, and normal
    # native keyboard events otherwise. Database remains read-only in this test.
    edit=None
    try:
        candidates=[item for item in root.descendants(control_type='Edit')
                    if item.is_visible() and item.is_enabled() and
                    'album' in item.element_info.name.casefold()]
        if len(candidates)==1:edit=candidates[0]
    except Exception:
        pass
    if edit is not None:edit.click_input()
    if not foreground():raise RuntimeError('Album entry lost foreground focus')
    keyboard.send_keys(album,with_spaces=True,pause=.07,vk_packet=False)
    time.sleep(.3)
    capture(output,phase,'after-text',handle)
    # Inspect the live text after typing; the label can change once populated.
    # Some Flutter accessibility bridges expose no UIA ValuePattern, so retain
    # the exact read-only catalog assertion even in that case.
    observed=None
    try:
        edits=[item for item in root.descendants(control_type='Edit')
               if item.is_visible() and item.is_enabled()]
        if len(edits)==1:
            observed=edits[0].iface_value.CurrentValue
    except Exception as error:
        report['checks'].append({'name':f'input_value_{phase}','status':'unavailable','detail':str(error)})
    if observed is not None:
        report['checks'].append({'name':f'input_value_{phase}','expected':album,'observed':observed})
        if observed!=album:
            raise RuntimeError('Typed album name does not match expected text')
    try:
        buttons=[item for item in root.descendants(control_type='Button')
                 if item.element_info.name.strip().casefold()=='create'
                 and item.is_visible() and item.is_enabled()]
    except Exception:
        buttons=[]
    if len(buttons)==1:buttons[0].click_input()
    else:keyboard.send_keys('{ENTER}',pause=.15,vk_packet=False)
    time.sleep(.5)
    capture(output,phase,'after-submit',handle)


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

def run(qualified,output,expected_commit,expected_run,expected_attempt,expected_version):
    if os.name!='nt' or os.environ.get('GITHUB_ACTIONS')!='true':
        raise RuntimeError('Only run on a disposable GitHub Windows desktop')
    output.mkdir(parents=True,exist_ok=True)
    manifest=json.loads((qualified/'manifest.json').read_text())
    if manifest['target']!='windows' or manifest['commit']!=expected_commit or manifest['run_id']!=expected_run or manifest['run_attempt']!=expected_attempt or manifest['version']!=expected_version:
        raise ValueError('Unexpected package provenance')
    name=manifest['artifact']
    if Path(name).name!=name or not name.endswith('-windows.tar.gz'):raise ValueError('Unexpected package name')
    archive=qualified/name
    with archive.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=manifest['sha256'] or archive.stat().st_size!=manifest['bytes']:
            raise ValueError('Package integrity mismatch')
    report={'commit':expected_commit,'source_run':expected_run,'run_attempt':expected_attempt,'version':manifest['version'],'sha256':manifest['sha256'],'checks':[]}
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
        handle=None
        phase=0
        try:
            for phase,album in [(1,'smoke first album'),(2,'smoke reopened album')]:
                with (output/f'launch-{phase}.log').open('wb') as log:
                    start=time.monotonic()
                    process=subprocess.Popen([str(exe)],cwd=exe.parent,stdout=log,stderr=subprocess.STDOUT)
                    def window():
                        return powershell("$p=Get-Process -Id ([int]$env:MNEMO_ARG_0) -ErrorAction Stop; if ($p.MainWindowHandle -ne 0) {$p.MainWindowHandle}",process.pid)
                    handle=int(wait_for(window,'visible window',process))
                    def catalog():
                        paths=catalog_paths(roots,components)
                        if len(paths)>1:raise RuntimeError('Ambiguous catalog path')
                        if paths:
                            db=next(iter(paths))
                            if read_names(db) is not None:return db
                    db=wait_for(catalog,'catalog initialization',process)
                    report['checks'].append({'name':f'launch_{phase}','window_and_catalog_ms':round((time.monotonic()-start)*1000),'status':'passed'})
                    if phase==2:
                        if 'smoke first album' not in read_names(db):raise RuntimeError('Album did not persist')
                        report['checks'].append({'name':'album_persisted','status':'passed'})
                    create_album_ui(handle,process.pid,album,output,phase,report)
                    try:
                        wait_for(lambda:album in (read_names(db) or set()),'album creation through UI',process)
                    except RuntimeError:
                        report['observed_album_names']=sorted(read_names(db) or set())
                        raise
                    report['checks'].append({'name':f'create_album_{phase}','status':'passed'})
                    capture(output,phase,'confirmed-album',handle)
                    powershell("$p=Get-Process -Id ([int]$env:MNEMO_ARG_0); if(-not $p.CloseMainWindow()){throw 'Close failed'}",process.pid)
                    process.wait(timeout=30)
                    if process.returncode!=0:raise RuntimeError(f'Unexpected close exit {process.returncode}')
                    report['checks'].append({'name':f'close_{phase}','status':'passed'})
                    process=None
            with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as conn:
                if conn.execute('PRAGMA quick_check').fetchone()!=('ok',) or conn.execute('PRAGMA foreign_key_check').fetchall():raise RuntimeError('Catalog integrity failed')
            if read_names(db)!={'smoke first album','smoke reopened album'}:raise RuntimeError('Unexpected final album inventory')
            report['checks'].append({'name':'catalog_integrity','status':'passed'})
        except Exception as error:
            report['error']=str(error)
            capture(output,phase,'failure',handle)
            raise
        finally:
            try:
                if process is not None and process.poll() is None:
                    process.terminate();process.wait(timeout=15)
            finally:
                (output/'windows-smoke.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    for arg in ('qualified','output','commit','run-id','attempt','version'):parser.add_argument('--'+arg,required=True)
    a=parser.parse_args()
    run(Path(a.qualified).resolve(),Path(a.output).resolve(),a.commit,a.run_id,a.attempt,a.version)
