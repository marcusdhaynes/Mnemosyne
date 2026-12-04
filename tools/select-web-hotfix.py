"""Select only an explicitly proven web-only route; otherwise run all gates."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile


def select(env, list_runs, check):
    if env.get('GITHUB_EVENT_NAME') != 'push' or env.get('GITHUB_REF') != 'refs/heads/main':
        return None
    sha = env.get('GITHUB_SHA', '')
    if not re.fullmatch(r'[a-f0-9]{40}', sha):
        return None
    try:
        runs = list_runs()
        if not isinstance(runs, list):
            return None
        for run in runs[:20]:
            if not isinstance(run, dict):
                continue
            baseline, run_id = run.get('head_sha'), run.get('id')
            if (not isinstance(baseline, str) or not re.fullmatch(r'[a-f0-9]{40}', baseline)
                    or baseline == sha or type(run_id) is not int or run_id < 1
                    or run.get('head_branch') != 'main' or run.get('event') != 'push'
                    or run.get('status') != 'completed' or run.get('conclusion') != 'success'):
                continue
            if check(baseline, str(run_id)):
                return baseline, str(run_id)
    except (OSError, ValueError, subprocess.SubprocessError, KeyError) as exc:
        print(f'Scope discovery unavailable; full qualification required: {type(exc).__name__}')
    return None


def main():
    env = dict(os.environ)
    def list_runs():
        repo = env['GITHUB_REPOSITORY']
        if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo):
            raise ValueError('Invalid repository identity')
        raw = subprocess.check_output(['gh', 'api', f'repos/{repo}/actions/workflows/verify.yml/runs?branch=main&event=push&status=success&per_page=20'], timeout=30)
        return json.loads(raw)['workflow_runs']

    def check(baseline, run_id):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / 'scope'
            result = subprocess.run(['bash', 'tools/check-web-hotfix-scope.sh'], env=dict(env, BASELINE=baseline, BASELINE_RUN=run_id, GITHUB_OUTPUT=str(output)), timeout=45, check=False)
            return result.returncode == 0 and output.is_file() and output.read_text().splitlines() == ['eligible=false', 'eligible=true']

    selected = select(env, list_runs, check)
    with open(env['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
        if selected:
            baseline, run_id = selected
            output.write(f'baseline={baseline}\nbaseline_run={run_id}\neligible=true\n')
        else:
            output.write('eligible=false\n')
    print('Verified web-only scope' if selected else 'Full qualification required')


if __name__ == '__main__':
    main()
