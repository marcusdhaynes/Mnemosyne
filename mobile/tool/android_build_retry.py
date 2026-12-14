"""Bounded retry of Android APK build only for recognized repository HTTP failures."""
import argparse
from pathlib import Path
import re
import subprocess
import time

# Require a Gradle dependency download failure and a transient HTTP status.
# Never retry arbitrary compiler, test, manifest or package errors.
def transient_repository_failure(log):
    return bool(
        re.search(r"Could not (?:GET|HEAD|get resource|download|resolve)",log,re.I)
        and re.search(r"(?:repo\.maven\.apache\.org|plugins\.gradle\.org|dl\.google\.com|maven\.google\.com)",log,re.I)
        and re.search(r"Received status code (?:429|502|503|504)\b",log,re.I)
        and not re.search(r"(?:Compilation error|Manifest merger failed|Execution failed for task ['\"]:app:compile|Dart compilation failed)",log,re.I)
    )

def build_with_retry(build, *, attempts=3, sleep=time.sleep):
    for attempt in range(1,attempts+1):
        code,log=build(attempt)
        if code==0: return
        if attempt==attempts or not transient_repository_failure(log):
            raise subprocess.CalledProcessError(code,['flutter','build','apk'])
        delay=60*attempt
        print(f'Transient dependency repository failure; retrying after {delay}s ({attempt}/{attempts})',flush=True)
        sleep(delay)

def run(commit, output):
    if not re.fullmatch(r'[a-f0-9]{40}',commit): raise ValueError('Invalid build SHA')
    output.mkdir(parents=True,exist_ok=True)
    # arm64 for devices + x64 only for the CI emulator smoke test; dropping
    # armeabi-v7a removes ~43 MB of duplicate native libraries from the APK.
    # Full arm64-only split is staged (needs workflow signing/smoke changes).
    args=['flutter','build','apk','--release','--target-platform=android-arm64,android-x64','--obfuscate','--split-debug-info=build/debug-info','--dart-define=BUILD_SHA='+commit,'--dart-define=BUILD_CHANNEL=stable']
    def build(attempt):
        path=output/f'build-{attempt}.log'
        with path.open('w',encoding='utf-8') as file:
            with subprocess.Popen(args,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf-8',errors='replace',bufsize=1) as proc:
                for line in proc.stdout:
                    print(line,end='',flush=True);file.write(line)
                code=proc.wait()
        # Relevant failure output is at the end of the build log.
        with path.open('rb') as file:
            file.seek(max(0,path.stat().st_size-2*1024*1024))
            log=file.read().decode('utf-8',errors='replace')
        return code,log
    build_with_retry(build)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--commit',required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    run(args.commit,args.output)
