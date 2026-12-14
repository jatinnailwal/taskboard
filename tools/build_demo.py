"""Build a single-file preview of the board with sample data: dist/preview.html.
No server needed: tools/demo-store.js stands in for the data layer and keeps changes in the browser.
Run: python3 tools/build_demo.py
"""
import pathlib, re

ROOT = pathlib.Path(__file__).resolve().parent.parent
app = (ROOT / 'public/app.html').read_text(encoding='utf-8')
i18n = (ROOT / 'public/js/i18n.js').read_text(encoding='utf-8')
store = (ROOT / 'tools/demo-store.js').read_text(encoding='utf-8')
fav = (ROOT / 'public/favicon.svg').read_text(encoding='utf-8').strip().replace('"', "'").replace('#', '%23')

def sub(old, new, s, count=1):
    assert s.count(old) == count, (old[:70], s.count(old))
    return s.replace(old, new)

s = app
s = sub('<title>Board</title>', '<title>Taskboard preview</title>\n<meta name="claude:search" content="A working preview of Taskboard, a team task board like Jira or Trello, filled with sample cards. Drag cards between columns, add cards in plain English, open a card to see its checklist and conversation, and switch between Board, Table, Timeline, Focus, Ideas and Insights views. Navy header, magenta accents, light cards.">', s)
s = re.sub(r'<link rel="icon"[^>]*>', f'<link rel="icon" href="data:image/svg+xml,{fav}">', s, count=1)
s = re.sub(r'<link rel="manifest"[^>]*>\n', '', s, count=1)
s = re.sub(r'<link rel="apple-touch-icon"[^>]*>\n', '', s, count=1)
s = re.sub(r"<script>if\('serviceWorker'[^<]*</script>\n", '', s, count=1)
s = sub('<script src="/js/i18n.js"></script>', '<script>\n' + i18n + '\n</script>', s)
s = sub('<script src="/js/store.js"></script>', '<script>\n' + store + '\n</script>', s)
# Links that lead to other pages of the full app stay on this page.
s = sub('location.href="/"}', 'location.reload()}', s)
s = s.replace('href="/"', 'href="#board"').replace('<a href="/b/${esc(b.id)}"', '<a href="#board"')
# A small note that this is sample data, with a way to start over.
s = sub('</body>', '''<div id="pvnote" role="note" style="position:fixed;inset-inline-start:12px;bottom:12px;z-index:70;background:#0b1f4b;color:#fff;border-radius:999px;padding:8px 8px 8px 14px;font:600 13px/1.2 'Red Hat Text',system-ui,sans-serif;display:flex;gap:10px;align-items:center;box-shadow:0 8px 24px rgba(7,15,38,.3)">Preview with sample data. Changes stay in this browser.<button type="button" style="border:0;border-radius:999px;padding:6px 12px;background:#e0115f;color:#fff;font:inherit;cursor:pointer" onclick="try{localStorage.removeItem('tb_demo_v1')}catch(_){}location.reload()">Start over</button></div>
</body>''', s)
out = ROOT / 'dist' / 'preview.html'
out.parent.mkdir(exist_ok=True)
out.write_text(s, encoding='utf-8')
print(out, len(s) // 1024, 'KB')
