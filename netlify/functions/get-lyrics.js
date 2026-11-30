const axios = require('axios');

const JSON_HEADERS = {
    'Content-Type': 'application/json'
};

const CACHE_HEADERS = {
    ...JSON_HEADERS,
    'Cache-Control': 'public, max-age=3600',
    'Netlify-CDN-Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=3600'
};

const cleanArtistName = (artist) => {
    return String(artist || '')
        .replace(/\s*-\s*Topic$/i, '')
        .replace(/VEVO$/i, '')
        .replace(/\bOfficial\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
};

const parseArtistAndTitle = (rawArtist, rawTitle) => {
    let artist = cleanArtistName(rawArtist);
    let title = String(rawTitle || '').trim();

    // Judul YouTube sering berbentuk "Artist - Judul Lagu"
    const dashMatch = title.match(/^([^-–—]{2,50})\s[-–—]\s(.{2,})$/);
    if (dashMatch) {
        artist = cleanArtistName(dashMatch[1]);
        title = dashMatch[2].trim();
    }

    return { artist, title };
};

const stripTimestamps = (syncedLyrics) => {
    if (!syncedLyrics) return '';
    return syncedLyrics.replace(/\[\d{2}:\d{2}(?:\.\d{2,3})?\]\s?/g, '').trim();
};

const fetchFromLrcLib = async (artist, title) => {
    const headers = { 'User-Agent': 'Musiklo/1.0 (https://musiklo.netlify.app)' };

    // 1. Coba exact match /api/get
    try {
        const res = await axios.get('https://lrclib.net/api/get', {
            timeout: 4500,
            headers,
            params: { artist_name: artist, track_name: title }
        });
        const lyrics = res.data?.plainLyrics || stripTimestamps(res.data?.syncedLyrics);
        if (lyrics) return { lyrics, source: 'lrclib' };
    } catch (_) {
        // Lanjut ke /api/search
    }

    // 2. Fallback search di LRCLIB
    try {
        const res = await axios.get('https://lrclib.net/api/search', {
            timeout: 4500,
            headers,
            params: { q: `${artist} ${title}`.trim() }
        });
        if (Array.isArray(res.data)) {
            const match = res.data.find(item => item?.plainLyrics || item?.syncedLyrics);
            if (match) {
                const lyrics = match.plainLyrics || stripTimestamps(match.syncedLyrics);
                if (lyrics) return { lyrics, source: 'lrclib-search' };
            }
        }
    } catch (_) {
        // Lanjut ke fallback berikutnya
    }

    return null;
};

const fetchFromLyrist = async (artist, title) => {
    try {
        const response = await axios.get(
            `https://lyrist.vercel.app/api/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
            { timeout: 4500 }
        );
        if (response.data?.lyrics) {
            return { lyrics: response.data.lyrics, source: 'lyrist' };
        }
    } catch (_) {
        // Tidak ditemukan
    }
    return null;
};

exports.handler = async function (event) {
    const params = event.queryStringParameters || {};
    const rawArtist = (params.artist || '').trim();
    const rawTitle = (params.title || '').trim();

    if (!rawArtist || !rawTitle) {
        return {
            statusCode: 400,
            headers: JSON_HEADERS,
            body: JSON.stringify({ message: 'Parameter artist dan title wajib diisi.' })
        };
    }

    const { artist, title } = parseArtistAndTitle(rawArtist, rawTitle);

    try {
        const result =
            (await fetchFromLrcLib(artist, title)) ||
            (await fetchFromLyrist(artist, title));

        if (!result) {
            return {
                statusCode: 404,
                headers: JSON_HEADERS,
                body: JSON.stringify({ message: 'Lirik tidak ditemukan.' })
            };
        }

        return {
            statusCode: 200,
            headers: CACHE_HEADERS,
            body: JSON.stringify(result)
        };
    } catch (error) {
        console.error('Lyrics proxy error:', error.message);
        return {
            statusCode: 502,
            headers: JSON_HEADERS,
            body: JSON.stringify({ message: 'Gagal mengambil lirik.' })
        };
    }
};
