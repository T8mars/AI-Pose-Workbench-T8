#!/usr/bin/env python3
"""Compact only a temporary desktop package. Source PNGs and WebPs are untouched."""
from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from math import log10
from pathlib import Path
import json
import os
import re
from PIL import Image, ImageChops, ImageStat

POSE = r't8_editorial_P(?:08[1-9]|09\d|1[0-7]\d|180)_(?:front|side|diag|low|high)'
FOLDERS = {
    'line': ('assets/system-poses/img', re.compile(POSE + r'\.png')),
    'depth': ('assets/system-poses/img/depth', re.compile(POSE + r'\.webp')),
    'portrait': ('assets/system-portraits/img', re.compile(r'T8-FACE-R2-(?:0[0-9]\d|100)\.webp')),
}

def measurements(source, packed):
    delta = ImageChops.difference(source, packed)
    variance = sum(r * r for r in ImageStat.Stat(delta).rms) / 3
    return (100 if variance == 0 else 10 * log10(255 ** 2 / variance),
            max(high for _, high in delta.getextrema()))

def encodings(source, kind):
    if kind == 'line':
        # Preserve 8-bit tonal detail, white-paper antialiasing and dimensions.
        yield source.convert('L'), 'PNG', {'optimize': True}, 53.0, 15
    elif kind == 'depth':
        # Preserve geometry and bound decoded depth differences.
        yield source, 'WEBP', {'quality': 98, 'method': 4}, 48.0, 7
    elif kind == 'portrait':
        for quality in (95, 97, 99):
            yield source, 'WEBP', {'quality': quality, 'method': 4}, 38.0, None

def compress(root, kind, file):
    if file.resolve() != file or not file.is_relative_to(root):
        raise ValueError(f'Not a safe staged asset: {file}')
    original = file.read_bytes()
    with Image.open(BytesIO(original)) as opened:
        source = opened.convert('RGB')
        source_format = opened.format
    for pixels, fmt, options, min_psnr, max_delta in encodings(source, kind):
        if fmt != source_format:
            raise ValueError(f'Unexpected container for {file}')
        memory = BytesIO()
        pixels.save(memory, fmt, **options)
        encoded = memory.getvalue()
        if len(encoded) >= len(original):
            continue
        with Image.open(BytesIO(encoded)) as decoded:
            if decoded.format != source_format or decoded.size != source.size:
                raise ValueError(f'Image format/dimensions changed for {file}')
            score, peak = measurements(source, decoded.convert('RGB'))
        if score < min_psnr or (max_delta is not None and peak > max_delta):
            continue
        tmp = file.with_suffix(file.suffix + '.t8-pack-pending')
        with tmp.open('xb') as out:
            out.write(encoded)
        tmp.replace(file)
        if file.read_bytes() != encoded:
            raise ValueError(f'Package write verification failed: {file}')
        return kind, len(original), len(encoded), score
    return kind, len(original), len(original), 100

def main():
    arg = ArgumentParser(description=__doc__)
    arg.add_argument('dist', type=Path)
    cfg = arg.parse_args()
    root = cfg.dist.resolve(strict=True)
    stage = root.parent
    if root.name != 'dist' or not stage.name.startswith('app-') or stage.parent.name != '.desktop-build':
        arg.error('Expected a temporary .desktop-build/app-*/dist staging directory.')
    if not (root/'index.html').is_file():
        arg.error('Expected a complete staging dist.')
    tasks = [(root, kind, path) for kind,(folder,pattern) in FOLDERS.items()
             for path in sorted((root/folder).glob('*')) if pattern.fullmatch(path.name)]
    report={k:{'seen':0,'optimized':0,'before':0,'after':0,'min_psnr':100} for k in FOLDERS}
    with ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 2)) as pool:
        for kind,old,new,score in pool.map(lambda args: compress(*args),tasks):
            row=report[kind];row['seen']+=1;row['optimized']+=new<old
            row['before']+=old;row['after']+=new;row['min_psnr']=min(score,row['min_psnr'])
    for row in report.values():
        row['min_psnr']=round(row['min_psnr'],2)
    print('Portable gallery packing '+json.dumps(report,sort_keys=True),flush=True)

if __name__=='__main__':
    main()

