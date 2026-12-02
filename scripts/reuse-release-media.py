"""Use verified media encodings from a previous release when the source gallery is unchanged.

Leaves both builds untouched. Rewrites only known PNG-to-WebP paths in the new compiled
JavaScript. A changed source asset requires a fresh, independently verified transport build.
"""
import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path

AREAS = ('assets/system-poses/', 'assets/system-portraits/', 'assets/system-costumes/')
MIME = {'png', 'jpg', 'jpeg', 'webp', 'avif', 'gif'}
HASH = re.compile(r'^[a-f0-9]{64}$')
LINE = re.compile(rb'assets/system-poses/img/t8_editorial_[A-Za-z0-9_]+\.png')

def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def walk(root):
    paths = {}
    for f in root.rglob('*'):
        if f.is_symlink() or f.is_junction():
            raise ValueError('Junctions and symlinks are not release inputs')
        if f.is_file():
            name = f.relative_to(root).as_posix()
            if '\\' in name or not name.isascii():
                raise ValueError('Unexpected release path: ' + name)
            paths[name] = f
    return paths

def media(files):
    return {k:v for k,v in files.items() if k.startswith(AREAS)}

def prepare(current, previous_raw, previous_packed, audited_hashes, output):
    roots = [p.resolve(strict=True) for p in (current, previous_raw, previous_packed)]
    out = output.resolve()
    if out.exists() or any(out.is_relative_to(p) or p.is_relative_to(out) for p in roots):
        raise ValueError('Expected an independent fresh output path')
    now, raw, packed = [walk(root) for root in roots]
    current_media, raw_media, packed_media = map(media, (now, raw, packed))
    if not current_media or set(current_media) != set(raw_media) or len(packed_media) != len(raw_media):
        raise ValueError('Catalog media paths changed; rebuild the transport assets')
    ledger = json.loads(audited_hashes.read_bytes())
    if not isinstance(ledger, dict) or set(ledger) != set(packed_media):
        raise ValueError('Packed media ledger does not match the verified previous release')
    if any(not isinstance(v, str) or HASH.fullmatch(v) is None for v in ledger.values()):
        raise ValueError('Invalid prior hash ledger')
    remaps = {}
    for k, f in current_media.items():
        if f.suffix.lstrip('.').lower() not in MIME or digest(f) != digest(raw_media[k]):
            raise ValueError('Catalog media bytes changed: ' + k)
        if k in packed_media:
            continue
        if not LINE.fullmatch(k.encode()) or (to := k[:-4]+'.webp') not in packed_media:
            raise ValueError('Missing verified transport image: ' + k)
        remaps[k.encode()] = to.encode()
    if (set(raw_media) - {k.decode() for k in remaps}) | {k.decode() for k in remaps.values()} != set(packed_media):
        raise ValueError('Packed name set cannot reproduce this catalog')
    for k, f in packed_media.items():
        if digest(f) != ledger[k]:
            raise ValueError('Packed media digest differs: ' + k)
    if not {'index.html','t8-build.json'} <= set(now):
        raise ValueError('Current build is incomplete')
    seen = set()
    def replace(m):
        if m[0] in remaps:
            seen.add(m[0])
        return remaps.get(m[0], m[0])
    for k, f in now.items():
        if k in current_media:
            continue
        target = out/k
        target.parent.mkdir(parents=True,exist_ok=True)
        if k.startswith('assets/') and k.endswith('.js'):
            target.write_bytes(LINE.sub(replace,f.read_bytes()))
        else:
            shutil.copyfile(f,target)
    if seen != set(remaps):
        raise ValueError('A converted media path is missing from the new compiled app')
    for k, f in packed_media.items():
        target = out/k
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(f,target)
        if digest(target) != ledger[k]:
            raise ValueError('Packed copy verification failed: ' + k)
    return {'media':len(current_media),'rewrittenPaths':len(remaps),'totalBytes':sum(p.stat().st_size for p in out.rglob('*') if p.is_file())}

if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    for arg in ('current','previous_raw','previous_packed','audited_hashes','output'):
        cli.add_argument(arg,type=Path)
    args=cli.parse_args()
    print(json.dumps(prepare(args.current,args.previous_raw,args.previous_packed,args.audited_hashes,args.output)))
