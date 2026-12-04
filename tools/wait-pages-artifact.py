import json
import os
import re
import subprocess
import time


def wait_for_artifact(repo, run, name='github-pages', attempts=8, call=subprocess.run, sleep=time.sleep):
    if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo) or not re.fullmatch(r'[0-9]+', run):
        raise ValueError('Invalid repository or run ID')
    endpoint = f'repos/{repo}/actions/runs/{run}/artifacts?per_page=100&name={name}'
    for attempt in range(attempts):
        try:
            result = call(['gh', 'api', endpoint], capture_output=True, text=True, timeout=15)
        except subprocess.TimeoutExpired:
            reason = 'artifact metadata request timed out'
        else:
            if result.returncode:
                if not re.search(r'HTTP (429|5[0-9]{2})\b', result.stderr):
                    raise RuntimeError('Non-transient artifact metadata request failure')
                reason = 'transient artifact metadata API error'
            else:
                payload = json.loads(result.stdout)
                if not isinstance(payload['artifacts'], list) or payload['total_count'] != len(payload['artifacts']):
                    raise RuntimeError('Unexpected or incomplete artifact inventory')
                matches = [a for a in payload['artifacts'] if a['name'] == name]
                if len(matches) > 1:
                    raise RuntimeError('Ambiguous Pages artifact')
                if matches:
                    item = matches[0]
                    if item['expired'] or item['size_in_bytes'] <= 0:
                        raise RuntimeError('Pages artifact expired or empty')
                    return item['id']
                reason = 'artifact metadata not visible yet'
        if attempt + 1 < attempts:
            delay = min(2 ** attempt, 15)
            print(f'{reason}; retry {attempt + 2}/{attempts} in {delay}s', flush=True)
            sleep(delay)
    raise RuntimeError('Pages artifact unavailable after bounded attempts')


if __name__ == '__main__':
    print('Verified Pages artifact ID:', wait_for_artifact(os.environ['GITHUB_REPOSITORY'], os.environ['GITHUB_RUN_ID']))
