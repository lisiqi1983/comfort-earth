"""Synthetic collector and allowlist tests. No server, real database or network."""
import contextlib
import io
import json
from pathlib import Path
import re
import sqlite3
import tempfile
import unittest
from unittest.mock import patch, Mock

import metrics


class TestMetrics(unittest.TestCase):
    def test_allowlists(self):
        root = Path(__file__).resolve().parents[1]
        conf = (root / 'deploy/nginx.conf').read_text(encoding='utf-8')
        js = (root / 'src/metrics.js').read_text(encoding='utf-8')
        channels, events = re.findall(r"new Set\('([^']+)'\.split\(' '\)\)", js)
        self.assertEqual(set(channels.split()), set(metrics.CHANNELS))
        self.assertEqual(set(events.split()), set(metrics.PROMOTION))
        downloads = re.search(r'const downloads = new Set\(\[(.*?)\]', js)[1]
        self.assertEqual(set(re.findall(r"'(\w+)'", downloads)), set(metrics.DOWNLOADS))
        langs = re.search(r'/\^\((.*?)\)\$/\.test\(lang\)', js)[1]
        self.assertEqual(set(langs.split('|')), metrics.LANGS)
        channel = re.search(r'map \$http_x_ce_source.*?~(\^.*?\$) ', conf, re.S)[1]
        self.assertEqual(set(channel[2:-2].split('|')), set(metrics.CHANNELS))
        event = re.search(r'~\^POST:/_event/(\(.*?\))\$ ', conf)[1]
        for kind in metrics.EVENTS | {'ready-'+lang for lang in metrics.LANGS}:
            self.assertRegex(kind, '^'+event+'$')
        for value in ['wechat/123', 'id-123', 'ready-unknown', 'city?name=example', '']:
            self.assertIsNone(re.fullmatch(event, value))
            self.assertIsNone(re.fullmatch(channel, value))
        log = re.search('log_format ce_stats .*', conf)[0]
        self.assertEqual(re.findall(r'\$\w+', log), [
            '$status', '$body_bytes_sent', '$request_time', '$ce_kind',
            '$ce_addr', '$ce_source', '$ce_ua', '$ce_channel'])

    def test_collector_and_private_report(self):
        def packet(kind, channel='wechat', ua='Mobile', code=204):
            page = kind == 'page'
            fields = [code, 100, .2, kind, '192.0.2.1' if page else '-',
                      'example.org' if page else '-', ua]
            if channel is not None:
                fields.append(channel)
            return b'ce: ' + json.dumps(fields).encode()

        server = Mock()
        server.recv.side_effect = [
            packet('page', None, code=200), packet('page', code=304),
            packet('ready-en', None), packet('ready-zh-Hans'), packet('landing'),
            packet('explore'), packet('city'), packet('compare'), packet('adjust'),
            packet('copy'), packet('poster'), packet('share'), packet('grid'),
            packet('grid'), packet('copy', 'invalid/user'), packet('copy', ua='bot'),
            packet('poster', ua='ComfortEarthQA/1'),
            packet('share', code=403), packet('ready-invalid'), b'ce: bad data',
            StopIteration,
        ]
        with tempfile.TemporaryDirectory() as work, contextlib.ExitStack() as ctx:
            db = sqlite3.connect(':memory:')
            ctx.callback(db.close)
            ctx.enter_context(patch.object(metrics, 'DB', Path(work) / 'test.db'))
            ctx.enter_context(patch.object(metrics, 'SOCK', Path(work) / 'test.sock'))
            ctx.enter_context(patch.object(metrics.sqlite3, 'connect', return_value=db))
            ctx.enter_context(patch.object(metrics.socket, 'AF_UNIX', 1, create=True))
            ctx.enter_context(patch.object(metrics.socket, 'socket', return_value=server))
            ctx.enter_context(patch.object(metrics.os, 'chown', create=True))
            ctx.enter_context(patch.object(metrics.os, 'chmod'))
            ctx.enter_context(patch.dict('sys.modules', grp=Mock()))
            ctx.enter_context(patch.object(metrics.time, 'monotonic', side_effect=range(0, 500, 3)))
            with self.assertRaises(StopIteration):
                metrics.collect()
            counts = {(k, label):n for k, label, n in db.execute('SELECT metric,label,n FROM sums')}
            for kind in metrics.PROMOTION:
                self.assertEqual(counts['channel.'+kind, 'wechat'], 1)
                self.assertEqual(counts['all', kind], 2 if kind == 'ready' else 1)
            self.assertEqual(counts['all', 'uv'], 1)
            self.assertEqual(counts['all', 'pv'], 2)
            self.assertEqual(counts['qa', 'poster'], 1)
            self.assertEqual(counts['all', 'bots'], 1)
            self.assertEqual(counts['all', 'parse'], 1)
            self.assertEqual(counts['channel.grid', 'wechat'], 2)
            self.assertEqual(counts['lang', 'zh-Hans'], 1)
            self.assertEqual(counts['lang', 'en'], 1)
            self.assertEqual(counts['ref', 'example.org'], 2)
            self.assertEqual(db.execute('SELECT count(*) FROM events').fetchone()[0], 6)
            dump = '\n'.join(db.iterdump())
            for private in ['192.0.2.1', 'Mobile', 'invalid/user', 'ComfortEarthQA/']:
                self.assertNotIn(private, dump)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                metrics.report()
            for value in ['渠道明细', '微信', '100.0%', '系统分享', '推广事件', '今日排除测试请求 1']:
                self.assertIn(value, out.getvalue())


if __name__ == '__main__':
    unittest.main()
