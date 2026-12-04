"""Verify staged CI assets against independently audited known-good content."""
import argparse
import hashlib
from pathlib import Path

# Canonical inventory: sorted relative path, byte count, SHA256, tab separated.
EXPECTED = {
    'ocr': (16, 36097016, '09e51d659077c29e7f053e95ad43622521d95da8eb5eac13b3c2b7cb1ea8e406'),
    'vision': (61, 3477578, 'a81ef15006a828cbdebc28e37274f26b82bee858a00c1f20757495071712564f'),
    'fixture': (1, 41038, '1206360ab5f3d61075ae7714b8e789a41f854c3071ea75fc48d28ba9daa779fb'),
}


def inventory(root, only=None):
    if root.is_symlink() or not root.is_dir():
        raise ValueError(f'Invalid asset root: {root}')
    paths = [root / only] if only else list(root.rglob('*'))
    rows = []
    for path in paths:
        if path.is_symlink():
            raise ValueError(f'Symlink not allowed: {path}')
        if path.is_dir() and only is None:
            continue
        if not path.is_file():
            raise ValueError(f'Missing or nonregular asset: {path}')
        name = path.relative_to(root).as_posix()
        if not name.isascii() or any(c in name for c in '\t\r\n'):
            raise ValueError(f'Invalid asset name: {name!r}')
        with path.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        rows.append((name, path.stat().st_size, digest))
    canonical = ''.join(f'{name}\t{size}\t{digest}\n' for name, size, digest in sorted(rows))
    return len(rows), sum(row[1] for row in rows), hashlib.sha256(canonical.encode('ascii')).hexdigest()


def verify(root, expected, only=None):
    actual = inventory(root, only)
    if actual != expected:
        raise ValueError(f'Asset integrity mismatch: {root}: expected {expected}, got {actual}')
    return actual


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--web-root', type=Path, default=Path('web'))
    parser.add_argument('--with-fixture', action='store_true')
    args = parser.parse_args()
    for kind, path in [('ocr', 'vendor/ocr-v1'), ('vision', 'vendor/vision-v1')]:
        print(kind, verify(args.web_root / path, EXPECTED[kind]))
    if args.with_fixture:
        print('fixture', verify(args.web_root / 'test-fixtures', EXPECTED['fixture'], 'mobilenet-cat.jpg'))


if __name__ == '__main__':
    main()
