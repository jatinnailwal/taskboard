"""Checks the sample data from tools/sample.js in a real browser (Playwright, Chromium).
Every card shows in the right column with its details; cards move by drag and drop and from the card itself;
moves are saved, reach teammates live and survive a reload; view-only people can't move anything;
the other views, ideas and files show the sample data too.
Starts its own copy of the sample app in a temporary folder, so it never touches data/sample or your real data.
Run: python test/sample_check.py [--shots DIR]
"""
import os, sys, json, time, tempfile, subprocess, threading, pathlib, re
from playwright.sync_api import sync_playwright, expect

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = sys.argv[sys.argv.index('--shots') + 1] if '--shots' in sys.argv else None
PORT = 3918
BASE = f'http://localhost:{PORT}'
PASSWORD = 'sample-password'

# Start the sample app and wait until the data is in.
env = dict(os.environ, SAMPLE_DIR=tempfile.mkdtemp(), PORT=str(PORT))
srv = subprocess.Popen(['node', '--disable-warning=ExperimentalWarning', 'tools/sample.js'], cwd=ROOT, env=env,
                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8')
log = []
ready = threading.Event()
def drain():
    for line in srv.stdout:
        log.append(line.rstrip())
        if 'Sample data is ready' in line: ready.set()
threading.Thread(target=drain, daemon=True).start()
if not ready.wait(60):
    srv.terminate()
    sys.exit('The sample app did not start:\n' + '\n'.join(log))

results, errors = [], []
def step(name, fn):
    """Run one check and note whether it passed; later checks still run if one fails."""
    try:
        fn(); results.append((True, name, ''))
    except Exception as e:
        results.append((False, name, str(e).split('\n')[0][:300]))

def watch(page, who):
    page.on('console', lambda m: m.type == 'error' and errors.append(f'{who}: {m.text}'))
    page.on('pageerror', lambda e: errors.append(f'{who}: {e}'))

def shot(page, name):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        page.screenshot(path=f'{SHOTS}/{name}.png')

def sign_in(browser, email, ui=False, **ctx):
    c = browser.new_context(viewport={'width': 1440, 'height': 900}, **ctx)
    p = c.new_page(); watch(p, email.split('@')[0])
    if ui:
        p.goto(BASE + '/')
        p.fill('#ae', email); p.fill('#ap', PASSWORD); p.click('#ago')
    else:
        assert p.request.post(BASE + '/api/auth/login', data={'email': email, 'password': PASSWORD}).ok
    return p

def docs(page, board):
    return page.request.get(f'{BASE}/api/boards/{board}/docs').json()

def card_status(page, board, cid):
    return next(c['data']['status'] for c in docs(page, board)['cards'] if c['id'] == cid)

COUNT_JS = """k=>{const s=document.querySelector(`.col[data-col="${k}"]`);if(!s)return -1;
  if(s.classList.contains('min')){const m=s.textContent.match(/·\\s*(\\d+)/);return m?+m[1]:-1}
  return s.querySelectorAll('.card').length}"""
def counts(page, keys):
    return {k: page.evaluate(COUNT_JS, k) for k in keys}

def in_col(page, col, cid):
    return page.locator(f'.col[data-col="{col}"] .card[data-id="{cid}"]')

# the board shows 4 columns; Done also holds dropped cards
STATUSES = ['todo', 'doing', 'waiting', 'done']
COL_OF = {'dropped': 'done'}
TEAM_START = {'todo': 8, 'doing': 4, 'waiting': 2, 'done': 3}
WEB_START = {'todo': 3, 'doing': 1, 'waiting': 1, 'done': 1}

try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch()

        # ---------- sign in and the home page ----------
        sam = sign_in(browser, 'sam@example.com', ui=True)
        def home():
            expect(sam.get_by_role('heading', name='Data & Analytics')).to_be_visible()
            expect(sam.locator('.bcard h3', has_text='Team board')).to_be_visible()
            expect(sam.locator('.bcard h3', has_text='Website launch')).to_be_visible()
            expect(sam.locator('.people h3')).to_have_text('People · 4')
            shot(sam, '01_home')
        step('Sam signs in on the sign-in page; home shows both boards and 4 people', home)
        boards = {b['name']: b['id'] for b in sam.request.get(BASE + '/api/me').json()['workspaces'][0]['boards']}
        TEAM, WEB = boards['Team board'], boards['Website launch']

        # ---------- the board shows the data ----------
        sam.goto(f'{BASE}/b/{TEAM}')
        sam.wait_for_selector('.card')
        def team_counts():
            got = counts(sam, STATUSES)
            assert got == TEAM_START, f'cards per column {got}, expected {TEAM_START}'
            api = {k: sum(1 for c in docs(sam, TEAM)['cards'] if COL_OF.get(c['data']['status'], c['data']['status']) == k) for k in STATUSES}
            assert got == api, f'screen {got} does not match saved data {api}'
            shot(sam, '02_team_board')
        step('Team board: 17 cards, each in its column, matching the saved data', team_counts)

        def details():
            d = sam.locator('.card[data-id="dashboard"]')
            expect(d.locator('.flag')).to_contain_text('P1')
            expect(d.locator('.av')).to_have_text('ST')
            expect(d.locator('.b', has_text='1/3 steps')).to_be_visible()
            expect(d.locator('.b[title="2 files"]')).to_have_text('2')  # paperclip with 2 files
            expect(d).to_contain_text('Validate the bookings join with finance')
            expect(sam.locator('.card[data-id="invoices"]')).to_have_class(re.compile(r'\blate\b'))
            expect(sam.locator('.card[data-id="invoices"] .b', has_text='Overdue 3d')).to_be_visible()
            k = sam.locator('.card[data-id="kpi-pack"]')
            expect(k).to_have_class(re.compile(r'\bp0\b'))
            expect(k.locator('.b', has_text='Monthly')).to_be_visible()
            expect(sam.locator('.card[data-id="contract"] .b', has_text='Waiting on Legal')).to_be_visible()
            expect(sam.locator('.card[data-id="data-quality"] .b', has_text='d idle')).to_be_visible()
            e = sam.locator('.card[data-id="epic-analytics"]')
            expect(e.locator('.etag')).to_have_text('Epic')
            expect(e.locator('.eprog')).to_contain_text('0 of 3 done')
            expect(sam.locator('.card[data-id="churn"] .par')).to_have_text('Self-serve analytics for sales')
            mail = sam.locator('.col[data-col="todo"] .card', has_text='Renew the office lease')
            # a To do card with no owner and no priority is tagged "To sort"; one with an owner isn't
            expect(sam.locator('.card[data-id="data-quality"] .ts')).to_have_text('To sort')
            expect(sam.locator('.card[data-id="licences"] .ts')).to_have_count(0)
            # a paused card (Waiting, nobody to wait on) says "On hold"
            expect(sam.locator('.col[data-col="waiting"] .card[data-id="offsite"] .b', has_text='On hold')).to_be_visible()
            expect(mail.locator('.av')).to_have_text('OA')
            expect(mail.locator('.flag')).to_contain_text('P2')
            # the limit counts each person's cards: only Omar (2 in progress) is over 1 each, Sam isn't yet
            expect(sam.locator('#wip')).to_have_text('Over the in-progress limit of 1 each: Omar Ali (2).')
        step('Card details show: owner, priority, steps, files, overdue, repeat, waiting, idle, epic, emailed card', details)

        sara = sign_in(browser, 'sara@example.com')
        sara.goto(f'{BASE}/b/{TEAM}'); sara.wait_for_selector('.card')
        omar = sign_in(browser, 'omar@example.com')
        omar.goto(f'{BASE}/b/{TEAM}'); omar.wait_for_selector('.card')

        # ---------- moving cards ----------
        def drag_move():
            in_col(sam, 'todo', 'hiring').drag_to(sam.locator('.col[data-col="doing"] .list'))
            expect(sam.locator('#mo')).to_be_visible()
            shot(sam, '03_move_dialog')
            sam.fill('#mc', 'Starting the hiring plan this week')
            sam.click('#mo')
            expect(in_col(sam, 'doing', 'hiring')).to_be_visible()
            expect(in_col(sam, 'todo', 'hiring')).to_have_count(0)
            expect(sam.locator('#wip')).to_contain_text('You have 2 cards in progress against the limit of 1 each')
            expect(sam.locator('#wip')).to_contain_text('Also over: Omar')
            for _ in range(20):
                if card_status(sam, TEAM, 'hiring') == 'doing': break
                time.sleep(0.2)
            assert card_status(sam, TEAM, 'hiring') == 'doing', 'the move was not saved'
            moved = [m['data'] for m in docs(sam, TEAM)['moves'] if m['data'].get('card') == 'hiring' and m['data'].get('kind') == 'move']
            assert moved and moved[-1]['from'] == 'todo' and moved[-1]['to'] == 'doing' and 'hiring plan' in moved[-1]['comment'], f'history entry: {moved}'
            shot(sam, '04_after_drag')
        step('Drag "Hiring plan" from To do to In progress: moves, is saved with history, warns about the limit', drag_move)

        step('Sara sees that move live, without reloading',
             lambda: expect(in_col(sara, 'doing', 'hiring')).to_be_visible(timeout=5000))

        def survives_reload():
            sam.reload(); sam.wait_for_selector('.card')
            expect(in_col(sam, 'doing', 'hiring')).to_be_visible()
        step('The move is still there after a reload', survives_reload)

        def cancel():
            in_col(sam, 'todo', 'data-quality').drag_to(sam.locator('.col[data-col="waiting"] .list'))
            expect(sam.locator('#mx')).to_be_visible()
            sam.click('#mx')
            expect(in_col(sam, 'todo', 'data-quality')).to_be_visible()
            time.sleep(0.5)
            assert card_status(sam, TEAM, 'data-quality') == 'todo', 'cancelled move was saved'
        step('Cancelling a move leaves the card where it was', cancel)

        def waiting_move():
            in_col(omar, 'doing', 'budget').drag_to(omar.locator('.col[data-col="waiting"] .list'))
            expect(omar.locator('#mw')).to_be_visible()
            omar.fill('#mw', 'Finance')
            omar.fill('#mc', 'Waiting for department numbers')
            omar.click('#mo')
            expect(in_col(omar, 'waiting', 'budget').locator('.b', has_text='Waiting on Finance')).to_be_visible()
            expect(in_col(sam, 'waiting', 'budget').locator('.b', has_text='Waiting on Finance')).to_be_visible(timeout=5000)
        step('Omar (can edit) drags "Budget 2027" to Waiting, on Finance; Sam sees it live', waiting_move)

        def bell():
            expect(omar.locator('#bcount')).to_be_visible()
            omar.click('#bell')
            item = omar.locator('#bellp [data-nc="churn"]')
            expect(item).to_contain_text('Sara Khan mentioned you on “Customer churn deep dive”')
            expect(omar.locator('#bcount')).to_be_hidden()
            item.click()
            expect(omar.locator('#dwp')).to_contain_text('the retention export is in the shared folder')
            expect(omar.locator('#dwp .mention')).to_have_text('@Omar')
            shot(omar, '04b_bell_mention')
            omar.keyboard.press('Escape')
        step("Omar's bell shows Sara's @mention and opens that card", bell)

        def drawer_move():
            sara.locator('.card[data-id="contract"]').click()
            sara.select_option('#f-status', 'done')
            sara.fill('#f-com', 'Legal approved the contract')
            sara.locator('.dwp button', has_text='Save').first.click()
            expect(in_col(sara, 'done', 'contract')).to_be_visible()
            expect(in_col(sam, 'done', 'contract')).to_be_visible(timeout=5000)
            expect(in_col(sam, 'done', 'contract').locator('.b', has_text='Waiting on')).to_have_count(0)
        step('Sara completes "Supplier contract review" from the card itself; Sam sees it in Done', drawer_move)

        def history():
            sam.locator('.card[data-id="hiring"]').click()
            expect(sam.locator('#dwp')).to_contain_text('Starting the hiring plan this week')
            expect(sam.locator('#dwp')).to_contain_text('To do → In progress')
            shot(sam, '05_card_history')
            sam.keyboard.press('Escape')
        step('The card shows the move and its comment in its history', history)

        def end_counts():
            want = dict(TEAM_START, todo=7, doing=4, waiting=2, done=4)  # hiring in, budget out, contract out, budget in
            for who in (sam, sara, omar):
                got = counts(who, STATUSES)
                assert got == want, f'{got} expected {want}'
        step('After the moves, all three people see the same columns', end_counts)

        # ---------- view-only ----------
        priya = sign_in(browser, 'priya@example.com')
        def viewer():
            priya.goto(f'{BASE}/b/{TEAM}'); priya.wait_for_selector('.card')
            priya.wait_for_function('document.documentElement.classList.contains("tb-view")')
            assert counts(priya, STATUSES) == counts(sam, STATUSES)
            expect(priya.locator('.card[data-id="hiring"]')).to_have_attribute('draggable', 'false')
            assert not priya.locator('#qa').is_visible(), 'quick add is showing'
            in_col(priya, 'doing', 'hiring').drag_to(priya.locator('.col[data-col="done"] .list'))
            expect(priya.locator('#mo')).to_have_count(0)
            r = priya.request.patch(f'{BASE}/api/boards/{TEAM}/docs/cards/hiring', data={'status': 'done'})
            assert r.status == 403, f'the server allowed a view-only change ({r.status})'
            assert card_status(sam, TEAM, 'hiring') == 'doing'
            shot(priya, '06_view_only')
        step('Priya (view only) sees the same board but cannot move cards, on screen or through the server', viewer)

        # ---------- other views ----------
        def table():
            sam.goto(f'{BASE}/b/{TEAM}#table'); sam.wait_for_selector('#tbl tr[data-id]')
            open_cards = sum(1 for c in docs(sam, TEAM)['cards'] if c['data']['status'] not in ('done', 'dropped'))
            expect(sam.locator('#tbl tr[data-id]')).to_have_count(open_cards)
            expect(sam.locator('#tbl tr[data-id="hiring"] select[data-tf="status"]')).to_have_value('doing')
            shot(sam, '07_table')
        step('Table view lists every open card with its current column', table)

        def timeline():
            sam.goto(f'{BASE}/b/{TEAM}#timeline'); sam.wait_for_timeout(400)
            expect(sam.locator('#tl')).to_contain_text('Q1 revenue dashboard refresh')
            shot(sam, '08_timeline')
        step('Timeline view shows dated cards', timeline)

        def ideas():
            sam.goto(f'{BASE}/b/{TEAM}#ideas'); sam.wait_for_timeout(300)
            sam.click('[data-if="all"]')
            expect(sam.locator('#wall .idea')).to_have_count(2)
            expect(sam.locator('#wall canvas.th')).to_have_count(1)
            expect(sam.locator('#wall .idea', has_text='Churn early-warning score')).to_contain_text('Customer churn deep dive')
            shot(sam, '09_ideas')
        step('Ideas wall shows both ideas, the sketch, and the task made from one', ideas)

        def focus_insights():
            for v, sel in (('focus', '#fc'), ('insights', '#ins h2')):
                sam.goto(f'{BASE}/b/{TEAM}#{v}'); sam.wait_for_timeout(300)
                expect(sam.locator(sel).first).to_be_visible()
            shot(sam, '10_insights')
        step('Focus and Insights views open', focus_insights)

        def files():
            sam.goto(f'{BASE}/b/{TEAM}'); sam.wait_for_selector('.card')
            sam.locator('.card[data-id="dashboard"]').click()
            expect(sam.locator('#fl li')).to_have_count(2)
            expect(sam.locator('#fl .fth img')).to_be_visible()
            href = sam.locator('#fl a[download]', has_text='Margin by channel').get_attribute('href')
            assert sam.request.get(BASE + href).body().startswith(b'%PDF'), 'the PDF did not download'
            shot(sam, '11_files')
            sam.keyboard.press('Escape')
        step('Files on a card: both listed, the picture previews, the PDF downloads', files)

        def website():
            sam.goto(f'{BASE}/b/{WEB}'); sam.wait_for_selector('.card')
            got = counts(sam, STATUSES)
            assert got == WEB_START, f'{got} expected {WEB_START}'
            names = sam.eval_on_selector_all('#fa option', 'os=>os.map(o=>o.textContent)')
            assert all(a in names for a in ('Design', 'Build', 'Content', 'Launch')), names
            expect(sam.locator('.card[data-id="tags"] .b', has_text='Waiting on Marketing')).to_be_visible()
            shot(sam, '12_website_board')
        step('Website launch board: its 6 cards and its own areas', website)

        browser.close()
finally:
    srv.terminate()

real = [e for e in errors if 'fonts.g' not in e and 'ERR_' not in e]
step('No errors in the browser console', lambda: (_ for _ in ()).throw(AssertionError(json.dumps(real))) if real else None)
for ok, name, why in results:
    print(('PASS  ' if ok else 'FAIL  ') + name + ('' if ok else f'\n      {why}'))
failed = sum(1 for r in results if not r[0])
print(f'\n{len(results) - failed} of {len(results)} checks passed.')
sys.exit(1 if failed else 0)
