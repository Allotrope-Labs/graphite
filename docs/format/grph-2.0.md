# GRPH 2.0 wire specification

GRPH is a seekable binary representation of a Graphite [v6](graphite-v6.schema.json)
or [v7](graphite-v7.schema.json) drawing. `version` belongs to the logical tree;
the container revision and storage profile belong to the file. The JSON export
is the expanded tree. Converting does not run recognition or change schemas.

| Physical format | Directory schema | Profile | Support |
| --- | --- | --- | --- |
| UTF-8 JSON | none; use the tree's `version` | none | Read and write |
| [GRPH 1.0](grph-1.0.md) | 6 | implicit exact | Read, convert, recover |
| [GRPH 1.1](grph-1.1.md) | 7 | implicit exact | Read, convert, recover |
| GRPH 2.0 | 6 or 7 | `exact` or `compact` | Read and write |

Detect the eight magic bytes before decoding text, regardless of `.graphite` or
`.gph`. Without the magic, accept Graphite JSON with an optional leading UTF-8
BOM. Earlier JSON schemas and arrays need the legacy import path before packing.
Reject invalid UTF-8, duplicate JSON keys, numeric overflow and nonzero values
that underflow to zero. The interoperable number domain is finite IEEE 754
binary64 with absolute value below 2⁵³. Preserve the sign of zero. Object member
order and number spelling may change; array order, absent fields, `null`,
extension properties and logical IDs are significant.

## Header and directory

All multibyte integers are unsigned little endian unless stated otherwise.
The first 32 bytes have Python `struct` layout `<8sHHIIIQ`.

| Offset | Bytes | Value |
| ---: | ---: | --- |
| 0 | 8 | `47 52 50 48 0D 0A 1A 0A` |
| 8 | 2 | Major = 2 |
| 10 | 2 | Minor = 0 |
| 12 | 4 | Flags = 0 |
| 16 | 4 | Directory length `D` in bytes |
| 20 | 4 | Reserved = 0 |
| 24 | 8 | Exact file length including the header |
| 32 | 32 | Binary SHA-256 of bytes `[0,32)` followed by the original directory bytes |
| 64 | `D` | UTF-8 JSON directory, no BOM |
| `64+D` | remaining | Stored blocks in directory order |

The directory has exactly three properties: `schema` (6 or 7), `profile`
(`"exact"` or `"compact"`) and `blocks` (nonempty array). `schema` must match
`version` in the decoded metadata. Each block row is exactly:

```text
[id, type, mode, offset, storedBytes, decodedBytes, sha256Hex, transform, pointCount]
```

- `id` is a unique positive uint32. It need not equal the row number. `offset`
  is relative to `64+D`. The first is zero, each next offset is the preceding
  offset plus `storedBytes`, and the final block ends at EOF. No gaps or aliases.
- Both byte lengths are positive. `sha256Hex` is 64 lowercase hexadecimal digits
  over the **stored** bytes. Verify it before decoding the block. Checksums
  detect damage; they do not encrypt the drawing or identify an author.
- `mode` is `raw` (equal lengths) or `gzip` (exactly one RFC 1952 member, valid
  CRC and ISIZE, no trailing data). Limit inflation to `decodedBytes` and require
  that exact length. This length measures the transformed stream, before
  expanding any points. Each block is independent.
- `type` is `meta`, `samples`, `ink`, `extra` or `training`. The first two
  require `transform = pointCount = 0`. The last three contain 1–4096 points
  each, encoded by transform 0 or 1. Reject other combinations, unsupported
  revisions, nonzero flags and nonzero reserved bytes.

## Metadata and references

One or more `meta` blocks form a contiguous prefix. Concatenate their decoded
**bytes** before strict UTF-8 decoding: a code point may straddle blocks. Parse
one JSON document. Only the substitutions below have special meaning. All
lists may stay inline. Never resolve a marker by searching arbitrary objects.

A **span** is `[id, first, count]` in units of points. `first` is zero-based,
`count > 0`, all three are integers, and `first + count <= pointCount` for the
referenced block. Concatenate spans in reference order. Never insert `move`
at block boundaries. Check coverage in physical point order, independent of
the order in which references occur in the document.

| Sole property of the replacement object | Legal site | Meaning |
| --- | --- | --- |
| `"$points": [span, ...]` | `wetStrokes[].points` or `nodes[].strokes[].points` in the main drawing or a `contentReserves[]` entry | Nonempty list of `ink` spans. Cover every `ink` point exactly once. |
| `"$lists": [id, ...]` | `recognitionProfile.symbols.samples` | Nonempty list of `samples` IDs. Each block is a nonempty UTF-8 JSON array. Concatenate in this order and use each block once. |
| `"$aux": [layout, span, ...]` | Geometry slots below | One layout and at least one span. Use `extra` in drawing areas and `training` inside samples. |

A packed point has exactly `x`, `y`, `pressure`, `t` and optionally `move:true`.
All four numbers must be representable; pressure is in `[0,1]`. Time need not
be monotonic. Keep a whole main point list inline if any point has an additional
key, a missing number, explicit `move:false` or a different shape.

### Auxiliary geometry

Visit main and reserved stroke descriptors, node descriptors, each node's
`topology.parts[].descriptor` and individual recognition samples. In a descriptor:

1. Visit each `originalStrokes[]` and `primitiveSources[]` descriptor recursively,
   treating its `points` as a slot. Visit `symbol` as a descriptor.
2. Treat each `paths[]` element and the `shaft`, `head`, `shaftCurve` and
   `headCurve` properties of `arrow` as slots.
3. In a sample's `strokes[]`, an object with `points` is a nested descriptor
   with a `points` slot. Otherwise the element itself is a slot. Follow these
   rules after expanding `$lists` as well as for inline samples.

| Layout | Logical list element | Extra constraints on the binary point |
| ---: | --- | --- |
| 1 | `{x,y,pressure,t,move?}` | Normal packed point |
| 2 | `{x,y}` | No move; pressure and time both **positive** zero |
| 3 | `[x,y,pressure,t]` | No move |

Unsupported and empty lists stay inline. Escape an ordinary object containing
`$aux` in a slot as `{"$aux":null,"value":<original object>}`. Require both
keys and no others, and unwrap once without interpreting the literal again.

An auxiliary range may be reused only with the same role, start, count and
layout. Overlapping distinct ranges, gaps and orphan blocks are invalid on a
full read. Restore independent copies for every occurrence. The JS writer uses
value equality including signed zero before sharing a range. The Python writer
can emit separate ranges for identical data.

## Geometry transforms

Let `N = pointCount`. A transform runs before optional gzip, including when the
chosen mode is `raw`. Predictors reset at each column of each block. They span
stroke boundaries and `move` flags within the block.

### Transform 0: 33-byte rows

Use the [1.0 point transform](grph-1.0.md#roles) with `decodedBytes = 33*N`.
Form `<ddddB` rows for x, y, pressure, t and flags (0 = absent, 1 = `move:true`).
Reject other flags. For byte positions 0 through 32, emit the corresponding
byte of each row in order, differenced modulo 256 from the preceding original
byte at that position, starting at zero. Decode by prefix sum modulo 256 and
unshuffle. This fallback is legal in either 2.0 profile.

### Transform 1: typed columns

The first 18 bytes are a uint16 `N` matching the directory, followed by four
`(uint8 mode, uint24 byteLength)` pairs for **x, y, pressure, t**. Then come
the four nonempty column streams in that order, then the `move` mask. The
declared lengths and mask must consume the entire block. Validate all unpacked
numbers and pressure as for transform 0.

- A mask has `ceil(N/8)` bytes. Bit `i % 8` of byte `floor(i/8)` refers to point
  `i`; unused high bits are zero. A set `move` bit adds `move:true`, a clear
  bit omits the property.
- `shuffle` of `K` Float64 values or 64-bit words emits eight lanes: byte 0
  of all little-endian words, then byte 1, through byte 7. Dictionaries and
  exception tails use **plain shuffle**, without differencing or ZigZag.
- `Z(d)` is `2*d` for nonnegative integers and `-2*d-1` otherwise. Invert even
  `u` as `u/2` and odd `u` as `-(u+1)/2`. Variable integers are minimal unsigned
  LEB128, low seven bits first, high bit set on all but the last byte. Limit to
  uint32, at most five bytes with the fifth below 16. Mode 1 uses fixed words.
- Evaluate predictions and additions in binary64 in the stated order. A writer
  must check exact reconstruction including `-0` or use an exception or another
  mode. All streams have an exact length; reject truncated or extra bytes.

| Mode | Columns | Stream and reconstruction |
| ---: | --- | --- |
| 0 | any | `8*N` shuffled Float64 bytes with first differences modulo 256 in each lane. Undo with independent prefix sums starting at zero. |
| 1 | any | `8*N` shuffled uint64 words. Treat each Float64 bit pattern as an unsigned word. Subtract the previous pattern modulo 2⁶⁴, interpret as signed two's complement and store `Z(delta)`. Undo ZigZag, add modulo 2⁶⁴ to the previous pattern (initially zero), reinterpret as Float64. |
| 2 | any | `N` VarInts followed by one shuffled Float64 per zero code. Predictor is `last` except for pressure, which uses `2*last - before`; initialize both to zero. Scales in column order are `2, 2, 1024, 1`. Code `u > 0` yields `predictor + inverseZ(u-1)/scale`; zero consumes the next exception. Update history with **every** decoded value. |
| 3 | x, y | Dictionary of Float64 increments, then `N` indices. Add each indexed increment to the preceding decoded value, starting at zero. |
| 4 | t | Dictionary of Float64 residuals, `N` VarInts, then `N` indices. Prefix-sum `inverseZ(u)` from zero to obtain integer bases. Add each indexed residual to its own base; never feed the residual back into the integer predictor. |
| 5 | x, y | Exception mask, one VarInt per clear bit, then one shuffled Float64 per set bit. For a clear bit add `inverseZ(u)` to an integer accumulator initially zero and emit `accumulator/4096`. A set bit emits the next exception without changing the accumulator. |

Both dictionary modes start with a uint16 count `K` in `1..N` and `8*K`
plain shuffled bytes. Indices are zero-based, uint8 for `K <= 256`, otherwise
uint16. Require each index below `K`. The JS writer tries exact differences in
mode 3 and differences of rounded integer timestamps plus exact residuals in
mode 4. Mode selection, partitioning, dictionary order and gzip settings are
encoder choices. Mode 5 is reversible in both profiles.

**Test vector.** Transform 1 for a single `{x:1,y:-2,pressure:0.5,t:0,move:true}`
using mode 2 throughout, before gzip (hex):

```text
01 00  02 01 00 00  02 01 00 00  02 02 00 00  02 01 00 00
05 08 81 08 01 01
```

## Profile guarantees

`exact` is the default. Every decoded value must match the input tree, including
pressure, `t`, `move`, source strokes, recognition data and `inkDynamics.factors`.
`compact` uses the same decoder. It authorizes limited **pre-encoding** changes
to x and y only. It never deletes points. A Compact file may contain no changes
at all. Export or a switch to Exact retains the stored coordinates. Recover the
pre-conversion values from the [verified backup](README.md#drawing-recovery).

The [editor policy](../../engine/storage/compact.js) considers complete, known
ordinary strokes of 5–2048 points in a single main `nodes` block. It excludes
wet ink, reserves, pen-up breaks, pending recognition, primitives, source
geometry, training data and unrecognized stroke fields. It freezes endpoints,
axis extrema and values already on the 1/4096 grid. Each proposed axis change is
at most 0.0005 canvas units. The writer checks formatted coordinates and adjacent
midpoints, smoothing decisions, the exact bounding box, ordered raster cells at
the document cell size, and the SVG `d` string at base and modified width. It
rejects non-converging candidates after four passes. The checks describe current
rendering, not future transformations or future recognition algorithms.

The editor compares stored sizes of both transforms, then compares Compact with
Exact for the same block. It accepts rounding only if the payload shrinks and
the combined cost of payload, codec name and length digits saves more than the
two extra profile bytes. Smaller payloads cannot increase later offsets. Compact
partitions are determined by the snapshot before consulting the block cache.
Publication requires a full read matching the expected tree after approved
replacements and an unchanged tag/link projection.

## Budgets and partial reads

Limits: 512 MiB file, 16 MiB directory, 100,000 blocks, 256 KiB per stored or
decoded block, 96 MiB joined metadata, 256 MiB decoded blocks, JSON nesting
depth 128, and 3,000,000 binary points including repeated auxiliary references
after expansion. The editor writes groups of at most 2,048 points and 32 main
strokes; readers accept up to 4,096 points per geometry block.

The range reader validates the header, directory, metadata and primary references
before selecting blocks. A projection can read metadata alone. A subset can
skip unselected geometry and omit recognition samples; it checks requested
blocks and referenced auxiliary ranges within budget. It cannot certify skipped
bytes. Only a successful full read can be edited, converted or used to replace
the original. Partial snapshots are marked read-only. For standalone full
verification use `python tools/graphite.py verify FILE`.
