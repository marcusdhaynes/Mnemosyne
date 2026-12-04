"""Launch the actual packaged Linux release in an isolated X11 session.

Run via xvfb-run. No production library is opened. Album creation is performed
by real keyboard input, not SQL writes; SQLite is used only for assertions.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import signal
import subprocess
import tarfile
import tempfile
import time

def wait_for(fn, description, process=None, seconds=45):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        if process is not None and process.poll() is not None:
            raise RuntimeError(f'Application exited ({process.returncode}) before {description}')
        value=fn()
        if value:return value
        time.sleep(.2)
    raise RuntimeError('Timed out: '+description)

def xdo(*args):
    return subprocess.check_output(['xdotool',*map(str,args)],text=True,stderr=subprocess.DEVNULL,timeout=15).strip()

def window(pid):
    # In diagnostic mode GDB is the parent of the actual application.
    candidates=[pid]
    if os.environ.get('MNEMOSYNE_SMOKE_GDB')=='1':
        children=Path('/proc')/str(pid)/'task'/str(pid)/'children'
        try:candidates.extend(int(p) for p in children.read_text().split())
        except OSError:pass
    for candidate in candidates:
        try:
            ids=xdo('search','--onlyvisible','--pid',candidate).splitlines()
            for wid in ids:
                if xdo('getwindowname',wid):return wid
        except subprocess.CalledProcessError:pass

def database(data):
    matches=list(data.rglob('catalog.db'))
    if len(matches)!=1:return None
    try:
        with sqlite3.connect(matches[0].resolve().as_uri()+'?mode=ro',uri=True,timeout=1) as db:
            if db.execute('PRAGMA user_version').fetchone()[0]>0 and db.execute("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='albums'").fetchone()[0]==1:return matches[0]
    except sqlite3.Error:pass

def names(path):
    with sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True,timeout=1) as db:
        return {r[0] for r in db.execute('SELECT name FROM albums')}

def create_album_with_keyboard(wid, album, process, *, send=xdo, wait=wait_for, sleep=time.sleep):
    # Never send input to a different application's window. A failed focus
    # check is a test failure, not grounds to bypass the catalog assertion.
    send('windowactivate','--sync',wid)
    wait(lambda:send('getactivewindow')==wid,'active application window',process)
    sleep(2)
    def focused():
        if process.poll() is not None or send('getactivewindow')!=wid:
            raise RuntimeError('Application window lost focus during album creation')
    focused()
    send('key','--clearmodifiers','ctrl+n')
    sleep(.6)
    focused()
    send('type','--clearmodifiers','--delay','25',album)
    focused()
    send('key','Return')

def run(qualified,output):
    output.mkdir(parents=True,exist_ok=True)
    manifest=json.loads((qualified/'manifest.json').read_text())
    package=qualified/manifest['artifact']
    assert manifest['target']=='linux'
    with package.open('rb') as f:assert hashlib.file_digest(f,'sha256').hexdigest()==manifest['sha256']
    report={'commit':manifest['commit'],'version':manifest['version'],'target':'linux','checks':[]}
    with tempfile.TemporaryDirectory(prefix='mnemosyne-package-smoke-') as tmp:
        root=Path(tmp); extracted=root/'extracted';extracted.mkdir()
        with tarfile.open(package,'r:gz') as archive:archive.extractall(extracted,filter='data')
        candidates=[p for p in extracted.glob('*/iris') if p.is_file()]
        if len(candidates)!=1:raise RuntimeError('Packaged executable missing or ambiguous')
        exe=candidates[0]
        env=os.environ.copy()
        for key,folder in [('HOME','home'),('XDG_DATA_HOME','data'),('XDG_CONFIG_HOME','config'),('XDG_CACHE_HOME','cache'),('XDG_RUNTIME_DIR','runtime')]:
            d=root/folder;d.mkdir(mode=0o700);env[key]=str(d)
        data=root/'data'
        wm=subprocess.Popen(['openbox'],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        process=None
        try:
            time.sleep(1)
            for phase,album in [(1,'Smoke First Album'),(2,'Smoke Reopened Album')]:
                log=output/f'launch-{phase}.log'
                with log.open('wb') as stream:
                    started=time.monotonic()
                    args=[str(exe)]
                    if os.environ.get('MNEMOSYNE_SMOKE_GDB')=='1':
                        args=['gdb','--batch','--return-child-result','-ex','set pagination off','-ex','set startup-with-shell off','-ex','run','-ex','thread apply all bt','--args',str(exe)]
                    process=subprocess.Popen(args,cwd=exe.parent,env=env,stdout=stream,stderr=subprocess.STDOUT,start_new_session=True)
                    wid=wait_for(lambda:window(process.pid),'visible application window',process)
                    db=wait_for(lambda:database(data),'initialized catalog',process)
                    elapsed=round((time.monotonic()-started)*1000)
                    report['checks'].append({'name':f'launch_{phase}','window_and_catalog_ms':elapsed,'status':'passed'})
                    if phase==2:
                        assert 'Smoke First Album' in names(db)
                        report['checks'].append({'name':'album_persisted_after_restart','status':'passed'})
                    # Exercise compact toolbar layout during the second launch.
                    if phase==2:xdo('windowsize',wid,600,760)
                    create_album_with_keyboard(wid,album,process)
                    wait_for(lambda:album in names(db),'album created through UI',process)
                    report['checks'].append({'name':f'create_album_ui_{phase}','status':'passed'})
                    # Let the route dismissal and redraw finish before capturing
                    # the settled screen. The real WM-close gate stays strict.
                    time.sleep(1)
                    subprocess.run(['scrot','-o',str(output/f'launch-{phase}.png')],check=True)
                    xdo('key','--clearmodifiers','alt+F4')
                    process.wait(timeout=40 if os.environ.get('MNEMOSYNE_SMOKE_GDB')=='1' else 20)
                    if process.returncode!=0:
                        report['checks'].append({'name':f'close_{phase}','status':'failed','exit_code':process.returncode})
                        raise RuntimeError(f'Unexpected exit {process.returncode}')
                    report['checks'].append({'name':f'close_{phase}','status':'passed'})
                    process=None
            with sqlite3.connect(db.resolve().as_uri()+'?mode=ro',uri=True) as conn:
                assert conn.execute('PRAGMA quick_check').fetchone()==('ok',)
                assert conn.execute('PRAGMA foreign_key_check').fetchall()==[]
            report['checks'].append({'name':'catalog_integrity','status':'passed'})
        except Exception as error:
            report['error']=str(error)
            # Capture the original failure before killing the app or running GDB.
            # Diagnostic errors must not replace the mandatory test failure.
            try:
                subprocess.run(['scrot','-o',str(output/'failure.png')],check=True,timeout=10)
            except Exception as diagnostic:
                report['screenshot_error']=str(diagnostic)
            try:
                report['active_window_on_failure']=xdo('getactivewindow')
                report['keyboard_focus_on_failure']=xdo('getwindowfocus')
            except Exception as diagnostic:
                report['focus_diagnostic_error']=str(diagnostic)
            raise
        finally:
            if process is not None and process.poll() is None:
                try:os.killpg(process.pid,signal.SIGTERM)
                except ProcessLookupError:pass
                try:process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    try:os.killpg(process.pid,signal.SIGKILL)
                    except ProcessLookupError:pass
                    process.wait()
            wm.terminate()
            try:wm.wait(timeout=5)
            except subprocess.TimeoutExpired:wm.kill();wm.wait()
            (output/'smoke-report.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--qualified',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    run(args.qualified.resolve(),args.output.resolve())
