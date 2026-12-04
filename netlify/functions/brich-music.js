require('dotenv').config();
const axios = require('axios');

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const AUDIO_EXT_REGEX = /\.(mp3|m4a|mp4|aac|ogg|opus|wav|flac|weba|webm)$/i;

const isAudioFile = (file) => {
    if (!file) return false;
    const mime = String(file.mimeType || '').toLowerCase();
    const name = String(file.name || '');
    return mime.startsWith('audio/') || AUDIO_EXT_REGEX.test(name);
};

const parseTrackMeta = (fileName, fallbackArtist = 'Brich Cloud') => {
    const cleanName = String(fileName || 'Tanpa Judul')
        .replace(/\.[^.]+$/, '')
        .replace(/_/g, ' ')
        .trim();

    const dashMatch = cleanName.match(/^([^-–—]{2,60})\s[-–—]\s(.{2,})$/);
    if (dashMatch) {
        return {
            artist: dashMatch[1].trim(),
            title: dashMatch[2].trim()
        };
    }

    return {
        artist: fallbackArtist || 'Brich Cloud',
        title: cleanName || 'Tanpa Judul'
    };
};

const mapBrichFileToTrack = (file, baseUrl, token, fallbackArtist) => {
    const { artist, title } = parseTrackMeta(file.name, fallbackArtist);
    const streamBase = `${baseUrl}/api/public/share/${encodeURIComponent(token)}/stream/${encodeURIComponent(file.id)}`;

    return {
        id: `brich:${file.id}`,
        fileId: file.id,
        sourceType: 'brich-cloud',
        title,
        artist,
        audioUrl: streamBase,
        thumbnailUrl: file.thumbUrl ? `${streamBase}?thumb=true` : './icons/icon.svg',
        mimeType: file.mimeType || 'audio/mpeg',
        sizeBytes: file.sizeBytes || 0
    };
};

exports.handler = async function (event) {
    const baseUrl = (process.env.BRICH_CLOUD_URL || '').replace(/\/+$/, '');
    const params = event.queryStringParameters || {};
    const token = (params.token || process.env.BRICH_MUSIC_SHARE_TOKEN || '').trim();

    if (!baseUrl || !token) {
        return {
            statusCode: 200,
            headers: JSON_HEADERS,
            body: JSON.stringify({
                configured: false,
                folderName: null,
                tracks: []
            })
        };
    }

    // Validasi token sederhana agar aman dipakai di path URL
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(token)) {
        return {
            statusCode: 400,
            headers: JSON_HEADERS,
            body: JSON.stringify({ message: 'Format token Brich Cloud tidak valid.' })
        };
    }

    try {
        const response = await axios.get(
            `${baseUrl}/api/public/share/${encodeURIComponent(token)}`,
            { timeout: 8000 }
        );
        const data = response.data || {};

        if (data.passwordRequired) {
            return {
                statusCode: 403,
                headers: JSON_HEADERS,
                body: JSON.stringify({ message: 'Tautan Brich Cloud ini dilindungi kata sandi. Gunakan tautan publik tanpa sandi.' })
            };
        }

        let folderName = 'Brich Cloud';
        let rawFiles = [];

        if (data.type === 'folder' && Array.isArray(data.files)) {
            folderName = data.folder?.name || 'Brich Cloud';
            rawFiles = data.files;
        } else if (data.type === 'file' && data.file) {
            rawFiles = [data.file];
        }

        const tracks = rawFiles
            .filter(isAudioFile)
            .map(f => mapBrichFileToTrack(f, baseUrl, token, folderName));

        return {
            statusCode: 200,
            headers: {
                ...JSON_HEADERS,
                'Cache-Control': 'public, max-age=120',
                'Netlify-CDN-Cache-Control': 'public, s-maxage=300, stale-while-revalidate=120'
            },
            body: JSON.stringify({
                configured: true,
                folderName,
                tracks
            })
        };
    } catch (error) {
        const status = error.response?.status || 502;
        const msg = error.response?.data?.error || 'Gagal mengambil musik dari Brich Cloud.';
        console.error('Error di function brich-music:', error.message);
        return {
            statusCode: status,
            headers: JSON_HEADERS,
            body: JSON.stringify({ message: msg })
        };
    }
};
