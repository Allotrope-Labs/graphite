# GRPH 1.0 wire specification

Legacy reader reference. New binary saves use [GRPH 2.0](grph-2.0.md).

Recognize the eight bytes `47 52 50 48 0D 0A 1A 0A` before attempting UTF-8. Otherwise accept a single optional UTF-8 BOM and a Graphite JSON object or legacy array. Reject unsupported versions, empty input, duplicate JSON keys, invalid UTF-8, non-finite values and numeric overflow. The interoperable JSON profile uses binary64 and safe integer values. Retain negative zero. Preserve all array orders, unknown properties, nulls and absent fields. Never run recognition when converting.

## Layout

All integers in the header are unsigned little endian. Header bytes 0 through 31 use Python `struct` layout `<8sHHIIIQ`. The fields are magic, major 1, minor 0, flags 0, directory byte length, reserved 0 and total file byte length. Bytes 32 through 63 hold binary SHA-256 of the first 32 bytes concatenated with the unmodified directory bytes. The UTF-8 JSON directory starts at offset 64 and contains exactly `schema` equal to 6 and a non-empty array `blocks`.

Each row has exactly seven fields `[id,type,mode,offset,storedBytes,decodedBytes,sha256Hex]`. IDs are unique positive uint32 values. Both lengths are positive. The first offset is 0 relative to the end of the directory. Rows are contiguous in physical order and cover the rest of the file exactly. SHA-256 is 64 lowercase hex digits over stored bytes. `raw` requires equal lengths. `gzip` is one RFC 1952 member with a valid CRC and ISIZE and no tail. Bound output during inflation. An integrity digest detects corruption and does not authenticate authorship.

## Roles

One or more `meta` blocks come first. Join their decoded bytes before strict UTF-8 decoding since a character may cross a boundary. The tree is [Graphite v6](graphite-v6.schema.json) with only the following substitutions. Either kind of list may remain inline.

* An object with the sole key `$points` may replace `wetStrokes[].points` or `nodes[].strokes[].points` in the root or any `contentReserves[]` entry. Its value is a non-empty ordered list of `[inkId, firstPoint, count]` integer triples. Use zero-based start indices with positive counts. Every point of every `ink` block must be referenced exactly once. A stroke can span multiple blocks. Do not insert any additional `move` markers.
* `recognitionProfile.symbols.samples` may be an object with the sole key `$lists` holding a non-empty ordered array of `samples` IDs. Each block contains a non-empty UTF-8 JSON array. Concatenate in reference order and require each block exactly once. These special property names elsewhere remain ordinary user data.

One `ink` record is `<ddddB` with finite `x`, `y`, `pressure` in [0,1], `t` and flags. Flag 1 adds `move:true` and flag 0 omits the property. Reject other flags. Keep an entire array inline when it contains extension properties, omitted numbers, explicit false or alternative point shapes. For N records, encode byte position c from 0 to 32 as a column of N bytes. Store the difference modulo 256 from the preceding original byte in the same column, starting from zero. Do this before compression even for raw blocks. Decode by cumulative sum modulo 256 per column and scatter back to row-major order. N is decodedBytes divided by 33.

The two records `(1,-2,0.5,0,0)` and `(1.25,-1.5,1,16,1)` produce 66 transformed bytes with SHA-256 `0ccf576addfbd42a63c0eb99a6bc92564041c8110cadf8a020ab46e0125182a6` before gzip. Python and JavaScript writers can choose different partitions and gzip implementations.

## Budgets and compatibility

Allow at most 100,000 blocks, 16 MiB of directory, 256 KiB per stored or decoded block, 4096 records per ink block and JSON depth 128. Default local full-reader limits are 512 MiB file size, 96 MiB metadata, 256 MiB decoded blocks and three million binary points. A partial read validates the directory, complete metadata and all references, then the requested blocks. Only a successful full read may be used to edit or replace the original. Unsupported data must remain recoverable as original bytes. The storage schema describes structural fields and leaves domain-specific editor validation to the engine.
