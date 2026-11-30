import sys
from pathlib import Path
import subprocess
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'mobile/tool'))
from android_build_retry import build_with_retry,transient_repository_failure
rate="Could not GET 'https://repo.maven.apache.org/maven2/fixture.pom'. Received status code 429 from server: Too Many Requests"
assert transient_repository_failure(rate)
assert transient_repository_failure(rate.replace('429','503'))
assert not transient_repository_failure(rate.replace('429','404'))
assert not transient_repository_failure('Received status code 429 from server')
assert not transient_repository_failure(rate+'\nCompilation error')
assert not transient_repository_failure(rate+'\nManifest merger failed')
attempts=[];delays=[]
def flaky(attempt):
    attempts.append(attempt)
    return (1,rate) if attempt<3 else (0,'ok')
build_with_retry(flaky,sleep=delays.append)
assert attempts==[1,2,3] and delays==[60,120]
for log,expected in [('Compilation error',1),(rate,3)]:
    attempts=[]
    def failed(attempt):
        attempts.append(attempt)
        return 1,log
    try: build_with_retry(failed,sleep=lambda _:None)
    except subprocess.CalledProcessError: pass
    else: raise AssertionError('Failed build accepted')
    assert len(attempts)==expected
print('PASS transient repository classification, bounded backoff, recovery, compiler error rejection and exhausted retry rejection')
