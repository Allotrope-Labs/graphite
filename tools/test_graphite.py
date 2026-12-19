import io
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import graphite as g


class Offline(unittest.TestCase):
    def test_wire(self):
        pts = [dict(x=1, y=-2, pressure=.5, t=0), dict(x=1.25, y=-1.5, pressure=1, t=16, move=True)]
        data = g.encode_points(pts)
        self.assertEqual(g.SHA(data).hexdigest(), '0ccf576addfbd42a63c0eb99a6bc92564041c8110cadf8a020ab46e0125182a6')
        self.assertEqual(g.decode_points(data), pts)
        self.assertEqual(math.copysign(1, g.loads(b'-0')), -1)
        for bad in [b'{"x":1,"x":2}', b'1e309', b'1e-900', b'9007199254740993', b'['*129+b']'*129]:
            with self.assertRaises(ValueError):
                g.loads(bad)

    def test_cli(self):
        def run(*args, code=0):
            result = subprocess.run([sys.executable, '-B', g.__file__, *args], capture_output=True)
            self.assertEqual(result.returncode, code, result.stderr)
            return result.stdout

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)/'in'
            dest = Path(tmp)/'out'
            root.mkdir()
            source = root/'a.gph'
            source.write_bytes(b'[]')
            run('export-tree', root, '--out', dest, '--dry-run', '--verify')
            self.assertFalse(dest.exists())
            run('export-tree', root, '--out', dest, '--verify')
            target = dest/'a.gph.json'
            self.assertEqual(target.read_bytes(), b'[]')
            target.write_bytes(b'keep')
            run('export', source, '-o', target, code=5)
            run('export-tree', root, '--out', dest, code=7)
            self.assertEqual(target.read_bytes(), b'keep')
            source.write_bytes(g.MAGIC)
            self.assertEqual(run('export', source, '--stdout', code=4), b'')
            run('export', source, '-o', dest/'bad', code=4)
            self.assertEqual(list(dest.iterdir()), [target])

    def test_columns(self):
        pts = [dict(x=-0.0 if i == 0 else math.sin(i), y=i*.5, pressure=(i % 1025)/1024,
                    t=-i+.25, **({'move': True} if i % 3 else {})) for i in range(2048)]
        data = g.encode_columns(pts)
        self.assertTrue(g.same(pts, g.decode_columns(data, len(pts))))
        self.assertFalse(g.same(0, -0.0))
        for bad in (data[:-1], data+b'\0', data[:2]+b'\xff'+data[3:]):
            with self.assertRaises(g.Invalid):
                g.decode_columns(bad, len(pts))
        for bad in (b'\x80\0', b'\xff'*5, b'\x80'):
            with self.assertRaises(g.Invalid):
                g.read_varint(io.BytesIO(bad))


if __name__ == '__main__':
    unittest.main()
