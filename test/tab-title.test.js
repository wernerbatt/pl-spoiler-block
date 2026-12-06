// Tab title enforcement, including videos caught only by their title.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('./helpers');

// A PL highlight from a channel and video the playlist doesn't know about.
const watchPage = title => `
<ytd-watch-metadata>
  <div id="title"><h1>${title}</h1></div>
  <div id="owner"><a href="/@someotherchannel"></a></div>
</ytd-watch-metadata>`;

test('score as the last segment is removed from the tab title', async () => {
    const title = 'Premier League Highlights | Arsenal 2-0 Spurs';
    const window = await loadPage({
        url: 'https://www.youtube.com/watch?v=OtherVideo1',
        body: watchPage(title),
        title: `${title} - YouTube`,
    });
    assert.equal(window.document.title, 'Arsenal vs Spurs - YouTube');
});

test('title-only match stays blocked after its H1 is rewritten', async () => {
    const title = 'Late drama! | Chelsea 2-2 Everton | Premier League Highlights';
    const window = await loadPage({
        url: 'https://www.youtube.com/watch?v=OtherVideo2',
        body: watchPage(title),
        title: `${title} - YouTube`,
    });
    const doc = window.document;
    assert.equal(doc.querySelector('h1').textContent, 'Chelsea vs Everton');

    // YouTube sets the tab title again later (e.g. a notification count).
    doc.title = `(1) ${title} - YouTube`;
    await settle();
    assert.equal(doc.title, 'Chelsea vs Everton - YouTube');
});

test('ordinary watch pages keep their tab title', async () => {
    const window = await loadPage({
        url: 'https://www.youtube.com/watch?v=OtherVideo3',
        body: watchPage('How to bake bread'),
        title: 'How to bake bread - YouTube',
    });
    assert.equal(window.document.title, 'How to bake bread - YouTube');
});
