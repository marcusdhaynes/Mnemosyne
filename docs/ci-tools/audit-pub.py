"""Audit exact hosted Pub versions from an actual resolved lockfile."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import re
import sys
import urllib.request
import yaml

ENDPOINT = 'https://api.osv.dev/v1/querybatch'


def inventory(data):
    doc = yaml.safe_load(data)
    packages = doc['packages']
    if not isinstance(packages, dict) or not packages:
        raise ValueError('Missing package inventory')
    hosted, excluded = [], []
    for name, p in sorted(packages.items()):
        if not re.fullmatch(r'[a-z][a-z0-9_]*', name) or not isinstance(p.get('version'), str):
            raise ValueError('Invalid package identity')
        if p['source'] == 'hosted':
            d = p['description']
            if d.get('name') != name or d.get('url') != 'https://pub.dev' or not re.fullmatch(r'[a-f0-9]{64}', d.get('sha256', '')):
                raise ValueError('Unverified hosted source: '+name)
            hosted.append(dict(name=name, version=p['version'], sha256=d['sha256']))
        elif p['source'] == 'sdk':
            excluded.append(dict(name=name, version=p['version'], reason='SDK requires separate framework/engine security audit'))
        else:
            raise ValueError('Unsupported package source: '+name)
    if not hosted:
        raise ValueError('No hosted packages to audit')
    return dict(lock_sha256=hashlib.sha256(data).hexdigest(), hosted=hosted, sdk_not_scanned=excluded)


def request(queries):
    req = urllib.request.Request(ENDPOINT, data=json.dumps({'queries': queries}).encode(), headers={'Content-Type':'application/json'}, method='POST')
    with urllib.request.urlopen(req, timeout=30) as response:
        if response.geturl() != ENDPOINT:
            raise ValueError('Unexpected advisory endpoint')
        return json.load(response)


def scan(inv, query=request):
    pending = [(p['name'], {'package':{'ecosystem':'Pub','name':p['name']},'version':p['version']}) for p in inv['hosted']]
    findings = {name: set() for name, _ in pending}
    seen = set()
    for _ in range(10):
        if not pending:
            return {name: sorted(ids) for name, ids in findings.items() if ids}
        results = query([q for _, q in pending])['results']
        if not isinstance(results, list) or len(results) != len(pending):
            raise ValueError('Incomplete advisory result inventory')
        following = []
        for (name, q), result in zip(pending, results):
            if not isinstance(result, dict) or set(result)-{'vulns','next_page_token'}:
                raise ValueError('Unexpected advisory result')
            vulns = result.get('vulns', [])
            if not isinstance(vulns, list):
                raise ValueError('Invalid advisory list')
            for v in vulns:
                if not isinstance(v.get('id'), str) or not v['id']:
                    raise ValueError('Missing advisory identity')
                findings[name].add(v['id'])
            token = result.get('next_page_token')
            if token:
                if not isinstance(token, str) or (name, token) in seen:
                    raise ValueError('Invalid or repeated advisory page token')
                seen.add((name, token))
                following.append((name, dict(q, page_token=token)))
        pending = following
    raise ValueError('Advisory pagination limit reached')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('lock', type=Path)
    parser.add_argument('--inventory-only', action='store_true')
    args = parser.parse_args()
    inv = inventory(args.lock.read_bytes())
    report = dict(inv, endpoint=ENDPOINT, checked_at=datetime.datetime.now(datetime.timezone.utc).isoformat(), status='NOT_SCANNED')
    if args.inventory_only:
        print(json.dumps(report, indent=2))
        return 0
    try:
        report['findings'] = scan(inv)
    except Exception as e:
        report.update(status='INCOMPLETE', error=str(e))
        print(json.dumps(report, indent=2))
        return 2
    report['status'] = 'ADVISORIES_FOUND' if report['findings'] else 'NO_KNOWN_HOSTED_ADVISORIES_RETURNED'
    print(json.dumps(report, indent=2))
    return 1 if report['findings'] else 0


if __name__ == '__main__':
    sys.exit(main())
