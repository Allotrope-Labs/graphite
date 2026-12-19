#!/usr/bin/env python3
"""Offline Graphite JSON / GRPH 1.0, 1.1 and 2.0 converter. Python 3.10+, standard library.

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


SCALES = (2, 2, 1024, 1)
MASK64 = (1 << 64) - 1
GEOMETRY = ('ink', 'extra', 'training')


def same(a, b):
    if numeric(a) and numeric(b):
        return a == b and (a != 0 or math.copysign(1, a) == math.copysign(1, b))
    if type(a) is not type(b):
        return False
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(same(v, b[k]) for k, v in a.items())
    if isinstance(a, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    return a == b


def zigzag(delta):
    return delta * 2 if delta >= 0 else -2 * delta - 1


def unzig(value):
    return (value >> 1) ^ -(value & 1)


def varint(out, value):
    while value >= 128:
        out.append(value & 127 | 128)
        value >>= 7
    out.append(value)


def read_varint(stream):
    value = 0
    for i in range(5):
        raw = stream.read(1)
        require(raw and (i < 4 or raw[0] < 16), 'Invalid integer')
        value |= (raw[0] & 127) << (7 * i)
        if raw[0] < 128:
            require(not i or raw[0], 'Non-minimal integer')
            return value


def read_mask(stream, n):
    size = (n + 7) // 8
    data = stream.read(size)
    require(len(data) == size and (not n % 8 or not data[-1] >> (n % 8)), 'Invalid bit mask')
    return int.from_bytes(data, 'little')


def shuffled(values, bits=False):
    raw = struct.pack(f'<{len(values)}d', *values)
    if bits:
        out, last = bytearray(), 0
        for (word,) in struct.iter_unpack('<Q', raw):
            delta = (word - last) & MASK64
            out.extend(struct.pack('<Q', zigzag(delta if delta < 1 << 63 else delta - (1 << 64))))
            last = word
        raw = out
    return b''.join(raw[i::8] for i in range(8))


def read_floats(raw, n, mode=None):
    require(len(raw) == n * 8, 'Truncated Float64 data')
    words = bytearray(len(raw))
    for i in range(8):
        col = raw[i*n:(i+1)*n]
        if mode == 0:
            col = bytearray(col)
            for j in range(1, n):
                col[j] = (col[j-1] + col[j]) & 255
        words[i::8] = col
    if mode == 1:
        last = 0
        for i in range(n):
            last = (last + unzig(struct.unpack_from('<Q', words, 8*i)[0])) & MASK64
            struct.pack_into('<Q', words, 8*i, last)
    values = struct.unpack(f'<{n}d', words)
    require(all(map(math.isfinite, values)), 'Non-finite number')
    return values


def decode_column(raw, n, c, mode):
    if mode in (0, 1):
        return read_floats(raw, n, mode)
    stream = io.BytesIO(raw)
    values, last, before = [], 0.0, 0.0
    if mode == 2 or (mode == 5 and c < 2):
        grid = mode == 5
        mask = read_mask(stream, n) if grid else 0
        codes = [0 if mask >> i & 1 else read_varint(stream) + int(grid) for i in range(n)]
        exceptions = iter(read_floats(stream.read(), codes.count(0)))
        for code in codes:
            if grid:
                if code:
                    last += unzig(code - 1)
                x = last / 4096 if code else next(exceptions)
            else:
                pred = 2 * last - before if c == 2 else last
                x = pred + unzig(code - 1) / SCALES[c] if code else next(exceptions)
                before, last = last, x
            values.append(x)
    else:
        require(mode == 3 and c < 2 or mode == 4 and c == 3, 'Unknown column transform', 3)
        size = int.from_bytes(stream.read(2), 'little')
        require(0 < size <= n, 'Invalid dictionary size')
        table = read_floats(stream.read(8*size), size)
        deltas = [unzig(read_varint(stream)) for _ in range(n)] if mode == 4 else None
        indices = stream.read()
        require(len(indices) == n * (1 if size <= 256 else 2), 'Invalid index count')
        for i, (index,) in enumerate(struct.iter_unpack('<B' if size <= 256 else '<H', indices)):
            require(index < size, 'Dictionary index out of range')
            if deltas is not None:
                last += deltas[i]
                values.append(last + table[index])
            else:
                last += table[index]
                values.append(last)
    return values


def decode_columns(raw, n):
    require(0 < n <= 4096 and len(raw) >= 18 and int.from_bytes(raw[:2], 'little') == n, 'Invalid point header')
    stream, columns = io.BytesIO(raw[18:]), []
    for c in range(4):
        p = 2 + 4*c
        size = int.from_bytes(raw[p+1:p+4], 'little')
        require(0 < size <= len(raw), 'Invalid column size')
        columns.append(decode_column(stream.read(size), n, c, raw[p]))
    mask = read_mask(stream, n)
    require(not stream.read(1), 'Unexpected column tail')
    points = []
    for i, row in enumerate(zip(*columns)):
        require(all(abs(v) < 2**53 for v in row) and 0 <= row[2] <= 1, 'Invalid point')
        p = dict(zip(FIELDS, row))
        if mask >> i & 1:
            p['move'] = True
        points.append(p)
    return points


def encode_columns(points):
    header, body = bytearray(struct.pack('<H', len(points))), bytearray()
    for c, key in enumerate(FIELDS):
        values = [float(p[key]) for p in points]
        codes, exceptions, last, before = bytearray(), [], 0.0, 0.0
        for x in values:
            pred = 2 * last - before if c == 2 else last
            d = round((x - pred) * SCALES[c])
            if abs(d) <= 0x7fffffff and same(pred + d / SCALES[c], x):
                varint(codes, zigzag(d) + 1)
            else:
                codes.append(0)
                exceptions.append(x)
            before, last = last, x
        mode, data = 2, codes + shuffled(exceptions)
        if len(exceptions) > len(values)*.3:
            mode, data = 1, shuffled(values, True)
        header.append(mode)
        header.extend(len(data).to_bytes(3, 'little'))
        body.extend(data)
    mask = sum(1 << i for i, point in enumerate(points) if point.get('move'))
    return bytes(header + body) + mask.to_bytes((len(points)+7)//8, 'little')


def map_geometry(item, slot, sample=False, root=True):
    if not isinstance(item, dict):
        return item
    result = item.copy()
    if not root and 'points' in item:
        result['points'] = slot(item['points'])
    for key in ('originalStrokes', 'primitiveSources'):
        if isinstance(item.get(key), list):
            result[key] = [map_geometry(s, slot, root=False) for s in item[key]]
    if isinstance(item.get('paths'), list):
        result['paths'] = list(map(slot, item['paths']))
    if isinstance(item.get('symbol'), dict):
        result['symbol'] = map_geometry(item['symbol'], slot)
    if isinstance(item.get('arrow'), dict):
        arrow = result['arrow'] = item['arrow'].copy()
        for key in ('shaft', 'head', 'shaftCurve', 'headCurve'):
            if key in arrow:
                arrow[key] = slot(arrow[key])
    if sample and isinstance(item.get('strokes'), list):
        result['strokes'] = [map_geometry(s, slot, root=False) if isinstance(s, dict) and 'points' in s
                             else slot(s) for s in item['strokes']]
    return result


def map_node(node, slot):
    result = map_geometry(node, slot)
    topology = node.get('topology')
    if isinstance(topology, dict) and isinstance(topology.get('parts'), list):
        parts = [{**p, 'descriptor': map_geometry(p['descriptor'], slot)}
                 if isinstance(p, dict) and 'descriptor' in p else p for p in topology['parts']]
        result['topology'] = {**topology, 'parts': parts}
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
        self.profile = None
        self.aux_pending = False
        if not self.binary:
            stream.seek(0)
            self.doc = loads(stream.read().removeprefix(b'\xef\xbb\xbf'))
            validate(self.doc, True)
            return
        require(len(head) == 64, 'Truncated header')
        _, major, minor, flags, n, reserved, size = HEADER.unpack_from(head)
        self.revision = f'GRPH {major}.{minor}'
        require(not flags and not reserved and (major, minor) in ((1, 0), (1, 1), (2, 0)), 'Unsupported GRPH revision', 3)
        require(0 < n <= MAX_DIR and size == self.size, 'Invalid file length')
        index = stream.read(n)
        require(SHA(head[:32] + index).digest() == head[32:], 'Directory checksum mismatch')
        data = loads(index)
        require(isinstance(data, dict) and data.get('schema') in (6, 7), 'Unsupported document schema', 3)
        if major == 1:
            require(set(data) == {'schema', 'blocks'} and data['schema'] == 6 + minor, 'Inconsistent schema', 3)
        else:
            self.profile = data.get('profile')
            require(set(data) == {'schema', 'blocks', 'profile'} and self.profile in ('exact', 'compact'), 'Unsupported profile', 3)
            self.aux_pending = True
        rows = data['blocks']
        require(isinstance(rows, list) and 0 < len(rows) <= MAX_ENTRIES, 'Invalid block count')
        self.base = n + 64
        at = decoded = points = metadata = 0
        meta = []
        for row in rows:
            require(isinstance(row, list) and len(row) == (7 if major == 1 else 9), 'Invalid row')
            ident, role, mode, offset, stored, length, digest = row[:7]
            require(all(type(v) is int for v in (ident, offset, stored, length)) and 0 < ident < 2**32
                    and ident not in self.rows and offset == at, 'Invalid block id or offset')
            require((role in ('meta', 'ink', 'samples') or major == 2 and role in GEOMETRY)
                    and mode in ('gzip', 'raw'), 'Unknown block type', 3)
            require(0 < stored <= MAX_BLOCK and 0 < length <= MAX_BLOCK and (mode != 'raw' or stored == length)
                    and re.fullmatch('[0-9a-f]{64}', digest), 'Invalid size or hash')
            if major == 1:
                row.extend([0, length // 33 if role == 'ink' else 0])
            transform, count = row[7:]
            require(type(transform) is int and type(count) is int, 'Invalid point descriptor')
            if role in GEOMETRY:
                require(0 < count <= 4096 and (transform == 0 and length == 33 * count or
                        transform == 1 and length >= 22 + (count+7)//8), 'Invalid point block')
                points += count
            else:
                require(transform == count == 0, 'Unexpected point descriptor')
            if role == 'meta':
                require(len(meta) == len(self.rows), 'Non-contiguous metadata')
                meta.append(ident)
                metadata += length
            at += stored
            decoded += length
            self.rows[ident] = row
        require(meta and self.base + at == size, 'Unexpected file length')
        require(metadata <= MAX_META and decoded <= MAX_DECODED and points <= MAX_POINTS, 'Memory budget', 6)
        self.doc = loads(b''.join(self.block(k) for k in meta))
        validate(self.doc)
        self.points = points
        require(self.doc['version'] == data['schema'], 'GRPH metadata version mismatch', 3)
        self._references()

    def _block(self, ident):
        _, role, mode, offset, size, length, digest, transform, count = self.rows[ident]
        self.stream.seek(self.base + offset)
        data = self.stream.read(size)
        require(len(data) == size and SHA(data).hexdigest() == digest, f'Block {ident} checksum mismatch')
        if mode == 'gzip':
            decoder = zlib.decompressobj(31)
            data = decoder.decompress(data, length + 1)
            require(decoder.eof and not decoder.unused_data and not decoder.unconsumed_tail, 'Invalid gzip member')
        require(len(data) == length, 'Block length mismatch')
        if role in GEOMETRY:
            return decode_columns(data, count) if transform else decode_points(data)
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
                            and first + count <= self.rows[key][8], 'Invalid point range')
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
                require(cursor == row[8], 'Unreferenced ink')
            if row[1] == 'samples':
                require(key in used, 'Unreferenced samples')

    def _auxiliary(self):
        if not self.aux_pending:
            return
        ranges = defaultdict(dict)

        def resolve(value, role):
            if not isinstance(value, dict) or '$aux' not in value:
                return value
            ref = value['$aux']
            if ref is None:
                require(set(value) == {'$aux', 'value'} and isinstance(value['value'], dict)
                        and '$aux' in value['value'], 'Invalid literal point field')
                return value['value']
            require(len(value) == 1 and isinstance(ref, list) and len(ref) > 1 and type(ref[0]) is int
                    and ref[0] in (1, 2, 3), 'Invalid auxiliary reference')
            layout = ref[0]
            # Register the descriptor instead of materializing all the points.
            # The exporter will visit the same object with the block LRU.
            self.refs[id(value)] = ref[1:]
            self.layouts[id(value)] = layout
            for span in ref[1:]:
                require(isinstance(span, list) and len(span) == 3 and all(type(v) is int for v in span), 'Invalid auxiliary span')
                key, start, n = span
                require(key in self.rows and self.rows[key][1] == role and start >= 0 and n > 0
                        and start + n <= self.rows[key][8], 'Invalid auxiliary range')
                if start in ranges[key]:
                    require(ranges[key][start] == (n, layout), 'Conflicting auxiliary slices')
                    self.points += n
                    require(self.points <= MAX_POINTS, 'Expanded point budget', 6)
                else:
                    ranges[key][start] = (n, layout)
            return value

        self.layouts = {}
        for area in [self.doc, *self.doc.get('contentReserves', [])]:
            for node in area['nodes']:
                node.update(map_node(node, lambda v: resolve(v, 'extra')))
            for s in strokes(area):
                s.update(map_geometry(s, lambda v: resolve(v, 'extra')))
        samples = samples_of(self.doc)
        if isinstance(samples, dict):
            # Retain just the metadata containing the training descriptors;
            # it must outlive cache eviction and never be resolved by shape.
            ids = self.refs.pop(id(samples))
            samples = self.doc['recognitionProfile']['symbols']['samples'] = [
                s for key, _, _ in ids for s in self.block(key)]
        for i, sample in enumerate(samples):
            samples[i] = map_geometry(sample, lambda v: resolve(v, 'training'), sample=True)
        for key, row in self.rows.items():
            if row[1] not in ('extra', 'training'):
                continue
            cursor = 0
            for start, (n, layout) in sorted(ranges[key].items()):
                require(start == cursor, 'Overlapping or missing auxiliary range')
                if layout != 1:
                    for p in self.block(key)[start:start+n]:
                        require(not p.get('move') and (layout == 3 or same(p['pressure'], 0) and same(p['t'], 0)),
                                'Invalid auxiliary layout')
                cursor += n
            require(cursor == row[8], 'Unreferenced auxiliary geometry')
        self.aux_pending = False

    def verify(self):
        self._auxiliary()
        for key in self.rows:
            self.block(key)

    def export(self, out, pretty=False):
        self._auxiliary()
        # Resolve only the validated reference objects. Extended JSON fields
        # named $points / $lists elsewhere remain ordinary data.
        def values(ref):
            layout = getattr(self, 'layouts', {}).get(id(ref), 1)
            for k, start, count in self.refs[id(ref)]:
                items = self.block(k)
                for item in items[start:None if count is None else start + count]:
                    if layout == 1:
                        yield item
                    elif layout == 2:
                        yield dict(x=item['x'], y=item['y'])
                    else:
                        yield [item[field] for field in FIELDS]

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

    def compress(data, transform):
        zipped = gzip.compress(data, compresslevel=6, mtime=0)
        mode, stored = ('gzip', zipped) if len(zipped) < len(data) else ('raw', data)
        return mode, stored, len(data), transform

    def add(role, data, points=None):
        best = compress(data, 0)
        if points:
            columns = compress(encode_columns(points), 1)
            if len(columns[1]) < len(best[1]):
                best = columns
        key = len(parts) + 1
        parts.append((key, role, *best, len(points) if points else 0))
        return key

    def packable(p):
        return (isinstance(p, dict) and set(p).difference(('move',)) == set(FIELDS)
                and p.get('move', True) is True and all(numeric(p[f]) for f in FIELDS)
                and 0 <= p['pressure'] <= 1)

    def spans(points, role):
        refs = []
        for start in range(0, len(points), 2048):
            chunk = points[start:start+2048]
            refs.append([add(role, encode_points(chunk), chunk), 0, len(chunk)])
        return refs

    def slot(value, role):
        if isinstance(value, dict) and '$aux' in value:
            return {'$aux': None, 'value': value}
        if not isinstance(value, list) or not value:
            return value
        if all(map(packable, value)):
            layout, points = 1, value
        elif all(isinstance(p, dict) and set(p) == {'x', 'y'} and all(map(numeric, p.values())) for p in value):
            layout, points = 2, [dict(**p, pressure=0, t=0) for p in value]
        elif all(isinstance(p, list) and len(p) == 4 and all(map(numeric, p)) and 0 <= p[2] <= 1 for p in value):
            layout, points = 3, [dict(zip(FIELDS, p)) for p in value]
        else:
            return value
        return {'$aux': [layout, *spans(points, role)]}

    def convert(stroke):
        stroke = map_geometry(stroke, lambda v: slot(v, 'extra'))
        points = stroke['points']
        if not all(map(packable, points)):
            return stroke
        return {**stroke, 'points': {'$points': spans(points, 'ink')}}

    def area(src):
        return {**src, 'wetStrokes': [convert(s) for s in src['wetStrokes']],
                'nodes': [{**map_node(n, lambda v: slot(v, 'extra')), 'strokes': [convert(s) for s in n['strokes']]}
                          for n in src['nodes']]}

    meta = area(doc)
    if 'contentReserves' in doc:
        meta['contentReserves'] = [area(r) for r in doc['contentReserves']]
    samples = samples_of(doc)
    if samples:
        profile = doc['recognitionProfile']
        symbols = profile['symbols']
        require(isinstance(samples, list), 'Invalid samples')
        samples = [map_geometry(s, lambda v: slot(v, 'training'), sample=True) for s in samples]
        batches = [dump(samples[i:i+32]) for i in range(0, len(samples), 32)]
        if all(len(b) <= MAX_BLOCK for b in batches):
            ref = {'$lists': [add('samples', b) for b in batches]}
        else:
            ref = samples
        meta['recognitionProfile'] = {**profile, 'symbols': {**symbols, 'samples': ref}}
    raw = dump(meta)
    for i in range(0, len(raw), MAX_BLOCK):
        add('meta', raw[i:i+MAX_BLOCK])
    rows, payload = [], bytearray()
    for ident, role, mode, data, n, transform, count in sorted(parts, key=lambda part: part[1] != 'meta'):
        rows.append([ident, role, mode, len(payload), len(data), n, SHA(data).hexdigest(), transform, count])
        payload.extend(data)
    index = dump(dict(schema=doc['version'], profile='exact', blocks=rows))
    head = HEADER.pack(MAGIC, 2, 0, 0, len(index), 0, 64 + len(index) + len(payload))
    data = head + SHA(head + index).digest() + index + payload
    check = Reader(io.BytesIO(data))
    restored = io.BytesIO()
    check.export(restored)
    require(same(loads(restored.getvalue()), doc), 'Round trip mismatch')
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
            print(json.dumps(dict(format=reader.revision if reader.binary else 'JSON', profile=reader.profile, bytes=reader.size,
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
