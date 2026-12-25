# Third-party notices

The following notices apply to the identified code and data included with
Graphite Files. They do not change the licensing of unrelated plugin code or
user-created documents and personal calibration samples.

## Quick Guide illustrations

The English and Russian light and dark SVGs in `docs/assets/quick-guide/` and
the corresponding sheet PNGs use the default Graphite layouts, Graphite’s
Noti, width and smoothing artwork, and [Lucide](https://lucide.dev/) icons
as displayed by Obsidian ([ISC and MIT notices](assets/quick-guide/LUCIDE-LICENSE.txt)).
Lettering is outlined from [Caveat](https://github.com/google/fonts/blob/main/ofl/caveat/OFL.txt)
and [Manrope](https://github.com/google/fonts/blob/main/ofl/manrope/OFL.txt).

## $P+ recognizer and $P preprocessing

`engine/point-cloud.js` is a JavaScript adaptation of the supplied
`PointCloudRecognizerPlus.cs` and `Gesture.cs`, with stroke-aware resampling,
uniform scaling, bounded candidate selection and path-count penalties.

Reference: Radu-Daniel Vatavu (2017), *Improving Gesture Recognition Accuracy on
Touch Screens for Users with Low Vision*, CHI '17.
https://doi.org/10.1145/3025453.3025941

Copyright (c) 2017, Radu-Daniel Vatavu. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.
* Neither the name of the University Stefan cel Mare of Suceava, nor the names
  of its contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL Radu-Daniel Vatavu BE LIABLE FOR ANY DIRECT,
INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING,
BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE,
EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

The preprocessing reference `Gesture.cs` also contains the following $P notice.
Reference: Vatavu, R.-D., Anthony, L. and Wobbrock, J.O. (2012), *Gestures as point
clouds: A $P recognizer for user interface prototypes*, ICMI '12, pp. 273–280.

Copyright (c) 2012, Radu-Daniel Vatavu, Lisa Anthony, and Jacob O. Wobbrock.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice,
  this list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.
* Neither the names of the University Stefan cel Mare of Suceava, University
  of Washington, nor UMBC, nor the names of its contributors may be used to
  endorse or promote products derived from this software without specific
  prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL Radu-Daniel Vatavu OR Lisa Anthony OR Jacob
O. Wobbrock BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY,
OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.

## Detexify data — ODbL 1.0

Source: https://github.com/kirel/detexify-data

The Detexify-derived records in `engine/recognition-subset.json` and
`scripts/recognition-heldout.json.gz` are adapted from the Detexify database under
the Open Data Commons Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/

The full license is included in `DETEXIFY-ODbL.txt`. The derived data files are
available in machine-readable JSON (development fixtures use lossless gzip).
Each record retains its source and source
record identifier. Their database contents remain subject to ODbL 1.0.
This notice applies to those database contents, not all plugin source code.

Reproduce the selection with `scripts/import-recognition-toolkit.js` and the
source `detexify.sql`: source-id hashing separates training and testing,
bounded reservoirs and farthest-point selection limit the number of records,
and pen paths are resampled and normalized to approximately 100-unit bounds.
The bundled metadata records the selection parameters and source row count.
Runtime retains 515 of the original 795 training records: all negative guards
and the positive records for the active symbol catalog. The other 280 positive
records belonged to disabled symbols and were never used by recognition.
The source timestamps are not pressure measurements. The complete raw source
database is not bundled.

## Hershey font data

The `hershey:*` records in the two recognition JSON files are resampled,
uniformly scaled vector font outlines with three derived slants, imported
from the supplied `hersheytext.json`. They are not handwritten samples.
The `futuram` and `scripts` font families are held out from runtime training.

The font-specific notice from `hershey-fonts-master/COPYING` follows:

Copyright: 1967 Dr. A. V. Hershey, James Hurt

This distribution of the Hershey Fonts may be used by anyone for any purpose,
commercial or otherwise, providing that:

1. The following acknowledgements must be distributed with the font data:
   - The Hershey Fonts were originally created by Dr. A. V. Hershey while
     working at the U. S. National Bureau of Standards.
   - The format of the Font data in this distribution was originally created by
     James Hurt, Cognition, Inc., 900 Technology Park Drive, Billerica, MA 01821
     (mit-eddie!ci-dandelion!hurt).
2. The font data in this distribution may be converted into any other format
   *EXCEPT* the format distributed by the U.S. NTIS (which organization holds
   the rights to the distribution and use of the font data in that particular
   format). Not that anybody would really *want* to use their format... each
   point is described in eight bytes as "xxx yyy:", where xxx and yyy are the
   coordinate values as ASCII numbers.

## Feather Icons — MIT

Source: https://github.com/feathericons/feather/tree/v4.29.2

`engine/feather-icons.json` contains 11 selected icons from Feather Icons
4.29.2, sampled from the official SVG geometry by
`scripts/import-feather-icons.js`. The original subpaths and proportional
geometry are preserved; the runtime scales the local paths to the ink bounds.
No runtime network request is required.

Copyright (c) 2013-2023 Cole Bemis.

The complete MIT permission notice and warranty disclaimer are included in
`FEATHER-LICENSE.txt` and must accompany distributions of these icons.
