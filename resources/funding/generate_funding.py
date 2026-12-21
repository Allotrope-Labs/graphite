"""Render the local README pair. No connection to a payment service or plugin."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = HERE.parent / 'data/funding.json'
OUTPUT = ROOT / 'docs/assets/funding'


def generate():
    config = json.loads(DATA.read_text(encoding='utf-8'))
    for track, key in zip(config['tracks'], ('CORE_AMOUNT', 'ANDROID_AMOUNT', 'IPAD_AMOUNT')):
        value = os.getenv(key, '').strip()
        if value:
            if not re.fullmatch(r'[0-9]{1,7}(?:\.[0-9]{1,2})?', value):
                raise ValueError(f'{key}: enter a non-negative USD total with up to two decimals')
            track['raised'] = float(value) if '.' in value else int(value)
    raw = (json.dumps(config, indent=2, allow_nan=False) + '\n').encode()
    with tempfile.TemporaryDirectory() as temp:
        files = [Path(temp) / name for name in ('loop.webp', 'still.webp')]
        subprocess.run(['node', HERE / 'renderer/render.mjs', *files], input=raw, check=True)
        pair = [file.read_bytes() for file in files]
    stamp = hashlib.sha256(b''.join(pair)).hexdigest()[:16]
    updates = {}
    for lang in ('README.md', 'README.ru.md'):
        path = ROOT / lang
        body = path.read_text(encoding='utf-8')
        text, count = re.subn(r'docs/assets/funding/[0-9a-f]{16}-(?=(?:loop|still)\.webp)',
                              f'docs/assets/funding/{stamp}-', body)
        if count != 2:
            raise ValueError(f'Expected funding picture in {lang}')
        updates[path] = text
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for file, data in zip(files, pair):
        (OUTPUT / f'{stamp}-{file.name}').write_bytes(data)
    for path, text in updates.items():
        path.write_text(text, encoding='utf-8', newline='\n')
    for file in OUTPUT.glob('*.webp'):
        if re.fullmatch(r'[0-9a-f]{16}-(loop|still)\.webp', file.name) and not file.name.startswith(stamp):
            file.unlink()
    DATA.write_bytes(raw)
    print(f'Funding: {stamp} / 40 frames / 8 FPS / static fallback')


if __name__ == '__main__':
    generate()
