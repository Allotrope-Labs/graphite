import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import sync_funding as funding


class FundingSyncTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.art = self.root / funding.ART
        self.art.mkdir(parents=True)
        self.old = '0' * 16
        self.images = {kind: next((funding.ROOT / funding.ART).glob(f'*-{kind}.webp')).read_bytes()
                       for kind in ('loop', 'still')}
        digest = hashlib.sha256(self.images['loop'] + self.images['still']).hexdigest()
        self.stamp = digest[:16]
        self.feed = {
            'schemaVersion': 1, 'currency': 'USD', 'fps': 8,
            'tracks': [{'tag': tag, 'goal': goal, 'raised': 123.45} for tag, goal in funding.GOALS],
            'banner': {'sha256': digest, 'loop': f'output/{self.stamp}-loop.webp',
                       'still': f'output/{self.stamp}-still.webp'},
        }
        for kind in self.images:
            (self.art / f'{self.old}-{kind}.webp').write_bytes(b'previous image')
        self.docs = {}
        for name in ('README.md', 'README.ru.md'):
            doc = (funding.ROOT / name).read_bytes().replace(self.stamp.encode(), self.old.encode())
            self.docs[self.root / name] = doc
            (self.root / name).write_bytes(doc)

    def run_sync(self):
        revision = 'a' * 40
        base = f'https://raw.githubusercontent.com/{funding.REPO}/{revision}/'
        responses = {
            f'https://api.github.com/repos/{funding.REPO}/git/ref/heads/main':
                json.dumps({'object': {'sha': revision}}).encode(),
            base + 'data/funding.json': json.dumps(self.feed).encode(),
            **{base + f'output/{self.stamp}-{kind}.webp': data for kind, data in self.images.items()},
        }
        with patch.object(funding, 'download', side_effect=lambda url, limit: responses[url]):
            funding.sync(self.root)

    def test_update_both_languages_and_repair_missing_poster(self):
        other = self.art / 'unrelated.webp'
        other.write_bytes(b'keep')
        self.run_sync()
        for path, original in self.docs.items():
            self.assertEqual(path.read_bytes(), original.replace(self.old.encode(), self.stamp.encode()))
        self.assertFalse(list(self.art.glob(f'{self.old}-*.webp')))
        self.assertEqual(other.read_bytes(), b'keep')
        poster = self.art / f'{self.stamp}-still.webp'
        poster.unlink()
        self.run_sync()
        self.assertEqual(poster.read_bytes(), self.images['still'])
        with patch.object(Path, 'replace', side_effect=AssertionError('Unnecessary write')):
            self.run_sync()

    def test_bad_digest_or_second_readme_cannot_partially_publish(self):
        still = self.images['still']
        self.images['still'] = still[:-1] + bytes([still[-1] ^ 1])
        with self.assertRaisesRegex(ValueError, 'does not match'):
            self.run_sync()
        self.images['still'] = still
        (self.root / 'README.ru.md').write_bytes(b'missing picture')
        with self.assertRaisesRegex(ValueError, 'README.ru.md'):
            self.run_sync()
        english = self.root / 'README.md'
        self.assertEqual(english.read_bytes(), self.docs[english])
        self.assertEqual(len(list(self.art.glob(f'{self.old}-*.webp'))), 2)
        self.assertFalse(list(self.art.glob(f'{self.stamp}-*.webp')))

    def test_reject_invalid_feed_before_downloading_images(self):
        for obj, field, invalid in [(self.feed, 'currency', 'EUR'), (self.feed, 'schemaVersion', True),
                                    (self.feed['tracks'][0], 'raised', 9.999),
                                    (self.feed['tracks'][1], 'goal', 999),
                                    (self.feed['tracks'][2], 'tag', '#Core'),
                                    (self.feed['banner'], 'loop', '../other.webp')]:
            with self.subTest(field=field), patch.dict(obj, {field: invalid}), self.assertRaises(ValueError):
                self.run_sync()
