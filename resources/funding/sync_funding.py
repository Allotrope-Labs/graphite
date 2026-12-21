"""Import a published Graphite-Resources banner without running its generator."""
import hashlib
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[2]
REPO = 'DM-13-Prod/Graphite-Resources'
GOALS = [('#Core', 350), ('#Android', 1000), ('#iPad', 1500)]
ART = 'docs/assets/funding'
CURRENT = f'https://raw.githubusercontent.com/{REPO}/main/output/current/'
REFERENCES = re.compile(rb'(srcset|src)="' + re.escape(CURRENT.encode())
                        + rb'(still|loop)\.webp\?v=([0-9a-f]{16})"')


def download(url, limit):
    with urlopen(url, timeout=30) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('Oversized funding resource')
    return data


def validate(feed):
    if (type(feed.get('schemaVersion')) is not int or feed['schemaVersion'] != 1
            or feed.get('currency') != 'USD' or feed.get('fps') != 8):
        raise ValueError('Expected a schema 1 USD snapshot at 8 FPS')
    tracks = feed.get('tracks')
    if not isinstance(tracks, list) or len(tracks) != len(GOALS):
        raise ValueError('Expected three tracks')
    for track, (tag, goal) in zip(tracks, GOALS):
        if (set(track) != {'tag', 'raised', 'goal'} or track['tag'] != tag or track['goal'] != goal):
            raise ValueError(f'Track or goal differs from the README table: {tag}')
        amount = track['raised']
        if (type(amount) not in (int, float) or not 0 <= amount < 10_000_000
                or round(amount * 100) / 100 != amount):
            raise ValueError(f'Invalid USD amount for {tag}')
    banner = feed['banner']
    digest = banner['sha256']
    if not re.fullmatch('[0-9a-f]{64}', digest):
        raise ValueError('Invalid SHA-256')
    for kind in ('loop', 'still'):
        if banner[kind] != f'output/{digest[:16]}-{kind}.webp':
            raise ValueError('Unexpected funding image path')
    return digest


def check_webp(data, kind):
    if (len(data) < 30 or data[:4] != b'RIFF' or data[8:12] != b'WEBP'
            or int.from_bytes(data[4:8], 'little') != len(data) - 8):
        raise ValueError('Expected a complete WebP file')
    if kind == 'loop' and data[12:16] == b'VP8X' and data[20] & 2:
        width = int.from_bytes(data[24:27], 'little') + 1
        height = int.from_bytes(data[27:30], 'little') + 1
    elif kind == 'still' and data[12:16] == b'VP8L' and data[20] == 0x2f:
        dimensions = int.from_bytes(data[21:25], 'little')
        width, height = (dimensions & 0x3fff) + 1, ((dimensions >> 14) & 0x3fff) + 1
    else:
        raise ValueError(f'Unexpected WebP encoding for {kind}')
    if (width, height) != (1120, 336):
        raise ValueError('Expected a 1120 x 336 banner')


def sync(root=ROOT):
    ref = json.loads(download(f'https://api.github.com/repos/{REPO}/git/ref/heads/main', 16_384))
    revision = ref['object']['sha']
    if not re.fullmatch('[0-9a-f]{40}', revision):
        raise ValueError('Invalid public revision')
    base = f'https://raw.githubusercontent.com/{REPO}/{revision}/'
    feed = json.loads(download(base + 'data/funding.json', 16_384))
    digest = validate(feed)
    stamp = digest[:16]
    updates = {}
    for kind in ('loop', 'still'):
        data = download(base + feed['banner'][kind], 8 * 1024 * 1024)
        check_webp(data, kind)
        updates[root / ART / f'{stamp}-{kind}.webp'] = data
    if hashlib.sha256(b''.join(updates.values())).hexdigest() != digest:
        raise ValueError('Funding image pair does not match the snapshot')

    # The URL always follows main. Refresh only the cache key after verification.
    previous = set()
    for name in ('README.md', 'README.ru.md'):
        path = root / name
        body = path.read_bytes()
        refs = REFERENCES.findall(body)
        if [(attr, kind) for attr, kind, _ in refs] != [(b'srcset', b'still'), (b'src', b'loop')]:
            raise ValueError(f'Expected one funding picture in {name}')
        for _, kind, old in refs:
            previous.add(root / ART / f'{old.decode()}-{kind.decode()}.webp')
        updates[path] = REFERENCES.sub(lambda m: m[0].replace(m[3], stamp.encode()), body)

    changes = {p: data for p, data in updates.items() if not p.exists() or p.read_bytes() != data}
    if changes:
        with TemporaryDirectory(dir=root) as tmp:
            for path, data in changes.items():
                (Path(tmp) / path.name).write_bytes(data)
            (root / ART).mkdir(parents=True, exist_ok=True)
            for path in changes:
                (Path(tmp) / path.name).replace(path)
        for path in previous - updates.keys():
            path.unlink(missing_ok=True)
    print(f'Graphite-Resources@{revision}: verified {stamp}, {len(changes)} files updated')


if __name__ == '__main__':
    sync()
