"""Use a single signed Ubuntu archive rather than runner mirror-list failover."""
import os
from pathlib import Path
import re
import sys

OFFICIAL = 'https://archive.ubuntu.com/ubuntu'
SECURITY = 'https://security.ubuntu.com/ubuntu'
ALLOWED = {
    'mirror+file:/etc/apt/apt-mirrors.txt',
    'http://azure.archive.ubuntu.com/ubuntu',
    'https://azure.archive.ubuntu.com/ubuntu',
    'http://archive.ubuntu.com/ubuntu',
    OFFICIAL,
    'http://security.ubuntu.com/ubuntu',
    SECURITY,
}

def configure(text):
    parts = re.split(r'(\n[ \t]*\n)', text)
    changed = 0
    for i in range(0, len(parts), 2):
        stanza = parts[i]
        uri = re.search(r'^URIs:[ \t]+([^\n]+)$', stanza, re.M)
        if not uri:
            continue
        values = uri.group(1).split()
        if not values or not all(v.rstrip('/') in ALLOWED for v in values):
            raise ValueError('Unexpected Ubuntu source URI; refusing to rewrite')
        suite = re.search(r'^Suites:[ \t]+([^\n]+)$', stanza, re.M)
        signed = re.search(r'^Signed-By:[ \t]+([^\n]+)$', stanza, re.M)
        if not suite or not signed or signed.group(1).strip() != '/usr/share/keyrings/ubuntu-archive-keyring.gpg':
            raise ValueError('Missing expected Ubuntu signature configuration')
        suites = suite.group(1).split()
        if not suites or any(s not in ('noble','noble-updates','noble-backports','noble-security') for s in suites):
            raise ValueError('Unexpected Ubuntu release suites')
        if re.search(r'^(Trusted|Allow-Insecure|Allow-Weak|Allow-Downgrade-To-Insecure):[ \t]*yes', stanza, re.M | re.I):
            raise ValueError('Insecure source configuration')
        target = SECURITY if suites == ['noble-security'] else OFFICIAL
        parts[i] = stanza[:uri.start()] + 'URIs: ' + target + stanza[uri.end():]
        changed += 1
    if not changed:
        raise ValueError('No Ubuntu source stanzas found')
    return ''.join(parts)

def main():
    if os.environ.get('GITHUB_ACTIONS') != 'true' or os.geteuid() != 0:
        raise RuntimeError('Only run as root on a disposable GitHub Actions runner')
    release = Path('/etc/os-release').read_text()
    if not re.search(r'^VERSION_CODENAME=noble$', release, re.M):
        raise RuntimeError('Expected Ubuntu 24.04')
    path = Path('/etc/apt/sources.list.d/ubuntu.sources')
    original = path.read_text()
    updated = configure(original)
    path.write_text(updated)
    print('Ubuntu source URIs pinned to official HTTPS archives; suite and signature settings preserved.')

if __name__ == '__main__':
    main()
