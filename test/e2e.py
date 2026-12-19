"""End-to-end check in a real browser (Playwright, Chromium).
Starts the server on a temporary database with AI in mock mode, then walks through
first sign-up, quick add, paste-to-cards, weekly update, invites and live updates.
Run: python3 test/e2e.py [--shots DIR]
"""
import os, re, sys, json, time, tempfile, subprocess, urllib.request, urllib.error, pathlib
from playwright.sync_api import sync_playwright, expect

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = sys.argv[sys.argv.index('--shots') + 1] if '--shots' in sys.argv else None
PORT = 3917
BASE = f'http://localhost:{PORT}'
tmp = tempfile.mkdtemp()
env = dict(os.environ, PORT=str(PORT), DB_FILE=f'{tmp}/t.db', AI_MOCK='1', APP_NAME='Taskboard', EMAIL_PROVIDER='log', NODE_ENV='test', PUBLIC_URL=BASE)
srv = subprocess.Popen(['node', '--disable-warning=ExperimentalWarning', 'server/index.js'], cwd=ROOT, env=env)
for _ in range(50):
    try:
        urllib.request.urlopen(BASE + '/healthz'); break
    except Exception:
        time.sleep(0.1)

errors = []
def watch(page, who):
    page.on('console', lambda m: m.type == 'error' and errors.append(f'{who}: {m.text}'))
    page.on('pageerror', lambda e: errors.append(f'{who}: {e}'))

def until(page, expr, timeout=5):
    # wait_for_function polls with eval, which the app's content security policy blocks; evaluate() is not affected
    end = time.time() + timeout
    while time.time() < end:
        try:
            if page.evaluate(expr):
                return
        except Exception as e:  # the page reloaded while checking: check again
            if 'context was destroyed' not in str(e) and 'navigat' not in str(e):
                raise
        page.wait_for_timeout(100)
    raise AssertionError('timed out waiting for ' + expr)


def shot(page, name, full=False):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        page.screenshot(path=f'{SHOTS}/{name}.png', full_page=full)

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        ana_ctx = b.new_context(viewport={'width': 1366, 'height': 900})
        ana = ana_ctx.new_page(); watch(ana, 'ana')
        ana.goto(BASE + '/')
        expect(ana.get_by_role('heading', name='Create the first account')).to_be_visible()
        shot(ana, '01_first_run')
        ana.fill('#an', 'Ana Owner'); ana.fill('#ae', 'ana@example.com'); ana.fill('#ap', 'longpassword'); ana.fill('#aw', 'Data team')
        ana.click('#ago')
        expect(ana.get_by_role('heading', name='Data team')).to_be_visible()
        shot(ana, '02_home')
        ana.click('.bcard:has-text("Team board")')
        expect(ana.locator('#bname')).to_have_text('Team board')

        # quick add with plain English
        ana.fill('#qa', 'chase Legal on the contract fri p1 @me #ops')
        expect(ana.locator('#qap')).to_contain_text('Due')
        expect(ana.locator('#qap')).to_contain_text('Operations')
        shot(ana, '03_quick_add_preview')
        ana.press('#qa', 'Enter')
        card = ana.locator('.card', has_text='Chase Legal on the contract')
        expect(card).to_be_visible()
        expect(card.locator('.flag')).to_contain_text('P1')
        expect(card.locator('.av')).to_have_text('AO')
        ana.fill('#qa', 'Book venue waiting on Facilities tomorrow')
        ana.press('#qa', 'Enter')
        expect(ana.locator('.card', has_text='Book venue').locator('.b.wt', has_text='Waiting on Facilities')).to_be_visible()

        # paste notes -> cards (mock AI)
        ana.click('#more')
        ana.click('#dump')
        ana.fill('#dt', '- Send Q1 numbers to finance\n- Draft the hiring plan\n- Chase IT for laptop access')
        ana.click('#dgo')
        expect(ana.locator('.drow')).to_have_count(3)
        shot(ana, '04_paste_pick')
        ana.click('#dadd')
        expect(ana.locator('.card', has_text='Draft the hiring plan')).to_be_visible()

        # open a card: owner field present
        ana.locator('.card', has_text='Chase Legal on the contract').click()
        expect(ana.locator('#f-who')).to_be_visible()
        shot(ana, '05_drawer')
        ana.keyboard.press('Escape')

        # weekly update
        ana.click('#more')
        ana.click('#wkup')
        expect(ana.locator('#wkt')).to_have_value(lambda v: True) if False else None
        txt = ana.input_value('#wkt')
        assert 'Weekly update: Team board' in txt, txt
        assert 'Waiting on others' in txt and 'Facilities' in txt, txt
        shot(ana, '06_weekly')
        ana.click('#wkx')

        # menu -> invite link
        ana.click('#me')
        ana.click('#minv')
        link = ana.input_value('#mlink')
        assert '/join/' in link, link
        shot(ana, '07_menu')
        ana.click('#mx')

        # teammate joins through the link
        ben_ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        ben = ben_ctx.new_page(); watch(ben, 'ben')
        ben.goto(link)
        expect(ben.get_by_role('heading', name='Join Data team')).to_be_visible()
        shot(ben, '08_join_phone')
        ben.fill('#an', 'Ben Mate'); ben.fill('#ae', 'ben@example.com'); ben.fill('#ap', 'longpassword')
        ben.click('#ago')
        expect(ben.get_by_role('heading', name='Data team')).to_be_visible()
        ben.click('.bcard:has-text("Team board")')
        expect(ben.locator('.card', has_text='Chase Legal on the contract')).to_be_visible()

        # Ben adds a card; Ana sees it without reloading
        ben.fill('#qa', 'Review the dashboard draft p2 @ana')
        ben.press('#qa', 'Enter')
        live = ana.locator('.card', has_text='Review the dashboard draft')
        expect(live).to_be_visible(timeout=5000)
        expect(live.locator('.av')).to_have_text('AO')
        shot(ben, '09_board_phone')

        # Ana reloads (to see Ben in the member list) and filters to Ben's cards
        ana.reload()
        ana.click('#fbtn')
        expect(ana.locator('#fw')).to_be_visible()
        ana.select_option('#fw', 'me')
        expect(ana.locator('.card', has_text='Review the dashboard draft')).to_be_visible()
        shot(ana, '10_board_desktop')
        ana.select_option('#fw', 'all')
        ana.keyboard.press('Escape')
        expect(ana.locator('#fw')).to_be_hidden()
        # "My cards" shows only cards given to Ana
        ana.click('#fmine')
        expect(ana.locator('.card', has_text='Review the dashboard draft')).to_be_visible()
        expect(ana.locator('.card', has_text='Draft the hiring plan')).to_have_count(0)
        ana.click('#fmine')
        expect(ana.locator('.card', has_text='Draft the hiring plan')).to_be_visible()
        # the boards list on the left can be hidden, stays hidden after a reload, and comes back
        expect(ana.locator('#side')).to_be_visible()
        ana.click('#sclose')
        expect(ana.locator('#side')).to_be_hidden()
        ana.reload()
        expect(ana.locator('#side')).to_be_hidden()
        ana.click('#sopen')
        expect(ana.locator('#side')).to_be_visible()

        # Ask about this board: a suggested question, a question of her own, a card link that opens the card
        ana.click('#askb')
        expect(ana.locator('#askp')).to_be_visible()
        ana.locator('#askp [data-asug]', has_text='What is overdue?').click()
        expect(ana.locator('#asklog .aa').last).to_contain_text('Mock answer')
        ana.fill('#askq', 'Tell me about the hiring plan')
        ana.press('#askq', 'Enter')
        expect(ana.locator('#asklog .acard', has_text='Draft the hiring plan')).to_be_visible()
        assert ana.locator('#asklog .aq').count() == 2
        shot(ana, '22_ask')
        ana.locator('#asklog .acard', has_text='Draft the hiring plan').click()
        expect(ana.locator('#dw.on')).to_be_visible()
        ana.keyboard.press('Escape')
        expect(ana.locator('#dw.on')).to_have_count(0)
        expect(ana.locator('#askp')).to_be_visible()
        ana.click('#askx')
        expect(ana.locator('#askp')).to_be_hidden()

        # Ben moves a card through the drawer; Ana sees the move live
        ben.locator('.card', has_text='Draft the hiring plan').click()
        ben.select_option('#f-status', 'doing')
        ben.locator('#f-com').fill('Starting today')
        ben.locator('.dwp button', has_text='Save').first.click()
        expect(ana.locator('[data-col="doing"] .card, .col[data-k="doing"] .card', has_text='Draft the hiring plan').first).to_be_visible(timeout=5000)

        # who's here: Ana sees Ben has the board open, and has the same card open as her
        expect(ana.locator('#here [aria-label="Ben Mate"]')).to_be_visible(timeout=5000)
        if not ben.locator('#dw.on').count():
            ben.locator('.card', has_text='Draft the hiring plan').first.click()
        ana.locator('.card', has_text='Draft the hiring plan').first.click()
        expect(ana.locator('#dhere')).to_contain_text('Also looking at this card', timeout=5000)
        expect(ana.locator('#dhere [aria-label="Ben Mate"]')).to_be_visible()
        # a reply to Ben's comment sits under it, and reaches Ben's open card live
        ana.locator('#dh li.cm', has_text='Starting today').locator('[data-reply]').click()
        ana.fill('#rta', 'Great, thanks @ben')
        ana.press('#rta', 'Control+Enter')
        expect(ana.locator('#dh li.cm', has_text='Starting today').locator('.thr .bub')).to_have_text('Great, thanks @ben')
        expect(ben.locator('#dh .thr .bub')).to_have_text('Great, thanks @ben', timeout=5000)
        ana.wait_for_timeout(200)
        shot(ana, '25_here_and_reply')
        ana.keyboard.press('Escape')
        ben.keyboard.press('Escape')
        expect(ana.locator('#dw.on')).to_have_count(0)

        # board rules: Ana (owner) turns on approvals; Ben asks to complete a card, Ana approves it
        ana.click('#more')
        ana.click('#setb')
        ana.check('[data-hard="approve"]')
        ana.click('#so')
        expect(ana.locator('#toast')).to_contain_text('Settings saved')
        until(ben, '(window.__BOARD.rules||{}).approve===true')
        ben.locator('.card', has_text='Review the dashboard draft').first.click()
        ben.select_option('#f-status', 'done')
        ben.locator('.dwp button', has_text='Save').first.click()
        expect(ben.locator('#toast')).to_contain_text('Sent for approval')
        waiting = ana.locator('.card', has_text='Review the dashboard draft').first
        expect(waiting.locator('.b', has_text='Waiting for approval')).to_be_visible(timeout=5000)
        waiting.click()
        expect(ana.locator('#apvw')).to_contain_text('Ben Mate asked to complete this card.')
        ana.wait_for_timeout(200)
        shot(ana, '26_approval')
        ana.click('[data-apv="ok"]')
        expect(ana.locator('[data-col="done"] .card, .col[data-k="done"] .card', has_text='Review the dashboard draft').first).to_be_visible(timeout=5000)
        ana.click('#more')
        ana.click('#setb')
        ana.uncheck('[data-hard="approve"]')
        ana.click('#so')
        until(ben, '(window.__BOARD.rules||{}).approve===false')

        # reminder draft for a card that is waiting on someone
        ana.locator('.card', has_text='Book venue').click()
        ana.click('#f-nudge')
        assert ana.input_value('#f-nudge-t').startswith('Hi Facilities, a quick check on “Book venue”'), ana.input_value('#f-nudge-t')
        shot(ana, '14_nudge')
        ana.keyboard.press('Escape')

        # files on a card: attach a document and a picture, teammate sees the paperclip live
        doc = f'{tmp}/Signed contract.pdf'
        open(doc, 'wb').write(b'%PDF-1.4 sample')
        pic = f'{tmp}/whiteboard.png'
        # a plain 120x80 picture, written with the standard library so no image package is needed
        import struct, zlib
        def chunk(kind, data):
            return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
        rows = b''.join(b'\x00' + bytes((224, 17, 95)) * 120 for _ in range(80))
        open(pic, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 120, 80, 8, 2, 0, 0, 0))
                              + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b''))
        ana.locator('.card', has_text='Chase Legal on the contract').click()
        ana.set_input_files('#fin', [doc, pic])
        expect(ana.locator('#fl li')).to_have_count(2, timeout=8000)
        expect(ana.locator('#fl')).to_contain_text('Signed contract.pdf')
        expect(ana.locator('#fl .fth img')).to_be_visible()
        ana.locator('#fz').scroll_into_view_if_needed()
        shot(ana, '20_files')
        fid = ana.locator('#fl a[download]').first.get_attribute('href')
        assert ana.request.get(BASE + fid).body() == b'%PDF-1.4 sample'
        ana.keyboard.press('Escape')
        expect(ben.locator('.card', has_text='Chase Legal on the contract').locator('.b[title="2 files"]')).to_be_visible(timeout=5000)

        # the same file again is version 2; a comment carries its own file and is sent at once;
        # the board search finds comments; a due time makes the card late once it has passed
        ana.locator('.card', has_text='Chase Legal on the contract').click()
        ana.set_input_files('#fin', [doc])
        expect(ana.locator('#fl')).to_contain_text('Version 2', timeout=8000)
        expect(ana.locator('#fl > li')).to_have_count(2)
        expect(ana.locator('#fl .fold summary')).to_have_text('1 older version')
        ana.set_input_files('#cfin', [pic])
        expect(ana.locator('#cfls .cfile')).to_contain_text('whiteboard.png', timeout=8000)
        ana.fill('#f-com', 'Photo of the signed page')
        ana.click('#csend')
        expect(ana.locator('#toast')).to_contain_text('Comment added')
        expect(ana.locator('#dh .cmf a', has_text='whiteboard.png')).to_be_visible(timeout=5000)
        assert ana.input_value('#f-com') == ''
        ana.fill('#f-due', time.strftime('%Y-%m-%d'))
        ana.fill('#f-dtime', '00:01')
        ana.locator('.dwp button', has_text='Save').first.click()
        late = ana.locator('.card', has_text='Chase Legal on the contract').first
        expect(late.locator('.b', has_text='Overdue since 00:01')).to_be_visible(timeout=5000)
        # Timeline, Today: the card sits at its due time, marked late
        ana.locator('[data-v="timeline"]').first.click()
        ana.click('#tlc [data-tlw="1"]')
        expect(ana.locator('#tlh')).to_contain_text('due today')
        expect(ana.locator('#tl .ms.late')).to_have_count(1)
        expect(ana.locator('#tl .tltm', has_text='00:01')).to_be_visible()
        ana.wait_for_timeout(200)
        shot(ana, '26_timeline_today')
        ana.click('#tlc [data-tlw="8"]')
        ana.locator('[data-v="board"]').first.click()
        ana.fill('#q', 'signed page')
        expect(ana.locator('#bd .card')).to_have_count(1)
        ana.fill('#q', '')
        ana.locator('.card', has_text='Chase Legal on the contract').click()
        ana.locator('#fl [data-frm]').last.click()
        ana.locator('#fl [data-frm]').last.click()
        # the picture was attached twice (the second time with a comment): removing the newest brings the first back
        expect(ana.locator('#fl .fold')).to_have_count(1, timeout=5000)
        expect(ana.locator('#fl > li')).to_have_count(2)
        ana.keyboard.press('Escape')

        # quick actions on a card: priority and due date without opening it
        hp = ana.locator('.card', has_text='Draft the hiring plan')
        hp.hover()
        hp.locator('.qbtn').click()
        expect(ana.locator('.cardpop')).to_be_visible()
        shot(ana, '21_quick_actions')
        ana.locator('.cardpop [data-qpri="P1"]').click()
        expect(ana.locator('.card', has_text='Draft the hiring plan').locator('.flag')).to_contain_text('P1')
        ana.locator('.card', has_text='Draft the hiring plan').locator('.qbtn').click()
        ana.locator('.cardpop [data-qdue]').first.click()
        expect(ana.locator('.card', has_text='Draft the hiring plan').locator('.b', has_text='Due')).to_be_visible()
        ana.locator('.card', has_text='Draft the hiring plan').locator('.qbtn').click()
        ana.keyboard.press('Escape')
        expect(ana.locator('.cardpop')).to_be_hidden()

        # table and timeline still render
        for v in ['table', 'timeline', 'focus', 'insights', 'ideas']:
            ana.goto(BASE + ana.url.split('#')[0].replace(BASE, '') + '#' + v)
            ana.wait_for_timeout(300)
        shot(ana, '11_insights', True)

        # board settings from the home page: rename and add an area; Ben's open board follows
        ana.goto(BASE + '/')
        ana.click('[data-bmore]')
        ana.fill('#bn', 'Delivery board')
        ana.click('#aadd')
        ana.keyboard.type('Finance')
        shot(ana, '12_board_settings')
        ana.click('#dok')
        expect(ana.locator('.bcard h3', has_text='Delivery board')).to_be_visible()
        expect(ana.locator('.chip', has_text='Finance')).to_be_visible()
        expect(ben.locator('#bname')).to_have_text('Delivery board', timeout=8000)
        ben.wait_for_function('[...document.querySelectorAll("#fa option")].some(o=>o.textContent==="Finance")', timeout=8000)

        # board connections: create a card intake address, post to it, the card appears live for Ben
        ana.click('[data-bmore]')
        expect(ana.locator('#inew')).to_be_visible()
        ana.click('#inew')
        url = ana.input_value('#iurl')
        shot(ana, '15_connections')
        req = urllib.request.Request(url, data=json.dumps({'title': 'Fwd: Sign the vendor contract p1', 'from': 'ben@example.com'}).encode(), headers={'content-type': 'application/json'}, method='POST')
        assert urllib.request.urlopen(req).status == 201
        expect(ben.locator('.card', has_text='Sign the vendor contract')).to_be_visible(timeout=5000)
        # a webhook for another app: its signing secret is shown once, then the list says "Signed"
        ana.fill('#hurl', 'https://example.com/taskboard-hook')
        ana.click('#hadd')
        expect(ana.locator('#hsurl')).to_have_value(re.compile(r'^whsec_'))
        expect(ana.locator('#conn')).to_contain_text('Signed')
        shot(ana, '24_webhook_secret')
        ana.click('#conn [data-hd]')
        expect(ana.locator('#conn [data-hd]')).to_have_count(0)
        ana.click('[data-close]')
        ana.click('#acct')
        expect(ana.locator('#udg')).to_be_checked()
        ana.click('[data-close]')

        # import a Trello board from the New board dialog
        trello = {'name': 'Launch plan', 'lists': [{'id': 'L1', 'name': 'To Do'}, {'id': 'L2', 'name': 'Doing'}],
                  'labels': [{'id': 'x', 'name': 'Design', 'color': 'purple'}], 'members': [{'id': 'm', 'fullName': 'Ben Mate'}],
                  'cards': [{'id': '5f1a2b3c4d5e6f7a8b9c0d1e', 'name': 'Imported landing page', 'idList': 'L2', 'idLabels': ['x'], 'idMembers': ['m'], 'due': '2026-12-30T09:00:00.000Z'},
                            {'id': '5f1a2b3c4d5e6f7a8b9c0d1f', 'name': 'Imported email copy', 'idList': 'L1'}],
                  'checklists': [], 'actions': []}
        tf = f'{tmp}/trello.json'
        open(tf, 'w').write(json.dumps(trello))
        ana.goto(BASE + '/')
        ana.click('[data-newb]')
        ana.check('[name=tpl][value=import]')
        ana.set_input_files('#impf', tf)
        expect(ana.locator('#impsum')).to_contain_text('Found 2 cards from Trello')
        expect(ana.locator('#bn')).to_have_value('Launch plan')
        shot(ana, '13_import')
        ana.click('#dok')
        imp = ana.locator('.card', has_text='Imported landing page')
        expect(imp).to_be_visible()
        expect(imp.locator('.av')).to_have_text('BM')
        expect(ana.locator('.card', has_text='Imported email copy')).to_be_visible()
        ana.click('#bsw')
        expect(ana.locator('#bswp')).to_contain_text('Delivery board')
        ana.keyboard.press('Escape')

        # Arabic: switch from the board menu, layout flips, user content stays as typed
        ana.goto(BASE + '/')
        ana.click('.bcard:has-text("Delivery board")')
        expect(ana.locator('#bname')).to_have_text('Delivery board')
        ana.fill('#qa', 'مراجعة عقد المورد غدا p2 @me')
        ana.press('#qa', 'Enter')
        expect(ana.locator('.card', has_text='مراجعة عقد المورد')).to_be_visible()
        ana.click('#me')
        ana.select_option('#mlang', 'ar')
        ana.wait_for_function('document.documentElement.dir==="rtl"')
        expect(ana.locator('.tabs a[data-v=board]')).to_have_text('اللوحة')
        expect(ana.locator('#bname')).to_have_text('Delivery board')
        expect(ana.locator('.card', has_text='Chase Legal on the contract')).to_be_visible()
        expect(ana.locator('.card', has_text='مراجعة عقد المورد').locator('.b', has_text='تستحق')).to_be_visible()
        ana.wait_for_timeout(400)
        shot(ana, '16_arabic_board')
        ana.goto(BASE + '/')
        expect(ana.locator('.bcard', has_text='Delivery board')).to_be_visible()
        ana.wait_for_timeout(300)
        shot(ana, '17_arabic_home')
        ana.click('#shealth')
        expect(ana.locator('#dlg')).to_contain_text('حالة الخادم')
        expect(ana.locator('#dlg')).to_contain_text('الرسائل قيد الإرسال')
        ana.click('dialog [data-close]')
        ana.click('#acct')
        # the language changes as soon as it is picked (no Save needed)
        ana.select_option('#ulang', 'en')
        until(ana, 'document.documentElement.dir!=="rtl"', 10)

        # server health, for the person who runs the server (ana made the first account)
        ana.goto(BASE + '/')
        ana.click('#shealth')
        expect(ana.locator('#dlg h2')).to_have_text('Server health')
        expect(ana.locator('#dlg')).to_contain_text('Messages being sent')
        expect(ana.locator('#dlg')).to_contain_text('AI: test answers')
        ana.click('#hagain')
        expect(ana.locator('#dlg')).to_contain_text('Set-up')
        ana.wait_for_timeout(200)
        shot(ana, '23_server_health')
        ana.click('dialog [data-close]')

        # admin page and view-only role
        ana.goto(BASE + '/')
        ana.click('[data-admin]')
        expect(ana.locator('table.log')).to_contain_text('Created an invite link')
        ana.wait_for_timeout(200)
        shot(ana, '18_admin')
        # SCIM: the secret is shown once, and the identity provider can use it
        ana.click('#scmk')
        expect(ana.locator('#scnew')).to_be_visible()
        scim_tok = ana.input_value('#sctok')
        assert scim_tok.startswith('scim_'), scim_tok[:5]
        assert ana.input_value('#scurl') == BASE + '/api/scim/v2'
        req = urllib.request.Request(BASE + '/api/scim/v2/Users', headers={'Authorization': 'Bearer ' + scim_tok})
        assert 'Resources' in json.load(urllib.request.urlopen(req))
        shot(ana, '24_admin_scim')
        ana.click('dialog [data-close]')
        ben_sel = ana.locator('select.rolesel')
        ben_sel.select_option('viewer')
        expect(ana.locator('#toast')).to_contain_text('Role changed')
        ben.reload()
        expect(ben.locator('header .bsw')).to_be_visible()
        ben.wait_for_function('document.documentElement.classList.contains("tb-view")')
        assert not ben.locator('#qa').is_visible()
        shot(ben, '19_viewer_phone')
        ben_sel.select_option('member')
        expect(ana.locator('#toast')).to_contain_text('Role changed')

        # API tokens: made in the account dialog, shown once, work with the API, then removed
        ana.click('#acct')
        expect(ana.locator('#utok')).to_contain_text('No tokens yet.')
        ana.fill('#utn', 'Nightly export')
        ana.check('#utr')
        ana.click('#utmk')
        expect(ana.locator('#utnew')).to_be_visible()
        api_tok = ana.input_value('#utv')
        assert api_tok.startswith('tb_'), api_tok[:3]
        expect(ana.locator('#utok')).to_contain_text('Nightly export')
        def call(method, path, tok):
            req = urllib.request.Request(BASE + path, method=method, data=b'{}' if method != 'GET' else None,
                                         headers={'Authorization': 'Bearer ' + tok, 'content-type': 'application/json'})
            try:
                return urllib.request.urlopen(req).status
            except urllib.error.HTTPError as e:
                return e.code
        assert call('GET', '/api/me', api_tok) == 200
        assert call('POST', '/api/notifications/seen', api_tok) == 403  # this one can only read
        ana.wait_for_timeout(200)
        shot(ana, '25_api_tokens')
        ana.click('#utok [data-tok]')
        expect(ana.locator('#utok [data-tok]')).to_have_text('Click again to remove')
        ana.click('#utok [data-tok]')
        expect(ana.locator('#utok')).not_to_contain_text('Nightly export')
        assert call('GET', '/api/me', api_tok) == 401
        ana.click('dialog [data-close]')

        # signed-out users are sent to sign in
        anon = b.new_context().new_page()
        anon.goto(ana.url.split('#')[0])
        expect(anon.get_by_role('heading', name='Sign in')).to_be_visible()
        b.close()
finally:
    srv.terminate()

real = [e for e in errors if 'fonts.g' not in e and 'ERR_' not in e]
print('console errors:', json.dumps(real, indent=1) if real else 'none')
if real:
    sys.exit('E2E FAILED: console errors')
print('E2E OK')
