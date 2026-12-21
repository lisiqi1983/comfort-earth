"""Local-only nginx syslog consumer and offline HTML report for Comfort Earth."""
from datetime import datetime, timedelta, timezone
from contextlib import closing
from pathlib import Path
import collections
import hmac
import html
import json
import os
import re
import secrets
import socket
import sqlite3
import sys
import time

DIR = Path('/var/lib/comfortearth')
DB = DIR / 'visits.db'
SOCK = Path('/run/comfortearth/access.sock')
TZ = timezone(timedelta(hours=8))
BOTS = re.compile(r'bot\b|crawler|spider|slurp|Headless|curl/|wget|python|monitor|facebookexternalhit|lighthouse|Go-http-client|preview|scan|scrapy|^-$', re.I)
MOBILE = re.compile(r'android|mobile|ipad|iphone|ipod', re.I)
DOWNLOADS = ('grid', 'xlsx', 'research', 'viewer')
PROMOTION = ('landing', 'explore', 'ready', 'city', 'compare', 'adjust', 'copy', 'poster', 'share')
EVENTS = set(PROMOTION + DOWNLOADS)
CHANNELS = {
    'wechat':'微信', 'xhs':'小红书', 'zhihu':'知乎', 'reddit':'Reddit',
    'hn':'Hacker News', 'v2ex':'V2EX', 'youtube':'YouTube', 'douyin':'抖音',
    'bilibili':'哔哩哔哩', 'github':'GitHub', 'search':'搜索', 'media':'媒体',
    'weibo':'微博', 'x':'X', 'newsletter':'邮件通讯', 'direct':'直接或未标记',
}
LANGS = set('zh-Hans zh-Hant en es ar de fr ja ko pt ru'.split())

def now():
    return datetime.now(TZ)

def read_packet(packet):
    fields = json.loads(packet.split(b'ce: ',1)[1].decode('utf-8', 'replace'))
    if not isinstance(fields, list) or not all(isinstance(v, str) for v in fields[3:]):
        raise ValueError('Invalid request categories')
    if len(fields) == 7:  # Older nginx configuration, before channel counts.
        fields.append('-')
    code, size, duration, kind, addr, ref, ua, channel = fields
    return int(code), int(size), kind, addr, ref, ua, channel

def record_event(changes, kind, channel):
    if channel != '-' and channel not in CHANNELS:
        return
    if kind.startswith('ready-') and kind[6:] in LANGS:
        changes['lang',kind[6:]] += 1
        kind = 'ready'
    if kind not in EVENTS:
        return
    changes['all',kind] += 1
    if channel in CHANNELS:
        changes['channel.' + kind,channel] += 1
    # Keep the original recent-activity categories only. New interactions
    # and all source breakdowns go exclusively into daily aggregates.
    if kind == 'ready' or kind in DOWNLOADS:
        return kind

def collect():
    db = sqlite3.connect(DB)
    db.executescript("""
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    CREATE TABLE IF NOT EXISTS sums(day text, metric text, label text, n integer, PRIMARY KEY(day,metric,label)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS seen(day text, id blob, PRIMARY KEY(day,id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS events(t text, kind text, device text, ref text);
    CREATE TABLE IF NOT EXISTS salt(day text PRIMARY KEY,k blob);
    """)
    server = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 2**20)
    SOCK.unlink(missing_ok=True)
    server.bind(str(SOCK))
    import grp
    os.chown(SOCK, -1, grp.getgrnam('www-data').gr_gid)
    os.chmod(SOCK, 0o620)
    server.settimeout(1)
    day = ''
    changes = collections.Counter()
    recent = []
    def flush():
        with db:
            db.executemany('INSERT INTO sums VALUES(?,?,?,?) ON CONFLICT(day,metric,label) DO UPDATE SET n=n+excluded.n',
                           [(day,metric,label,n) for (metric,label),n in changes.items()])
            if recent:
                db.executemany('INSERT INTO events VALUES(?,?,?,?)', recent)
                db.execute('DELETE FROM events WHERE rowid <= (SELECT max(rowid) FROM events)-10000')
        changes.clear()
        recent.clear()
    last = time.monotonic()
    while True:
        dt = now()
        if day != str(dt.date()):
            flush()
            day = str(dt.date())
            with db:
                db.execute('DELETE FROM seen WHERE day<>?',(day,))
                db.execute('DELETE FROM salt WHERE day<>?',(day,))
                db.execute('DELETE FROM events WHERE t<?',(str(dt.date()-timedelta(days=6)),))
                db.execute('DELETE FROM sums WHERE day<?',(str(dt.date()-timedelta(days=364)),))
                db.execute('INSERT OR IGNORE INTO salt VALUES (?,?)',(day,secrets.token_bytes(32)))
                key = db.execute('SELECT k FROM salt WHERE day=?',(day,)).fetchone()[0]
            hosts = {v[0] for v in db.execute("SELECT label FROM sums WHERE metric='ref' AND day=?",(day,))}
        if time.monotonic() - last >= 2 or len(recent)>=512:
            flush()
            last = time.monotonic()
        try:
            packet = server.recv(8192)
        except socket.timeout:
            continue
        try:
            code, size, kind, addr, ref, ua, channel = read_packet(packet)
        except (ValueError,IndexError,TypeError):
            changes['all','parse']+=1
            continue
        if 'ComfortEarthQA/' in ua:
            changes['qa',kind]+=1
            continue
        device = 'bot' if BOTS.search(ua) or not ua else ('mobile' if MOBILE.search(ua) else 'desktop')
        changes['all','requests']+=1
        changes['all','bytes']+=size
        changes['status',str(code)]+=1
        if code>=400:
            changes['all',str(code//100)+'xx']+=1
            changes['errors',kind]+=1
        if device=='bot':
            changes['all','bots']+=1
            continue
        if kind=='page' and code in (200,304):
            if not re.fullmatch('[a-zA-Z0-9.-]{1,120}',ref) or ref in ('-', 'comfortearth.org','www.comfortearth.org'):
                ref='direct'
            ref = ref.lower()
            if len(hosts)>300 and ref not in hosts:
                ref='other'
            hosts.add(ref)
            visitor=hmac.digest(key,(addr+'|'+ua).encode(),'sha256')[:16]
            if db.execute('INSERT OR IGNORE INTO seen VALUES(?,?)',(day,visitor)).rowcount:
                changes['all','uv']+=1
            changes['all','pv']+=1
            changes['device',device]+=1
            changes['hour',dt.strftime('%H')]+=1
            changes['ref',ref]+=1
        elif code==204:
            ref=''
            kind = record_event(changes, kind, channel)
            if not kind:
                continue
        else:
            continue
        recent.append((dt.strftime('%F %T'),kind,device,ref))

def report():
    day=now().date()
    days=[str(day-timedelta(days=i)) for i in range(30)]
    with closing(sqlite3.connect(DB.resolve().as_uri()+'?mode=ro',uri=True)) as db:
        counts=collections.Counter({(d,k,l):n for d,k,l,n in db.execute("SELECT day,metric,label,n FROM sums WHERE day>=?",(days[-1],))})
        recent=db.execute('SELECT * FROM events ORDER BY rowid DESC LIMIT 50').fetchall()
    def total(name,period=1):
        return sum(counts[d,'all',name] for d in days[:period])
    names={'page':'访问首页','ready':'地球加载','desktop':'电脑','mobile':'手机 / 平板','direct':'直接访问或站内','grid':'GridFurl','research':'研究包','xlsx':'Excel','viewer':'查看器',
           'landing':'专题访问','explore':'进入地球','city':'主动选城','compare':'形成对比',
           'adjust':'调整温区','copy':'复制链接','poster':'保存海报','share':'系统分享'}
    esc=lambda x: html.escape(str(x))
    def row(*v):
        return '<tr>'+''.join('<td>'+esc(x)+'</td>' for x in v)+'</tr>'
    def tab(label,head,body):
        return '<section><h2>'+esc(label)+'</h2><div><table><thead>'+row(*head)+'</thead><tbody>'+(''.join(body) or row('暂无记录'))+'</tbody></table></div></section>'
    def group(label,metric):
        items=collections.Counter()
        for (d,k,l),n in counts.items():
            if k==metric and d in days[:7]:
                items[l]+=n
        return tab(label,['近 7 天','次数'],[row(names.get(l,l),f'{n:,}') for l,n in items.most_common(10)])
    def by_channel(period):
        rows=[]
        for channel,label in CHANNELS.items():
            vals=[sum(counts[d,'channel.'+kind,channel] for d in days[:period])
                  for kind in PROMOTION + DOWNLOADS]
            if not any(vals):
                continue
            views,clicks,loaded=vals[:3]
            rate=f'{clicks/views:.1%}' if views else '—'
            rows.append((loaded, views, row(label,views,clicks,rate,*vals[2:])))
        head=['渠道','专题访问','入口点击','点击率']+[names[k] for k in PROMOTION[2:] + DOWNLOADS]
        title='今日' if period==1 else f'近 {period} 天'
        return tab('渠道明细 · '+title,head,[r[2] for r in sorted(rows,reverse=True)])
    print("""<!doctype html><html lang="zh-Hans"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>Comfort Earth 访问统计</title><style>
    *{box-sizing:border-box}body{max-width:1180px;margin:0 auto;padding:28px 4%;font:15px/1.55 system-ui,'Microsoft YaHei',sans-serif;color:#142f41;background:#f2f6f8;font-variant-numeric:tabular-nums}
    h1{font-size:clamp(25px,4vw,38px);margin:4px 0}h2{font-size:17px;margin:0 0 10px}b{color:#0b7968;font-weight:650}p,small,thead{color:#526b7b}
    main,article{display:grid;grid-template-columns:repeat(auto-fit,minmax(158px,1fr));gap:12px}article{grid-template-columns:repeat(auto-fit,minmax(264px,1fr))}
    section{background:white;min-width:0;padding:16px;border-radius:15px;border:1px solid #dee7ec;margin:6px 0}strong{display:block;font-size:26px;margin:8px 0}
    section div{overflow:auto}table{border-collapse:collapse;width:100%;white-space:nowrap}td{padding:8px 6px;border-bottom:1px solid #eff2f6;text-align:right}td:first-child{text-align:left}tbody tr:hover{background:#ecfaf4}
    i{display:inline-block;height:9px;background:#13ac91;border-radius:5px;min-width:1px}footer{color:#516e7c;font-size:13px;padding:14px 0}
    details{margin:12px 0}summary{cursor:pointer;color:#0b7968;font-weight:600}
    table{font-size:14px}tr td:first-child{position:sticky;left:0;background:white}
    </style><b>COMFORT EARTH &nbsp; / &nbsp; 私有报告</b><h1>网站访问概览</h1>""")
    print('<p>comfortearth.org · 北京时间 '+now().strftime('%F %T')+' · 重新运行本地脚本获取最新报告</p><main>')
    for title,key in [('今日访客估算','uv'),('今日浏览量','pv'),('排名已加载','ready'),('数据导出','downloads'),('响应流量','bytes'),('服务端错误','5xx')]:
        def fig(period):
            if key=='downloads':
                return str(sum(total(k,period) for k in ['grid','research','xlsx']))
            if key=='bytes':
                return f'{total(key,period)/1048576:.1f} MiB'
            return f'{total(key,period):,}'
        print(f'<section>{title}<strong>{fig(1)}</strong><small>近 7 天{"逐日合计" if key=="uv" else ""} · {fig(7)}</small></section>')
    print('</main>')
    print(tab('推广事件',['操作','今日','近 7 天','近 30 天'],
              [row(names[k],total(k),total(k,7),total(k,30)) for k in PROMOTION]))
    print('<p>推广事件每页每项最多计一次，导出按操作次数计。专题访问含目录、城市和对比页。入口点击率 = 专题内地球入口点击次数 ÷ 专题访问次数。地球也可直接打开，各列不能串联为同一批访客的转化过程。</p>')
    print(by_channel(7))
    for period,title in [(1,'今日'),(30,'近 30 天')]:
        print('<details><summary>查看'+title+'渠道明细</summary>'+by_channel(period)+'</details>')
    print('<p>渠道取自链接的固定来源标签，与来源域名分开统计。缺失或无效标签归入“直接或未标记”。旧版客户端事件只计入总数。复制与系统分享以浏览器返回成功为准，海报按触发下载计，均无法确认接收、发布或落盘。</p>')
    peak=max([1]+[counts[d,'all','pv'] for d in days])
    lines=[]
    for d in days:
        def v(k):
            return counts[d,'all',k]
        if d not in days[:7] and not v('requests'):
            continue
        lines.append(row(d,'#BAR#',v('uv'),v('pv'),v('ready'),v('requests'),v('bots'),v('4xx'),v('5xx'),round(v('bytes')/1048576,2)).replace('#BAR#',f'<i style="width:{round(v("pv")*96/peak)}px"></i>'))
    print(tab('每日趋势 · 最近 30 天',['日期','浏览','访客估算','浏览量','加载完成','请求','爬虫请求','4xx','5xx','MiB'],lines))
    print('<article>',group('来源域名','ref'),group('访问设备','device'),group('界面语言','lang'),'</article>')
    print('<article>',tab('下载操作',['类别','今日','近 7 天','近 30 天'],[row(names[k],total(k),total(k,7),total(k,30)) for k in ['grid','xlsx','research','viewer']]),group('响应状态','status'),group('异常请求类别','errors'),'</article>')
    print(tab('最近活动',['时间','操作','设备','来源'],[row(t,names.get(k,k),names.get(dev,dev),names.get(ref,ref)) for t,k,dev,ref in recent]))
    print('<footer>按每天不同的密钥对网络地址和浏览器标识做摘要，估算当天访客。共享网络、切换设备和自动访问会造成偏差。浏览量只计成功的首页请求。趋势中的请求量和响应流量含自动访问，已标记的部署测试单独计数。完成加载和导出按浏览器事件统计，下载操作无法证明文件已写入磁盘。支持隐私选项的浏览器可能少报。<br>今日排除测试请求 '+str(sum(n for (d,k,l),n in counts.items() if k=='qa' and d==days[0]))+' · 统计解析异常 '+str(total('parse'))+'</footer></html>')

if __name__=='__main__':
    if sys.argv[1:] == ['report']:
        report()
    elif sys.argv[1:] == ['collect']:
        collect()
    else:
        raise SystemExit('Use collect or report')
