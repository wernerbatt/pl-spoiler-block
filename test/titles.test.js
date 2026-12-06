// Pure title helpers, checked against real highlight titles.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

let helpers;
test.before(async () => {
    const window = await loadPage({ url: 'https://www.youtube.com/' });
    helpers = window.__PL_SPOILER_TEST__;
});

const REWRITES = [
    ['Bees sting City with late Thiago leveller 🐝 | Brentford 1-1 Man City | Premier League Highlights', 'Brentford vs Man City'],
    ['Seagulls go four PL games without goal! | Nottingham Forest 0-0 Brighton | Premier League Highlights', 'Nottingham Forest vs Brighton'],
    ['Calvert-Lewin scores dramatic added-time winner! | Leeds 2-1 Ipswich | Premier League Highlights', 'Leeds vs Ipswich'],
    ['Mbaye seals STUNNING comeback point! | Aston Villa 3-3 Crystal Palace | Premier League Highlights', 'Aston Villa vs Crystal Palace'],
    // Blurb with a number in it must not win over the score segment.
    ['Man Utd win FIRST PL match since August | Manchester United 3-1 Coventry | Premier League Highlights', 'Manchester United vs Coventry'],
    // Score segment last, no trailing pipe.
    ['Premier League Highlights | Arsenal 2-0 Spurs', 'Arsenal vs Spurs'],
    // Double-digit score.
    ['Rout! | Man City 10-0 Luton | Premier League Highlights', 'Man City vs Luton'],
];

for (const [title, expected] of REWRITES) {
    test(`getRewrittenTitle: ${expected}`, () => {
        assert.equal(helpers.getRewrittenTitle(title), expected);
    });
}

test('getRewrittenTitle returns null for an already rewritten title', () => {
    assert.equal(helpers.getRewrittenTitle('Brentford vs Man City'), null);
});

test('getRewrittenTitle returns null when there is no score', () => {
    assert.equal(helpers.getRewrittenTitle('Premier League Highlights | Matchweek 14 preview'), null);
});

test('isPLHighlight needs both "Premier League" and a score', () => {
    assert.equal(helpers.isPLHighlight(REWRITES[0][0]), true);
    assert.equal(helpers.isPLHighlight('Brentford vs Man City'), false);
    assert.equal(helpers.isPLHighlight('Top 10 goals of 2-0 wins'), false);
    assert.equal(helpers.isPLHighlight('Premier League table explained'), false);
    assert.equal(helpers.isPLHighlight(''), false);
    assert.equal(helpers.isPLHighlight(null), false);
});
