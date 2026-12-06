// Runs the script on a trimmed watch-page fixture and checks every place a
// score can show up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fixture, settle } = require('./helpers');

const FULL_TITLE = 'Bees sting City with late Thiago leveller 🐝 | Brentford 1-1 Man City | Premier League Highlights';
const SCORE = /\b\d+-\d+\b/;

let window, doc;
test.before(async () => {
    window = await loadPage({
        url: 'https://www.youtube.com/watch?v=yhukQhrH0Qc',
        body: fixture('watch-page.html'),
        title: `${FULL_TITLE} - YouTube`,
    });
    doc = window.document;
});

const isBlackedOut = el => /brightness\(0\)/.test(el.getAttribute('style') || '');

test('watch page H1 is rewritten', () => {
    assert.equal(doc.querySelector('ytd-watch-metadata #title h1').textContent.trim(), 'Brentford vs Man City');
});

test('watch page H1 keeps YouTube\'s own child element', () => {
    // Replacing it detaches the node YouTube writes to, so the H1 would
    // stay stuck on this title after navigating to another video.
    const inner = doc.querySelector('ytd-watch-metadata #title h1 yt-formatted-string');
    assert.ok(inner, 'yt-formatted-string was removed from the H1');
    assert.equal(inner.textContent, 'Brentford vs Man City');
});

test('H1 follows YouTube to the next video', async () => {
    const inner = doc.querySelector('ytd-watch-metadata #title h1 yt-formatted-string');
    inner.textContent = 'Seagulls go four PL games without goal! | Nottingham Forest 0-0 Brighton | Premier League Highlights';
    await settle();
    assert.equal(doc.querySelector('ytd-watch-metadata #title h1').textContent.trim(), 'Nottingham Forest vs Brighton');
    // Put it back for the other tests.
    inner.textContent = 'Brentford vs Man City';
    await settle();
});

test('Next button: hover preview stripped and button flagged', () => {
    const next = doc.querySelector('.ytp-next-button');
    assert.equal(next.hasAttribute('data-preview'), false);
    assert.equal(next.getAttribute('data-tooltip-text'), 'Nottingham Forest vs Brighton');
    assert.ok(next.classList.contains('blackout-preview'));
});

test('Previous button for an unrelated video is left alone', () => {
    const prev = doc.querySelector('.ytp-prev-button');
    assert.ok(prev.hasAttribute('data-preview'));
    assert.equal(prev.getAttribute('data-tooltip-text'), 'Top 10 goals of 2-0 wins');
    assert.ok(!prev.classList.contains('blackout-preview'));
});

test('Next button is stripped again when the playlist moves on', async () => {
    const next = doc.querySelector('.ytp-next-button');
    next.setAttribute('data-preview', 'https://i1.ytimg.com/vi/nx5jTxjOFgQ/mqdefault.jpg');
    next.setAttribute('data-tooltip-text', 'Calvert-Lewin scores dramatic added-time winner! | Leeds 2-1 Ipswich | Premier League Highlights');
    await settle();
    assert.equal(next.hasAttribute('data-preview'), false);
    assert.equal(next.getAttribute('data-tooltip-text'), 'Leeds vs Ipswich');
});

test('hover card image is blacked out by CSS while a flagged button is hovered', () => {
    const css = [...doc.querySelectorAll('style')].map(s => s.textContent).join('\n');
    assert.match(css, /:has\(\.blackout-preview:hover[^)]*\) \.ytp-tooltip \.ytp-tooltip-bg/);
});

test('playlist panel "Next:" bar is rewritten', () => {
    const bar = doc.querySelector('#next-video-title');
    assert.equal(bar.querySelector('yt-formatted-string').textContent, 'Nottingham Forest vs Brighton');
    assert.equal(bar.querySelector('span').textContent, 'Next:');
});

test('videowall title filled in after the first pass is still rewritten', async () => {
    const title = doc.querySelector('.ytp-modern-videowall-still-info-title');
    title.textContent = 'Calvert-Lewin scores dramatic added-time winner! | Leeds 2-1 Ipswich | Premier League Highlights';
    await settle();
    assert.equal(title.textContent, 'Leeds vs Ipswich');
});

test('tab title is rewritten', () => {
    assert.equal(doc.title, 'Brentford vs Man City - YouTube');
});

test('player title bar is rewritten', () => {
    assert.equal(doc.querySelector('.ytp-title-link').textContent, 'Brentford vs Man City');
});

test('fullscreen overlay title is rewritten', () => {
    assert.equal(doc.querySelector('.ytPlayerOverlayVideoDetailsRendererTitle span').textContent, 'Brentford vs Man City');
});

test('fullscreen overlay title is rewritten again after YouTube re-renders it', async () => {
    doc.querySelector('.ytPlayerOverlayVideoDetailsRendererTitle span').textContent = FULL_TITLE;
    await settle();
    assert.equal(doc.querySelector('.ytPlayerOverlayVideoDetailsRendererTitle span').textContent, 'Brentford vs Man City');
});

test('info card teaser is rewritten', () => {
    assert.equal(doc.querySelector('.ytp-cards-teaser-label').textContent, 'Nottingham Forest vs Brighton');
});

test('videowall tile: image blacked out, title and aria-label rewritten', () => {
    const still = doc.querySelector('.ytp-modern-videowall-still');
    assert.ok(isBlackedOut(still.querySelector('.ytp-modern-videowall-still-image')));
    assert.equal(still.querySelector('.ytp-modern-videowall-still-info-title').textContent, 'Leeds vs Ipswich');
    assert.equal(still.getAttribute('aria-label'), 'Leeds vs Ipswich');
});

test('sidebar PL highlight: thumbnail blacked out, title and tooltips rewritten', () => {
    const lockup = doc.querySelector('.content-id-United31Cov').closest('yt-lockup-view-model');
    assert.ok(isBlackedOut(lockup.querySelector('yt-thumbnail-view-model img')));
    const link = lockup.querySelector('h3 a');
    assert.equal(link.textContent, 'Manchester United vs Coventry');
    assert.equal(link.getAttribute('aria-label'), 'Manchester United vs Coventry');
    assert.equal(lockup.querySelector('h3').getAttribute('title'), 'Manchester United vs Coventry');
});

test('unrelated sidebar video is left alone', () => {
    const lockup = doc.querySelector('.content-id-Unrelated01').closest('yt-lockup-view-model');
    assert.ok(!isBlackedOut(lockup.querySelector('img')));
    assert.equal(lockup.querySelector('h3 a').textContent, 'Top 10 goals of 2-0 wins');
});

test('no score is left in any visible text or tooltip', () => {
    const leaks = [];
    const walker = doc.createTreeWalker(doc.body, window.NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
        const text = walker.currentNode.textContent;
        if (SCORE.test(text) && /premier league/i.test(text)) leaks.push(text.trim());
    }
    doc.querySelectorAll('[title], [aria-label]').forEach(el => {
        for (const attr of ['title', 'aria-label']) {
            const value = el.getAttribute(attr) || '';
            if (SCORE.test(value) && /premier league/i.test(value)) leaks.push(`${attr}: ${value}`);
        }
    });
    assert.deepEqual(leaks, []);
});

test('playlist fetch is parsed and cached', () => {
    const cache = JSON.parse(window.localStorage.getItem('blackout_ids_v1'));
    assert.deepEqual([...cache.ids].sort(), ['Mbaye3x3Vil', 'nx5jTxjOFgQ', 'yhukQhrH0Qc']);
    assert.equal(cache.channelId, 'UCTestSkySportsPL00000aa');
    assert.equal(cache.channelHandle, '@skysportspremierleague');
});

test('blackout CSS targets playlist videos before any script runs', () => {
    const css = [...doc.querySelectorAll('style')].map(s => s.textContent).join('\n');
    assert.match(css, /\.ytp-modern-videowall-still\[href\*="v=nx5jTxjOFgQ"\]/);
    assert.match(css, /yt-lockup-view-model a\[href\*="v=yhukQhrH0Qc"\] img/);
});
