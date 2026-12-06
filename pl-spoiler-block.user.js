// ==UserScript==
// @name         YouTube Playlist Blackout
// @namespace    http://tampermonkey.net/
// @version      1.27
// @description  Blacks out thumbnails of videos from a specific playlist everywhere on YouTube and hides spoiler information.
// @author       Antigravity
// @match        https://www.youtube.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @grant        none
// @updateURL    https://raw.githubusercontent.com/wernerbatt/pl-spoiler-block/main/pl-spoiler-block.user.js
// @downloadURL  https://raw.githubusercontent.com/wernerbatt/pl-spoiler-block/main/pl-spoiler-block.user.js
// ==/UserScript==

(function () {
    'use strict';

    const PLAYLIST_ID = 'PLISuFiQTdKDWLIeau9w3aVwtiFsKwarBe';
    const blockedVideoIds = new Set();
    let blockedChannelId = null;
    let blockedChannelHandle = null;
    let isFetching = false;

    // ---------------------------------------------------------------------
    // CSS injection: black out videowall cards instantly as YouTube renders
    // them, before any script callback has a chance to run.
    // We key rules on [href*="v=ID"] so they apply the moment the element
    // is inserted into the DOM — no MutationObserver delay.
    // ---------------------------------------------------------------------
    const blackoutStyle = document.createElement('style');
    document.head.appendChild(blackoutStyle);

    // Static rules. The player's hover card for Next / Previous shows the
    // target video's thumbnail; black it out while a flagged button is
    // hovered or focused (the flag is set by processThumbnails).
    const staticStyle = document.createElement('style');
    staticStyle.textContent = `
.html5-video-player:has(.blackout-preview:hover, .blackout-preview:focus-visible) .ytp-tooltip .ytp-tooltip-bg {
    filter: brightness(0) !important;
    background-color: black !important;
}`;
    document.head.appendChild(staticStyle);

    // Cache video IDs in localStorage so CSS can be injected immediately
    // on the next page load without waiting for the playlist fetch.
    const CACHE_KEY = 'blackout_ids_v1';
    const CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours

    function loadFromCache() {
        try {
            const raw = localStorage.getItem(CACHE_KEY);
            if (!raw) return;
            const { ids, channelId, channelHandle, ts } = JSON.parse(raw);
            if (Date.now() - ts > CACHE_MAX_AGE_MS) return;
            ids.forEach(id => blockedVideoIds.add(id));
            if (channelId) blockedChannelId = channelId;
            if (channelHandle) blockedChannelHandle = channelHandle;
            updateBlockedCSS();
            console.log(`[Blackout] Loaded ${ids.length} IDs + channel info from cache — CSS injected instantly`);
            // Channel info lets isBlockedChannel() match immediately (e.g. the
            // playlist header) instead of waiting for fetchBlockedVideos().
            if (blockedChannelId || blockedChannelHandle) processThumbnails();
        } catch (e) { /* ignore corrupt cache */ }
    }

    function saveToCache() {
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify({
                ids: Array.from(blockedVideoIds),
                channelId: blockedChannelId,
                channelHandle: blockedChannelHandle,
                ts: Date.now(),
            }));
        } catch (e) { /* ignore quota errors */ }
    }

    function updateBlockedCSS() {
        if (blockedVideoIds.size === 0) return;
        const ids = Array.from(blockedVideoIds);
        // Only black out the thumbnail image, not the whole card —
        // the title text is rewritten separately by processThumbnails.
        const imageSelectors = ids.flatMap(id => [
            // Videowall (classic + modern)
            `.ytp-videowall-still[href*="v=${id}"] .ytp-videowall-still-image`,
            `.ytp-modern-videowall-still[href*="v=${id}"] .ytp-modern-videowall-still-image`,
            // Sidebar lockup thumbnails
            `yt-lockup-view-model a[href*="v=${id}"] img`,
            // Playlist header hero image — it's the first video's thumbnail,
            // rendered as an <img src="…/vi/ID/…"> with no href to key on.
            `yt-page-header-renderer img[src*="/vi/${id}/"]`,
            `yt-content-preview-image-view-model img[src*="/vi/${id}/"]`,
            `ytd-playlist-header-renderer img[src*="/vi/${id}/"]`,
        ]).join(',\n');
        blackoutStyle.textContent = `
${imageSelectors} {
    filter: brightness(0) !important;
    background-color: black !important;
}`;
        console.log(`[Blackout] Injected CSS for ${ids.length} video IDs`);
    }

    // ---------------------------------------------------------------------
    // Fetch the playlist page and extract all video IDs that belong to it.
    // ---------------------------------------------------------------------
    async function fetchBlockedVideos() {
        if (isFetching) return;
        isFetching = true;
        console.log('[Blackout] Fetching playlist data...');
        try {
            const response = await fetch(`https://www.youtube.com/playlist?list=${PLAYLIST_ID}`);
            const text = await response.text();

            // Extract channel ID and handle
            const channelIdMatch = text.match(/"channelId":"([^"]+)"/);
            if (channelIdMatch) {
                blockedChannelId = channelIdMatch[1];
                console.log(`[Blackout] Found channel ID: ${blockedChannelId}`);
            }

            // Look for the canonicalBaseUrl tied to the browseId we just found —
            // YouTube no longer always emits "ownerBadges" near it, so anchor
            // on the channel ID instead. Falls back to the first @handle on
            // the page (old behavior) if that targeted match comes up empty.
            let channelHandleMatch = null;
            if (blockedChannelId) {
                channelHandleMatch = text.match(new RegExp(`"browseId":"${blockedChannelId}","canonicalBaseUrl":"\\/(@[^"]+)"`));
            }
            if (!channelHandleMatch) {
                channelHandleMatch = text.match(/"canonicalBaseUrl":"\/(@[^"]+)"/);
            }
            if (channelHandleMatch) {
                blockedChannelHandle = channelHandleMatch[1];
                console.log(`[Blackout] Found channel handle: ${blockedChannelHandle}`);
            }

            // Extract video IDs
            const regex = /"videoId":"([a-zA-Z0-9_-]{11})"/g;
            let match;
            while ((match = regex.exec(text)) !== null) {
                blockedVideoIds.add(match[1]);
            }
            console.log(`[Blackout] Loaded ${blockedVideoIds.size} unique video IDs to block.`);

            // Inject CSS and persist for instant load next time.
            updateBlockedCSS();
            saveToCache();

            // Process immediately to catch any elements already on the page
            processThumbnails();

            // Single retry to catch elements that loaded during the fetch
            setTimeout(processThumbnails, 500);
        } catch (e) {
            console.error('[Blackout] Error fetching playlist:', e);
        } finally {
            isFetching = false;
        }
    }

    // ---------------------------------------------------------------------
    // Helper: Check if a title looks like a PL match highlights video
    // (catches highlights from any channel, not just the blocked one)
    // ---------------------------------------------------------------------
    function isPLHighlight(title) {
        if (!title) return false;
        return /premier league/i.test(title) && /\b\d+-\d+\b/.test(title);
    }

    // ---------------------------------------------------------------------
    // Helper: Check if element belongs to blocked channel
    // ---------------------------------------------------------------------
    function isBlockedChannel(element) {
        if (!blockedChannelId && !blockedChannelHandle) return false;

        // Look for channel links in the element
        const channelLinks = element.querySelectorAll('a[href*="/channel/"], a[href*="/@"]');
        for (const link of channelLinks) {
            const href = link.getAttribute('href');
            if (!href) continue;

            // Check channel ID
            if (blockedChannelId && href.includes(`/channel/${blockedChannelId}`)) {
                return true;
            }

            // Check channel handle
            if (blockedChannelHandle && href.includes(blockedChannelHandle)) {
                return true;
            }
        }

        return false;
    }

    // ---------------------------------------------------------------------
    // Helper: Rewrite title text (removes scores)
    // ---------------------------------------------------------------------
    function getRewrittenTitle(originalTitle) {
        const parts = originalTitle.split('|');
        const candidates = [];

        for (const part of parts) {
            const p = part.trim();
            const match = p.match(/^(.+?) ([0-9]+-[0-9]+) (.+?)$/);
            if (match) {
                candidates.push({ teamA: match[1].trim(), teamB: match[3].trim() });
            }
        }

        if (candidates.length === 0) return null;

        // Prefer the candidate with the shortest combined team names —
        // the actual score segment (e.g. "Brentford 2-2 Wolves") is more
        // concise than editorial blurbs that happen to contain numbers.
        candidates.sort((a, b) =>
            (a.teamA.length + a.teamB.length) - (b.teamA.length + b.teamB.length)
        );

        return `${candidates[0].teamA} vs ${candidates[0].teamB}`;
    }

    // ---------------------------------------------------------------------
    // Helpers: black out an image, despoil a title
    // ---------------------------------------------------------------------
    function blackout(el) {
        if (!el) return;
        el.style.filter = 'brightness(0)';
        el.style.backgroundColor = 'black';
    }

    // Replace a scored title in el's text (or in one of its attributes) with
    // "Team A vs Team B". Safe to repeat: a rewritten title has no score, so
    // getRewrittenTitle returns null and nothing changes. That matters
    // because YouTube re-renders many of these elements.
    //
    // Text is changed in place in the element's own text node where there is
    // exactly one. Setting textContent would replace YouTube's child elements
    // (e.g. the H1's <yt-formatted-string>); YouTube keeps writing to the
    // detached child and the title stays stuck on an old video.
    function despoil(el, attr) {
        if (!el) return null;
        const current = attr ? el.getAttribute(attr) : el.textContent.trim();
        if (!current) return null;
        const newTitle = getRewrittenTitle(current);
        if (!newTitle) return null;
        if (attr) {
            el.setAttribute(attr, newTitle);
            return newTitle;
        }
        const textNodes = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            if (walker.currentNode.data.trim()) textNodes.push(walker.currentNode);
        }
        if (textNodes.length === 1) textNodes[0].data = newTitle;
        else el.textContent = newTitle;
        return newTitle;
    }

    // Is the video playing on this watch page one we hide spoilers for?
    // A video caught only by its title is remembered by ID: once its H1 is
    // rewritten the title no longer looks like a PL highlight.
    let titleBlockedVideoId = null;
    function isBlockedWatchPage() {
        const videoIdMatch = window.location.href.match(/[?&]v=([^&]+)/);
        if (!videoIdMatch) return false;
        const videoId = videoIdMatch[1];
        if (blockedVideoIds.has(videoId) || videoId === titleBlockedVideoId) return true;

        const watchMetadata = document.querySelector('ytd-watch-metadata');
        if (watchMetadata && isBlockedChannel(watchMetadata)) return true;

        const watchTitleEl = document.querySelector('ytd-watch-metadata #title h1');
        if (watchTitleEl && isPLHighlight(watchTitleEl.textContent.trim())) {
            titleBlockedVideoId = videoId;
            return true;
        }
        return false;
    }

    // ---------------------------------------------------------------------
    // Apply blackout styling and title rewriting to thumbnails.
    // ---------------------------------------------------------------------
    function processThumbnails() {
        // Only skip if we have no channel info AND no video IDs
        if (blockedVideoIds.size === 0 && !blockedChannelId && !blockedChannelHandle) return;

        const onBlockedWatchPage = isBlockedWatchPage();

        // -------------------------------------------------------------
        // 1️⃣  Standard Video Links (Home, Search, Playlist)
        // -------------------------------------------------------------
        const links = document.querySelectorAll(`a#thumbnail, a.ytd-thumbnail, a[href*="${PLAYLIST_ID}"]`);
        links.forEach(link => {
            if (link.dataset.blackoutProcessed) return;
            const href = link.getAttribute('href');
            if (!href) return;

            // Skip wc-endpoint wrapper links (playlist panel)
            if (link.id === 'wc-endpoint') return;

            // Only thumbnail links, not text links like #video-title
            const isThumbnail = link.id === 'thumbnail' ||
                link.classList.contains('ytd-thumbnail') ||
                link.querySelector('img') !== null ||
                link.querySelector('.yt-core-image') !== null;
            if (!isThumbnail) return;

            let videoId = null;
            const vMatch = href.match(/[?&]v=([^&]+)/);
            if (vMatch) {
                videoId = vMatch[1];
            } else {
                const shortsMatch = href.match(/\/shorts\/([^/?]+)/);
                if (shortsMatch) videoId = shortsMatch[1];
            }

            const container = link.closest('ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-playlist-video-renderer, ytd-compact-video-renderer');
            const titleEl = container ? container.querySelector('#video-title') : null;
            const titleText = titleEl ? titleEl.textContent.trim() : '';

            const listMatch = href.match(/[?&]list=([^&]+)/);
            const shouldBlock = (videoId && blockedVideoIds.has(videoId)) ||
                                (container && isBlockedChannel(container)) ||
                                isPLHighlight(titleText) ||
                                (listMatch && listMatch[1] === PLAYLIST_ID);
            if (!shouldBlock) return;

            blackout(link);
            link.querySelectorAll('.ytThumbnailHoverOverlayViewModelScrim, .ytThumbnailHoverOverlayScrim, .ytThumbnailHoverViewModelScrim')
                .forEach(o => o.style.display = 'none');
            link.dataset.blackoutProcessed = 'true';
            console.log(`[Blackout] Blacked out video: ${videoId || 'playlist'}`);

            if (despoil(titleEl)) titleEl.title = titleEl.textContent;
        });

        // -------------------------------------------------------------
        // 2️⃣  Suggested Videos (yt-lockup-view-model)
        // -------------------------------------------------------------
        document.querySelectorAll('yt-lockup-view-model').forEach(lockup => {
            const link = lockup.querySelector('a[href*="/watch?v="]');
            if (!link) return;
            const vMatch = link.getAttribute('href').match(/[?&]v=([^&]+)/);
            if (!vMatch) return;

            const videoId = vMatch[1];
            // h3 a is the rendered title link in the current YouTube lockup DOM
            const titleEl = lockup.querySelector('h3 a, .yt-lockup-metadata-view-model__title span');
            const titleText = titleEl ? titleEl.textContent.trim() : '';

            const shouldBlock = blockedVideoIds.has(videoId) ||
                                isBlockedChannel(lockup) ||
                                isPLHighlight(titleText);
            if (!shouldBlock) return;

            if (!lockup.dataset.blackoutProcessed) {
                blackout(lockup.querySelector('yt-thumbnail-view-model img, .yt-lockup-view-model__content-image'));
                lockup.dataset.blackoutProcessed = 'true';
                console.log(`[Blackout] Processed suggested video: ${videoId}`);
            }
            // Every pass — YouTube may re-render the title after the first.
            despoil(titleEl);
        });

        // -------------------------------------------------------------
        // 3️⃣  Playlist Header
        // -------------------------------------------------------------
        const headerContainers = [
            document.querySelector('ytd-playlist-header-renderer'),
            document.querySelector('yt-page-header-renderer'),
        ].filter(Boolean);
        const shouldBlockHeader = window.location.href.includes(PLAYLIST_ID) ||
                                  headerContainers.some(isBlockedChannel);
        if (shouldBlockHeader) {
            document.querySelectorAll(
                'ytd-playlist-header-renderer img,' +
                'ytd-hero-playlist-thumbnail-renderer img,' +
                'yt-content-preview-image-view-model img,' +
                'yt-page-header-renderer cinematic-container-view-model img'
            ).forEach(blackout);
        }

        // -------------------------------------------------------------
        // 4️⃣  YouTube End Screen Cards (Info Cards/Playlist Cards)
        // -------------------------------------------------------------
        document.querySelectorAll('.ytp-ce-playlist, .ytp-ce-video').forEach(card => {
            if (card.dataset.blackoutProcessed) return;
            const link = card.querySelector('a');
            if (!link) return;
            const href = link.getAttribute('href') || '';
            const vMatch = href.match(/[?&]v=([^&]+)/);
            const titleEl = card.querySelector('.ytp-ce-video-title, .ytp-ce-playlist-title');

            // Playlist teaser cards (.ytp-ce-playlist) show the playlist name,
            // not a per-video title, so they never match isPLHighlight —
            // fall back to: is the video currently playing itself blocked?
            // These cards only ever surface "more from this playlist", so
            // that's a safe signal even without a channel link inside the card.
            const shouldBlackout = href.includes(PLAYLIST_ID) ||
                                   (vMatch && blockedVideoIds.has(vMatch[1])) ||
                                   (titleEl && isPLHighlight(titleEl.textContent.trim())) ||
                                   onBlockedWatchPage;
            if (!shouldBlackout) return;

            blackout(card.querySelector('.ytp-ce-covering-image'));
            card.dataset.blackoutProcessed = 'true';
            console.log('[Blackout] Blacked out end screen card');
        });

        // -------------------------------------------------------------
        // 5️⃣  Video Wall Suggestions (Suggested Videos Overlay)
        // -------------------------------------------------------------
        // No processed-flag skip: YouTube fills in and reuses these tiles,
        // and despoil/blackout are cheap and safe to repeat.
        document.querySelectorAll('.ytp-videowall-still, .ytp-modern-videowall-still').forEach(still => {
            const vMatch = (still.getAttribute('href') || '').match(/[?&]v=([^&]+)/);
            if (!vMatch) return;

            const titleEl = still.querySelector('.ytp-videowall-still-info-title, .ytp-modern-videowall-still-info-title');
            const titleText = titleEl ? titleEl.textContent.trim() : '';

            const shouldBlock = blockedVideoIds.has(vMatch[1]) ||
                                isBlockedChannel(still) ||
                                isPLHighlight(titleText);
            if (!shouldBlock) return;

            blackout(still.querySelector('img, .ytp-videowall-still-image, .ytp-modern-videowall-still-image'));
            despoil(titleEl);
        });

        // -------------------------------------------------------------
        // 6️⃣  Search Knowledge Panel (Universal Watch Card)
        // -------------------------------------------------------------
        document.querySelectorAll('ytd-universal-watch-card-renderer').forEach(card => {
            if (card.dataset.blackoutProcessed) return;

            const hasBlockedVideo = [...card.querySelectorAll('a[href*="watch"]')].some(link => {
                const vMatch = (link.getAttribute('href') || '').match(/[?&]v=([^&]+)/);
                return vMatch && blockedVideoIds.has(vMatch[1]);
            });
            const heroTitleEl = card.querySelector('ytd-watch-card-hero-video-renderer yt-formatted-string');
            const heroTitleText = heroTitleEl ? heroTitleEl.textContent.trim() : '';

            if (!hasBlockedVideo && !isBlockedChannel(card) && !isPLHighlight(heroTitleText)) return;

            blackout(card.querySelector('ytd-watch-card-hero-video-renderer img, ytd-single-hero-image-renderer img'));
            despoil(heroTitleEl);
            card.querySelectorAll('ytd-watch-card-compact-video-renderer').forEach(v => {
                blackout(v.querySelector('a#thumbnail'));
                despoil(v.querySelector('yt-formatted-string.title'));
            });
            card.dataset.blackoutProcessed = 'true';
        });

        // -------------------------------------------------------------
        // 7️⃣  Playlist Panel Videos (Right Side Panel)
        // -------------------------------------------------------------
        document.querySelectorAll('ytd-playlist-panel-video-renderer').forEach(video => {
            const wcEndpoint = video.querySelector('a#wc-endpoint');
            const href = wcEndpoint && wcEndpoint.getAttribute('href');
            if (!href) return;
            const vMatch = href.match(/[?&]v=([^&]+)/);

            const titleEl = video.querySelector('#video-title');
            const titleText = titleEl ? titleEl.textContent.trim() : '';

            const shouldBlock = (vMatch && blockedVideoIds.has(vMatch[1])) ||
                                isBlockedChannel(video) ||
                                isPLHighlight(titleText);
            if (!shouldBlock) return;

            blackout(video.querySelector('a#thumbnail'));
            if (despoil(titleEl) && titleEl.hasAttribute('title')) {
                titleEl.setAttribute('title', titleEl.textContent);
            }
            // title/aria-label attributes are also covered by section 🔟,
            // but only when they say "Premier League".
            despoil(titleEl, 'aria-label');
        });

        // -------------------------------------------------------------
        // 8️⃣  Watch Page: H1, in-player titles, tab title
        // -------------------------------------------------------------
        if (onBlockedWatchPage) {
            const watchTitleEl = document.querySelector('ytd-watch-metadata #title h1');
            if (despoil(watchTitleEl)) watchTitleEl.title = watchTitleEl.textContent;

            // Classic player title bar, fullscreen overlay title, and the
            // title repeated at the top of the expanded description
            document.querySelectorAll(
                '.ytp-title-text a.ytp-title-link,' +
                '.ytPlayerOverlayVideoDetailsRendererTitle span,' +
                '.ytVideoTitleHeaderViewModelTitle span'
            ).forEach(el => despoil(el));
        }

        // Playlist panel "Next: <title>" bar under the player
        document.querySelectorAll('#next-video-title').forEach(el => {
            if (isPLHighlight(el.textContent)) despoil(el.querySelector('yt-formatted-string') || el);
        });
        handleTabTitle(onBlockedWatchPage);

        // -------------------------------------------------------------
        // 9️⃣  Info Card Teaser (label that slides into the player)
        // -------------------------------------------------------------
        // Advertises another video by its full title, score included.
        document.querySelectorAll('.ytp-cards-teaser-label').forEach(el => {
            if (onBlockedWatchPage || isPLHighlight(el.textContent.trim())) despoil(el);
        });

        // -------------------------------------------------------------
        // 9️⃣½ Next / Previous buttons (playlist hover preview)
        // -------------------------------------------------------------
        // The hover card is built from the button's data-preview (thumbnail
        // URL) and data-tooltip-text (full title). Strip both at the source,
        // and flag the button so the static CSS rule blacks out the card's
        // image while it is hovered or focused, however YouTube builds it.
        document.querySelectorAll('.ytp-next-button, .ytp-prev-button').forEach(btn => {
            const text = btn.getAttribute('data-tooltip-text') || '';
            const preview = btn.getAttribute('data-preview');
            const previewMatch = (preview || '').match(/\/vi\/([^/]+)\//);
            const blocked = isPLHighlight(text) ||
                            (previewMatch && blockedVideoIds.has(previewMatch[1]));
            if (blocked) {
                btn.classList.add('blackout-preview');
                despoil(btn, 'data-tooltip-text');
                if (preview !== null) btn.removeAttribute('data-preview');
            } else if (preview) {
                // A fresh preview for a video we don't block.
                btn.classList.remove('blackout-preview');
            }
        });
        // In case the card was already built before the pass ran.
        document.querySelectorAll('.ytp-tooltip-text').forEach(el => {
            if (!isPLHighlight(el.textContent.trim())) return;
            despoil(el);
            const tooltip = el.closest('.ytp-tooltip');
            if (tooltip) blackout(tooltip.querySelector('.ytp-tooltip-bg'));
        });

        // -------------------------------------------------------------
        // 🔟  Attributes (hover tooltips, aria-labels, <link title>)
        // -------------------------------------------------------------
        // The attribute filter keeps this cheap on every pass.
        ['title', 'aria-label'].forEach(attr => {
            document.querySelectorAll(`[${attr}*="premier league" i]`).forEach(el => {
                if (isPLHighlight(el.getAttribute(attr))) despoil(el, attr);
            });
        });
    }

    // ---------------------------------------------------------------------
    // Handle Browser Tab Title (Persistent Enforcement)
    // ---------------------------------------------------------------------
    // Own observer on <title>, not batched with the page observer: the tab
    // strip stays visible even while the page is hidden.
    let titleObserver = null;
    function handleTabTitle(onBlockedWatchPage) {
        if (!onBlockedWatchPage) {
            if (titleObserver) {
                titleObserver.disconnect();
                titleObserver = null;
            }
            return;
        }

        const updateTitle = () => {
            const base = document.title.replace(/ - YouTube$/, '');
            const newTitle = getRewrittenTitle(base);
            if (newTitle) {
                document.title = `${newTitle} - YouTube`;
                console.log(`[Blackout] Enforced tab title: "${newTitle} - YouTube"`);
            }
        };

        updateTitle();

        if (!titleObserver) {
            const titleElement = document.querySelector('title');
            if (titleElement) {
                titleObserver = new MutationObserver(updateTitle);
                titleObserver.observe(titleElement, { childList: true, subtree: true, characterData: true });
            }
        }
    }

    // Observe DOM changes to handle infinite scroll and SPA navigation.
    // YouTube fires thousands of mutations per second while loading; batch
    // them into at most one pass per frame. The pass still runs before the
    // frame is painted, so nothing flashes.
    let passScheduled = false;
    const observer = new MutationObserver(() => {
        if (passScheduled) return;
        passScheduled = true;
        requestAnimationFrame(() => {
            passScheduled = false;
            processThumbnails();
        });
    });
    // Also watch text edited in place (despoil does that, and so may
    // YouTube) and the two attributes YouTube rewrites on the Next button
    // when the playlist moves on (no child nodes change then).
    observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['data-preview', 'data-tooltip-text'],
    });

    // Load cached IDs immediately so CSS fires before the playlist fetch completes.
    loadFromCache();

    // Initial data fetch (refreshes cache in the background)
    fetchBlockedVideos();

    // Re‑run on YouTube SPA navigation events
    window.addEventListener('yt-navigate-finish', () => {
        processThumbnails();
        setTimeout(processThumbnails, 300);
        // Attach ended listener each time we navigate to a watch page
        attachVideoEndedListener();
    });

    // Fire processThumbnails rapidly when the video ends so the videowall
    // is blacked out before the user can see it.
    function attachVideoEndedListener() {
        const video = document.querySelector('video.html5-main-video');
        if (!video || video.dataset.blackoutEndedListened) return;
        video.dataset.blackoutEndedListened = 'true';
        video.addEventListener('ended', () => {
            processThumbnails();
            setTimeout(processThumbnails, 100);
            setTimeout(processThumbnails, 300);
            setTimeout(processThumbnails, 600);
        });
    }

    // Test hook: the test harness sets this flag before loading the script
    // to reach the pure helpers. Never set on YouTube.
    if (window.__PL_SPOILER_TEST__) {
        window.__PL_SPOILER_TEST__ = { getRewrittenTitle, isPLHighlight };
    }

    // Also try attaching on initial load (direct watch page visits)
    attachVideoEndedListener();
    // Retry after a short delay in case the video element isn't ready yet
    setTimeout(attachVideoEndedListener, 2000);
})();
