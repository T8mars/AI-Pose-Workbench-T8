#!/usr/bin/env python3
"""Prepare compact, pixel-checked media in a fresh copy of a production Vite dist.

Requires Pillow. Build first, then pass the dist as source and an unused output
directory. Use the output as dist for both Windows and legacy browser packaging.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from io import BytesIO
import json
from math import log10
import os
from pathlib import Path
import re
import shutil

from PIL import Image, ImageChops, ImageStat


POSE = r't8_editorial_P(?:08[1-9]|09[0-9]|1[0-9]{2}|2[0-9]{2}|3[0-8][0-9]|39[0-7])_(?:front|side|diag|low|high)'
FILES = {
    'line': ('assets/system-poses/img', POSE + r'\.png'),
    'depth': ('assets/system-poses/img/depth', POSE + r'\.webp'),
    'line-thumb': ('assets/system-poses/thumbs', POSE + r'\.jpg'),
    'depth-thumb': ('assets/system-poses/thumbs/depth', POSE + r'\.webp'),
    'portrait': ('assets/system-portraits/img', r'T8-FACE-R[234]-(?:0[0-9][1-9]|0[1-9]0|100)\.webp'),
}
OPTIONS = {
    'line': ((88, 90, 94, 98, 100), 44.0, 24),
    'depth': ((94, 96, 98, 100), 48.0, 8),
    'line-thumb': ((85, 90, 95), 39.0, 35),
    'depth-thumb': ((94, 97, 100), 46.0, 10),
    'portrait': ((89, 92, 95, 98, 100), 38.0, None),
}


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def encode(root, kind, file):
    original = file.read_bytes()
    previous = file.relative_to(root).as_posix()
    qualities, minimum, peak_limit = OPTIONS[kind]
    if file.name.startswith('t8_editorial_P397_'):
        # These repaired originals and corresponding thumbnails/depth were reviewed
        # by exact hash. Keep their package bytes and their existing URLs intact.
        with Image.open(BytesIO(original)) as opened:
            size = opened.size
        return {'kind': kind, 'old': previous, 'path': previous,
                'rawSha256': digest(original), 'sha256': digest(original), 'dimensions': size,
                'rawSize': len(original), 'size': len(original), 'psnr': 100.0, 'maxDelta': 0}
    with Image.open(BytesIO(original)) as opened:
        expected = {'line': 'PNG', 'line-thumb': 'JPEG'}.get(kind, 'WEBP')
        if opened.format != expected:
            raise ValueError(f'Unexpected source format: {previous}')
        if 'A' in opened.getbands() and opened.getchannel('A').getextrema() != (255, 255):
            raise ValueError(f'Unexpected non-opaque alpha channel: {previous}')
        source = opened.convert('RGB')
    destination, final, psnr, peak = file, original, 100.0, 0
    for quality in (*qualities, None) if kind == 'line' else qualities:
        memory = BytesIO()
        output_format = 'JPEG' if kind == 'line-thumb' else 'WEBP'
        if output_format == 'JPEG':
            source.save(memory, output_format, quality=quality, subsampling=0, optimize=True)
        else:
            source.save(memory, output_format, quality=quality or 90, method=3, lossless=quality is None)
        encoded = memory.getvalue()
        if len(encoded) >= len(original):
            continue
        with Image.open(BytesIO(encoded)) as decoded:
            if decoded.format != output_format or decoded.size != source.size:
                raise ValueError(f'Unexpected output format or size: {previous}')
            delta = ImageChops.difference(source, decoded.convert('RGB'))
        variance = sum(r * r for r in ImageStat.Stat(delta).rms) / 3
        score = 100.0 if variance == 0 else 10 * log10(255 ** 2 / variance)
        maximum = max(high for _, high in delta.getextrema())
        if score >= minimum and (peak_limit is None or maximum <= peak_limit):
            if kind == 'line':
                destination = file.with_suffix('.webp')
            final, psnr, peak = encoded, score, maximum
            break
    if destination != file:
        with destination.open('xb') as stream:
            stream.write(final)
        file.unlink()
    elif final != original:
        file.write_bytes(final)
    if digest(destination.read_bytes()) != digest(final):
        raise IOError(f'Image write did not verify: {previous}')
    return {'kind': kind, 'old': previous, 'path': destination.relative_to(root).as_posix(),
            'rawSha256': digest(original), 'sha256': digest(final), 'dimensions': source.size,
            'rawSize': len(original), 'size': len(final), 'psnr': round(psnr, 3), 'maxDelta': peak}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for param in ('source', 'output', 'ledger'):
        parser.add_argument(param, type=Path)
    options = parser.parse_args()
    source, output, ledger = (p.resolve() for p in (options.source, options.output, options.ledger))
    if (not (source/'t8-build.json').is_file() or not (source/'index.html').is_file()
            or output.exists() or ledger.exists()
            or output.is_relative_to(source) or source.is_relative_to(output)
            or ledger.is_relative_to(output) or ledger.is_relative_to(source)):
        parser.error('Expected a complete build and fresh independent output and ledger paths.')
    if any(p.is_symlink() or p.is_junction() for p in source.rglob('*')):
        parser.error('Build contains a symbolic link or directory junction.')
    shutil.copytree(source, output)
    tasks = [(output, kind, path) for kind, (folder, pattern) in FILES.items()
             for path in sorted((output/folder).iterdir()) if re.fullmatch(pattern, path.name)]
    if not tasks:
        raise ValueError('Missing first-party assets in production build.')
    with ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 2)) as pool:
        rows = list(pool.map(lambda task: encode(*task), tasks))

    # Rewrite only CDN-relative paths for assets whose container changed.
    remaps = {row['old']: row['path'] for row in rows if row['old'] != row['path']}
    found = set()
    if remaps:
        pattern = re.compile(r'assets/system-poses/img/' + POSE + r'\.png')
        for chunk in sorted((output/'assets').glob('*.js')):
            contents = chunk.read_text(encoding='utf-8')
            def replace(match):
                old = match[0]
                if old in remaps:
                    found.add(old)
                return remaps.get(old, old)
            packed = pattern.sub(replace, contents)
            if packed != contents:
                chunk.write_text(packed, encoding='utf-8', newline='\n')
    if found != remaps.keys():
        raise ValueError('Line assets have missing compiled references: ' + str(sorted(remaps.keys() - found)))
    ledger.write_text(json.dumps(rows, indent=2)+'\n', encoding='utf-8')
    for kind in FILES:
        items = [r for r in rows if r['kind'] == kind]
        if items:
            print(kind, len(items), 'bytes',
                  sum(r['rawSize'] for r in items), '->', sum(r['size'] for r in items),
                  'PSNR >=', min(r['psnr'] for r in items),
                  'maximum decoded difference', max(r['maxDelta'] for r in items), flush=True)
    print('Rewritten package-only image references:', len(found), flush=True)


if __name__ == '__main__':
    main()
