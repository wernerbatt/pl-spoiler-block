// Loads the userscript into a jsdom page built from fixture snippets.
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SCRIPT = fs.readFileSync(path.join(ROOT, 'pl-spoiler-block.user.js'), 'utf8');

function fixture(name) {
    return fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
}

// Let MutationObserver callbacks, the stubbed fetch and short timers run.
const settle = () => new Promise(resolve => setTimeout(resolve, 50));

/**
 * @param {object} opts
 * @param {string} opts.url       page URL (watch pages need ?v=)
 * @param {string} [opts.body]    fixture HTML for <body>
 * @param {string} [opts.title]   initial document.title
 * @param {string} [opts.playlist] text the playlist fetch returns
 */
async function loadPage({ url, body = '', title = 'YouTube', playlist = fixture('playlist-response.txt') }) {
    const dom = new JSDOM(
        `<!DOCTYPE html><html><head><title></title></head><body>${body}</body></html>`,
        { url, runScripts: 'outside-only', pretendToBeVisual: true }
    );
    const { window } = dom;
    window.document.title = title;
    window.fetch = async () => ({ text: async () => playlist });
    window.__PL_SPOILER_TEST__ = true;
    window.eval(SCRIPT);
    await settle();
    return window;
}

module.exports = { loadPage, fixture, settle };
