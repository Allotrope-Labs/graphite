#!/usr/bin/env python3
"""Offline Graphite JSON / GRPH 1.0 and 1.1 converter. Python 3.10+, standard library.

Run python graphite.py --help. No Obsidian, Node, plugin or network required.
"""
import argparse
import gzip
import hashlib
import io
import json
import math
import os
import re
import shutil
import struct
import sys
import tempfile
import unicodedata
import zlib
from collections import defaultdict
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

MAGIC = b'GRPH\r\n\x1a\n'
HEADER = struct.Struct('<8sHHIIIQ')
POINT = struct.Struct('<ddddB')
MAX_BLOCK = 262144
MAX_DIR = 16 << 20
MAX_ENTRIES = 100000
MAX_FILE = 512 << 20
MAX_META = 96 << 20
MAX_DECODED = 256 << 20
MAX_POINTS = 3000000
FIELDS = ('x', 'y', 'pressure', 't')
SHA = hashlib.sha256


class Invalid(ValueError):
    def __init__(self, message, code=4):
        super().__init__(message)
        self.code = code


def require(ok, message, code=4):
    if not ok:
        raise Invalid(message, code)


def pairs(items):
    obj = {}
    for key, value in items:
        require(key not in obj, 'Duplicate JSON key')
        obj[key] = value
    return obj


def number(token):
    value = float(token)
    require(math.isfinite(value) and abs(value) < 2**53, 'Number outside supported range', 3)
    require(value != 0 or not re.search('[1-9]', token.lower().split('e')[0]), 'Number underflow', 3)
    return int(token) if token != '-0' and re.fullmatch('-?[0-9]+', token) else value


def loads(data):
    source = data.decode('utf-8')
    depth = 0
    # Bound nesting before invoking the native recursive parser.
    for token in re.finditer(r'"(?:[^"\\]++|\\.)*"|[\[\]{}]' if sys.version_info >= (3, 11)
                             else r'"(?:[^"\\]|\\.)*"|[\[\]{}]', source):
        if token[0][0] != '"':
            depth += 1 if token[0] in ('[', '{') else -1
            require(depth <= 128, 'JSON depth exceeded', 6)
    return json.loads(source, object_pairs_hook=pairs, parse_int=number,
                      parse_float=number, parse_constant=number)


def dump(obj, pretty=False):
    return json.dumps(obj, allow_nan=False, ensure_ascii=False, indent=2 if pretty else None,
                      separators=None if pretty else (',', ':')).encode('utf-8', 'backslashreplace')


def samples_of(doc):
    profile = doc.get('recognitionProfile')
    symbols = profile.get('symbols') if isinstance(profile, dict) else None
    return symbols.get('samples', []) if isinstance(symbols, dict) else []


def numeric(n):
    return type(n) in (int, float) and math.isfinite(n)


def validate(doc, legacy=False):
    if legacy and isinstance(doc, list):
        return
    require(isinstance(doc, dict), 'Expected document object')
    version = doc.get('version', 0)
    if legacy and type(version) is int and 0 <= version < 6:
        require(doc.get('format', 'graphite') == 'graphite' and any(isinstance(doc.get(k), list)
                for k in ('strokes', 'wetStrokes', 'nodes')), 'Unknown JSON document')
        return
    require(doc.get('format') == 'graphite' and type(version) is int and version in (6, 7), 'Expected Graphite v6 or v7', 3)
    fields = doc.get('fieldProfile')
    require(isinstance(fields, dict) and numeric(fields.get('version')) and fields['version'] == 1, 'Invalid field profile')
    require(not legacy or isinstance(samples_of(doc), list), 'Invalid samples')
    for k, lo, hi in (('paddingCells', 0, 64), ('smoothingCells', 0, 32), ('blockingMaxGapCells', 0, 128),
                      ('clusterXRadiusFast', 1, 4096), ('clusterXRadiusSlow', 1, 4096), ('clusterYRadius', 1, 4096),
                      ('fastTimeGapMs', 0, 60000), ('lineTolerancePx', 1, 4096)):
        v = fields.get(k)
        require(numeric(v) and lo <= v <= hi and (not k.endswith('Cells') or int(v) == v), 'Invalid field ' + k)
    size = doc.get('canvas', {}).get('cellSize')
    require(numeric(size) and 4 <= size <= 128, 'Invalid canvas')
    for key in ('contentReserves', 'strokeLinks', 'fileLinks', 'strokeTags', 'markdownEmbeds', 'flashcards',
                'highlights', 'separations', 'strokeWidthModifiers', 'strokeColorGroups'):
        require(isinstance(doc.get(key, []), list), 'Invalid ' + key)
    reserves = set()
    for area in [doc, *doc.get('contentReserves', [])]:
        if area is not doc:
            ident = area['id']
            polygon = area['placement']['polygon']
            require(isinstance(ident, str) and ident and ident not in reserves and len(polygon) == 4 and
                    all(numeric(p[k]) for p in polygon for k in ('x', 'y')), 'Invalid reserve')
            reserves.add(ident)
        ids, nodes = set(), set()
        require(isinstance(area['nodes'], list) and isinstance(area['wetStrokes'], list), 'Invalid canvas lists')
        for node in area['nodes']:
            ident = node['id']
            require(isinstance(ident, str) and ident and ident not in nodes and isinstance(node['strokes'], list)
                    and node['strokes'], 'Invalid or duplicate node')
            nodes.add(ident)
        for stroke in strokes(area):
            ident, points = stroke['id'], stroke['points']
            require(isinstance(ident, str) and ident and ident not in ids, 'Invalid or duplicate stroke')
            ids.add(ident)
            if isinstance(points, list):
                require(points and all(numeric(p[0]) and numeric(p[1]) if isinstance(p, list)
                        else numeric(p['x']) and numeric(p['y']) for p in points), 'Invalid point')
            else:
                require(not legacy and isinstance(points, dict), 'Invalid point array')
    if version == 7 and 'webLinks' in doc:
        validate_web(doc)


def identities(stroke):
    result = {stroke['id'], *stroke.get('originIds', [])}
    for key in ('primitiveSources', 'originalStrokes'):
        for source in stroke.get(key, []):
            result.update(identities(source))
    for source in (stroke.get('symbol') or {}).get('originalStrokes', []):
        result.update(identities(source))
    return result


def validate_web(doc):
    def valid_id(value):
        return isinstance(value, str) and bool(value)

    require(isinstance(doc['webLinks'], list), 'Invalid web links')
    owners, groups = {}, set()
    for area in [doc, *doc.get('contentReserves', [])]:
        for stroke in strokes(area):
            ids = identities(stroke)
            for ident in ids:
                owners[ident] = ids if ident not in owners else None
    controls = re.compile(r'[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]')
    for group in doc['webLinks']:
        require(valid_id(group['id']) and group['id'] not in groups, 'Invalid web group')
        groups.add(group['id'])
        sources, targets = group['sourceStrokeIds'], group['targets']
        require(isinstance(sources, list) and sources and all(map(valid_id, sources)), 'Invalid web sources')
        selected = set(sources)
        require(len(sources) == len(selected) and all(owners.get(k) and owners[k] <= selected for k in selected),
                'Missing or ambiguous web sources')
        require(isinstance(targets, list) and targets, 'Invalid web targets')
        seen, urls = set(), set()
        for target in targets:
            url, alias = target['url'], target['alias']
            require(target['kind'] == 'web' and valid_id(target['id']) and target['id'] not in seen and
                    isinstance(alias, str) and not controls.search(alias), 'Invalid web target')
            require(isinstance(url, str) and url.isascii() and len(url) <= 8192 and not controls.search(url)
                    and re.fullmatch(r'https?://[^/?#@]+/.*', url) and ' ' not in url and '\\' not in url, 'Invalid URL')
            parsed = urlsplit(url)
            require(parsed.hostname and parsed.username is None and parsed.netloc == parsed.netloc.lower() and
                    not parsed.netloc.endswith(':') and parsed.port != (443 if parsed.scheme == 'https' else 80)
                    and url not in urls, 'Invalid or duplicate web address')
            seen.add(target['id'])
            urls.add(url)


def strokes(area):
    yield from area['wetStrokes']
    for node in area['nodes']:
        yield from node['strokes']


def encode_points(points):
    raw = b''.join(POINT.pack(*(p[k] for k in FIELDS), int(p.get('move', False))) for p in points)
    out = bytearray()
    for col in range(POINT.size):
        last = 0
        for value in raw[col::POINT.size]:
            out.append((value - last) & 255)
            last = value
    return bytes(out)


def decode_points(raw):
    rows = bytearray(len(raw))
    count = len(raw) // POINT.size
    for col in range(POINT.size):
        value = 0
        for i in range(count):
            value = (value + raw[col * count + i]) & 255
            rows[i * POINT.size + col] = value
    result = []
    for x, y, pressure, t, flag in POINT.iter_unpack(rows):
        require(flag in (0, 1) and 0 <= pressure <= 1 and all(abs(n) < 2**53 for n in (x, y, t)), 'Invalid point data')
        item = dict(x=x, y=y, pressure=pressure, t=t)
        if flag:
            item['move'] = True
        result.append(item)
    return result


class Reader:
    def __init__(self, stream):
        self.stream = stream
        self.size = stream.seek(0, 2)
        require(0 < self.size <= MAX_FILE, 'File size outside budget', 6 if self.size else 4)
        stream.seek(0)
        head = stream.read(64)
        self.rows, self.refs = {}, {}
        self.block = lru_cache(maxsize=8)(self._block)
        self.binary = head.startswith(MAGIC)
        if not self.binary:
            stream.seek(0)
            self.doc = loads(stream.read().removeprefix(b'\xef\xbb\xbf'))
            validate(self.doc, True)
            return
        require(len(head) == 64, 'Truncated header')
        _, major, minor, flags, n, reserved, size = HEADER.unpack_from(head)
        require((major, flags, reserved) == (1, 0, 0) and minor in (0, 1), 'Unsupported GRPH revision', 3)
        require(0 < n <= MAX_DIR and size == self.size, 'Invalid file length')
        index = stream.read(n)
        require(SHA(head[:32] + index).digest() == head[32:], 'Directory checksum mismatch')
        data = loads(index)
        require(isinstance(data, dict) and set(data) == {'schema', 'blocks'} and data['schema'] == 6 + minor,
                'Unsupported document schema', 3)
        rows = data['blocks']
        require(isinstance(rows, list) and 0 < len(rows) <= MAX_ENTRIES, 'Invalid block count')
        self.base = n + 64
        at = decoded = points = metadata = 0
        meta = []
        for row in rows:
            require(isinstance(row, list) and len(row) == 7, 'Invalid row')
            ident, role, mode, offset, stored, length, digest = row
            require(all(type(v) is int for v in (ident, offset, stored, length)) and 0 < ident < 2**32
                    and ident not in self.rows and offset == at, 'Invalid block id or offset')
            require(role in ('meta', 'ink', 'samples') and mode in ('gzip', 'raw'), 'Unknown block type', 3)
            require(0 < stored <= MAX_BLOCK and 0 < length <= MAX_BLOCK and (mode != 'raw' or stored == length)
                    and re.fullmatch('[0-9a-f]{64}', digest), 'Invalid size or hash')
            if role == 'meta':
                require(len(meta) == len(self.rows), 'Non-contiguous metadata')
                meta.append(ident)
                metadata += length
            elif role == 'ink':
                require(length % 33 == 0 and length <= 4096 * 33, 'Invalid point block')
                points += length // 33
            at += stored
            decoded += length
            self.rows[ident] = row
        require(meta and self.base + at == size, 'Unexpected file length')
        require(metadata <= MAX_META and decoded <= MAX_DECODED and points <= MAX_POINTS, 'Memory budget', 6)
        self.doc = loads(b''.join(self.block(k) for k in meta))
        validate(self.doc)
        require(self.doc['version'] == 6 + minor, 'GRPH metadata version mismatch', 3)
        self._references()

    def _block(self, ident):
        _, role, mode, offset, size, length, digest = self.rows[ident]
        self.stream.seek(self.base + offset)
        data = self.stream.read(size)
        require(len(data) == size and SHA(data).hexdigest() == digest, f'Block {ident} checksum mismatch')
        if mode == 'gzip':
            decoder = zlib.decompressobj(31)
            data = decoder.decompress(data, length + 1)
            require(decoder.eof and not decoder.unused_data and not decoder.unconsumed_tail, 'Invalid gzip member')
        require(len(data) == length, 'Block length mismatch')
        if role == 'ink':
            return decode_points(data)
        if role == 'samples':
            array = loads(data)
            require(isinstance(array, list) and array, 'Invalid sample list')
            return array
        return data

    def _references(self):
        spans, used = defaultdict(list), set()
        for area in [self.doc, *self.doc.get('contentReserves', [])]:
            for stroke in strokes(area):
                ref = stroke['points']
                if isinstance(ref, list):
                    continue
                require(set(ref) == {'$points'} and isinstance(ref['$points'], list) and ref['$points'], 'Invalid spans')
                for span in ref['$points']:
                    require(isinstance(span, list) and len(span) == 3 and all(type(v) is int for v in span), 'Invalid span')
                    key, first, count = span
                    require(key in self.rows and self.rows[key][1] == 'ink' and first >= 0 and count > 0
                            and first + count <= self.rows[key][5] // 33, 'Invalid point range')
                    spans[key].append((first, count))
                self.refs[id(ref)] = ref['$points']
        ref = samples_of(self.doc)
        if not isinstance(ref, list):
            require(isinstance(ref, dict) and set(ref) == {'$lists'} and isinstance(ref['$lists'], list)
                    and ref['$lists'], 'Invalid sample reference')
            for key in ref['$lists']:
                require(type(key) is int and key not in used and key in self.rows and self.rows[key][1] == 'samples',
                        'Invalid sample block id')
                used.add(key)
            self.refs[id(ref)] = [(k, 0, None) for k in ref['$lists']]
        for key, row in self.rows.items():
            if row[1] == 'ink':
                cursor = 0
                for first, count in sorted(spans[key]):
                    require(first == cursor, 'Overlapping or missing ranges')
                    cursor += count
                require(cursor * 33 == row[5], 'Unreferenced ink')
            if row[1] == 'samples':
                require(key in used, 'Unreferenced samples')

    def verify(self):
        for key in self.rows:
            self.block(key)

    def export(self, out, pretty=False):
        # Resolve only the validated reference objects. Extended JSON fields
        # named $points / $lists elsewhere remain ordinary data.
        def values(ref):
            for k, start, count in self.refs[id(ref)]:
                items = self.block(k)
                yield from items[start:None if count is None else start + count]

        def emit(obj, depth):
            mapping = isinstance(obj, dict) and id(obj) not in self.refs
            if not isinstance(obj, (list, dict)):
                out.write(dump(obj))
                return
            out.write(b'{' if mapping else b'[')
            items = obj.items() if mapping else enumerate(obj if isinstance(obj, list) else values(obj))
            first = True
            for k, value in items:
                if not first:
                    out.write(b',')
                if pretty:
                    out.write(b'\n' + b'  ' * (depth + 1))
                first = False
                if mapping:
                    out.write(dump(k) + (b': ' if pretty else b':'))
                if id(obj) in self.refs:
                    out.write(dump(value))
                else:
                    emit(value, depth + 1)
            if pretty and not first:
                out.write(b'\n' + b'  ' * depth)
            out.write(b'}' if mapping else b']')
        emit(self.doc, 0)


def pack(doc):
    validate(doc, True)
    require(isinstance(doc, dict) and doc.get('version') in (6, 7), 'Pack requires v6 or v7', 3)
    parts = []

    def add(role, data):
        zipped = gzip.compress(data, compresslevel=6, mtime=0)
        mode, stored = ('gzip', zipped) if len(zipped) < len(data) else ('raw', data)
        key = len(parts) + 1
        parts.append((key, role, mode, stored, len(data)))
        return key

    def convert(stroke):
        points = stroke['points']
        if not all(isinstance(p, dict) and set(p).difference(('move',)) == set(FIELDS)
                   and p.get('move', True) is True and all(numeric(p[f]) for f in FIELDS)
                   and 0 <= p['pressure'] <= 1 for p in points):
            return stroke
        spans = []
        for start in range(0, len(points), 2048):
            chunk = points[start:start+2048]
            spans.append([add('ink', encode_points(chunk)), 0, len(chunk)])
        return {**stroke, 'points': {'$points': spans}}

    def area(src):
        return {**src, 'wetStrokes': [convert(s) for s in src['wetStrokes']],
                'nodes': [{**n, 'strokes': [convert(s) for s in n['strokes']]} for n in src['nodes']]}

    meta = area(doc)
    if 'contentReserves' in doc:
        meta['contentReserves'] = [area(r) for r in doc['contentReserves']]
    samples = samples_of(doc)
    if samples:
        profile = doc['recognitionProfile']
        symbols = profile['symbols']
        require(isinstance(samples, list), 'Invalid samples')
        batches = [dump(samples[i:i+32]) for i in range(0, len(samples), 32)]
        if all(len(b) <= MAX_BLOCK for b in batches):
            ref = {'$lists': [add('samples', b) for b in batches]}
            meta['recognitionProfile'] = {**profile, 'symbols': {**symbols, 'samples': ref}}
    raw = dump(meta)
    for i in range(0, len(raw), MAX_BLOCK):
        add('meta', raw[i:i+MAX_BLOCK])
    rows, payload = [], bytearray()
    for ident, role, mode, data, n in sorted(parts, key=lambda part: part[1] != 'meta'):
        rows.append([ident, role, mode, len(payload), len(data), n, SHA(data).hexdigest()])
        payload.extend(data)
    index = dump(dict(schema=doc['version'], blocks=rows))
    head = HEADER.pack(MAGIC, 1, doc['version'] - 6, 0, len(index), 0, 64 + len(index) + len(payload))
    data = head + SHA(head + index).digest() + index + payload
    check = Reader(io.BytesIO(data))
    restored = io.BytesIO()
    check.export(restored)
    require(loads(restored.getvalue()) == doc, 'Round trip mismatch')
    return data


def output(target, write):
    if target is None:
        with tempfile.SpooledTemporaryFile(max_size=4 << 20) as tmp:
            write(tmp)
            tmp.seek(0)
            shutil.copyfileobj(tmp, sys.stdout.buffer)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    require(not os.path.lexists(target), f'Output already exists {target}', 5)
    name = None
    try:
        with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
            name = tmp.name
            write(tmp)
            tmp.flush()
            os.fsync(tmp.fileno())
        # Hard-link publish fails atomically if another writer claimed the name.
        # Windows rename also has no-replace semantics on volumes without links.
        if os.name == 'nt':
            os.rename(name, target)
            name = None
        else:
            os.link(name, target)
    finally:
        if name:
            Path(name).unlink(missing_ok=True)


def tree_export(args):
    root, dest = args.source.resolve(), args.out.resolve()
    require(root.is_dir() and root != dest and dest not in root.parents, 'Choose a separate output directory', 5)
    seen, failed = set(), 0
    for path in sorted(root.rglob('*')):
        if path.suffix.lower() not in ('.graphite', '.gph') or not path.is_file():
            continue
        rel = path.relative_to(root)
        if dest in path.resolve().parents or '.obsidian' in rel.parts:
            continue
        target = dest / (str(rel) + '.json')
        try:
            require(root in path.resolve().parents and dest in target.resolve().parents, 'Link outside tree', 5)
            key = unicodedata.normalize('NFC', str(target)).casefold()
            require(key not in seen and not os.path.lexists(target), 'Destination collision', 5)
            seen.add(key)
            with path.open('rb') as src:
                reader = Reader(src)
                if args.verify:
                    reader.verify()
                if not args.dry_run:
                    output(target, lambda f: reader.export(f, args.pretty))
            print('planned' if args.dry_run else 'exported', rel, file=sys.stderr)
        except (ValueError, OSError, KeyError, IndexError, TypeError, AttributeError, zlib.error) as exc:
            failed += 1
            print('failed', rel, exc, file=sys.stderr)
    return 7 if failed else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    for name in ('inspect', 'verify', 'export', 'pack', 'export-tree'):
        sub = commands.add_parser(name)
        sub.add_argument('source', type=Path, help='input file or - for standard input')
        if name in ('export', 'pack'):
            group = sub.add_mutually_exclusive_group(required=True)
            group.add_argument('--stdout', action='store_true')
            group.add_argument('-o', '--out', type=Path)
        if name.startswith('export'):
            sub.add_argument('--pretty', action='store_true')
        if name == 'export-tree':
            sub.add_argument('--out', type=Path, required=True)
            sub.add_argument('--dry-run', action='store_true')
            sub.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    if args.command == 'export-tree':
        return tree_export(args)
    with (io.BytesIO(sys.stdin.buffer.read(MAX_FILE + 1)) if str(args.source) == '-' else args.source.open('rb')) as src:
        reader = Reader(src)
        if args.command in ('inspect', 'verify'):
            if args.command == 'verify':
                reader.verify()
            print(json.dumps(dict(format=('GRPH 1.1' if reader.doc['version'] == 7 else 'GRPH 1.0') if reader.binary else 'JSON', bytes=reader.size,
                                  schema=reader.doc.get('version') if isinstance(reader.doc, dict) else None,
                                  blocks=len(reader.rows), checked='all' if args.command == 'verify' or not reader.binary else 'metadata')))
        elif args.command == 'pack':
            require(not reader.binary, 'Input must be JSON', 3)
            output(args.out, lambda f: f.write(pack(reader.doc)))
        else:
            output(args.out, lambda f: reader.export(f, args.pretty))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError, IndexError, TypeError, AttributeError, zlib.error,
            OverflowError, MemoryError, RecursionError, struct.error) as error:
        print('Graphite:', error, file=sys.stderr)
        sys.exit(getattr(error, 'code', 5 if isinstance(error, OSError) else 6 if isinstance(error, MemoryError) else 4))
