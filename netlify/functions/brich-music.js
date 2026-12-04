require('dotenv').config();
const axios = require('axios');

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const AUDIO_EXT_REGEX = /\.(mp3|m4a|mp4|aac|ogg|opus|wav|flac|weba|webm)$/i;
const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|gif)$/i;
const COVER_NAME_REGEX = /^(cover|folder|album|front|artwork|thumb)\./i;
const ROOT_ALBUM_KEY = '__root__';

const isAudioFile = (file) => {
    if (!file) return false;
    const mime = String(file.mimeType || '').toLowerCase();
    const name = String(file.name || '');
    return mime.startsWith('audio/') || AUDIO_EXT_REGEX.test(name);
};

const isImageFile = (file) => {
    if (!file) return false;
    const mime = String(file.mimeType || '').toLowerCase();
    const name = String(file.name || '');
    return mime.startsWith('image/') || IMAGE_EXT_REGEX.test(name);
};

const getFolderPath = (file) => {
    if (!file || !Array.isArray(file.folderPath)) return [];
    return file.folderPath
        .map(seg => String(seg || '').trim())
        .filter(Boolean);
};

const buildStreamUrl = (baseUrl, token, fileId, asThumb = false) => {
    const base = `${baseUrl}/api/public/share/${encodeURIComponent(token)}/stream/${encodeURIComponent(fileId)}`;
    return asThumb ? `${base}?thumb=true` : base;
};

const buildFolderCoverMap = (rawFiles, baseUrl, token) => {
    const coverByKey = new Map();
    const priorityByKey = new Map();

    for (const file of rawFiles) {
        if (!isImageFile(file)) continue;
        const folderPath = getFolderPath(file);
        const key = folderPath.join('/');
        const isPreferred = COVER_NAME_REGEX.test(String(file.name || ''));
        const prevPriority = priorityByKey.get(key) || 0;
        const nextPriority = isPreferred ? 2 : 1;

        if (nextPriority > prevPriority) {
            priorityByKey.set(key, nextPriority);
            coverByKey.set(key, buildStreamUrl(baseUrl, token, file.id, Boolean(file.thumbUrl)));
        }
    }

    return coverByKey;
};

const resolveFolderCover = (folderPath, coverMap) => {
    if (!coverMap || coverMap.size === 0) return null;
    if (folderPath.length === 0) {
        return coverMap.get('') || null;
    }

    // Cari cover di folder album dulu, lalu naik ke folder band (tanpa mengambil cover root sembarangan)
    for (let len = folderPath.length; len >= 1; len--) {
        const key = folderPath.slice(0, len).join('/');
        if (coverMap.has(key)) return coverMap.get(key);
    }
    return null;
};

const parseTrackMeta = (fileName, fallbackArtist = 'Brich Cloud') => {
    const cleanName = String(fileName || 'Tanpa Judul')
        .replace(/\.[^.]+$/, '')
        .replace(/_/g, ' ')
        .trim();

    // Tangani prefix nomor track seperti "01 - Feel Good Inc" atau "01. Feel Good Inc"
    let working = cleanName;
    const numDashMatch = working.match(/^\d{1,3}\s*[-–—]\s*(.+)$/);
    if (numDashMatch) {
        working = numDashMatch[1].trim();
    } else {
        const numDotMatch = working.match(/^\d{1,3}\.\s+(.+)$/);
        if (numDotMatch) {
            working = numDotMatch[1].trim();
        }
    }

    const dashMatch = working.match(/^([^-–—]{2,60})\s[-–—]\s(.{1,})$/);
    if (dashMatch && !/^\d{1,3}$/.test(dashMatch[1].trim())) {
        return {
            artist: dashMatch[1].trim(),
            title: dashMatch[2].trim()
        };
    }

    return {
        artist: fallbackArtist || 'Brich Cloud',
        title: working || cleanName || 'Tanpa Judul'
    };
};

const mapBrichFileToTrack = (file, baseUrl, token, rootFolderName, coverMap) => {
    const folderPath = getFolderPath(file);
    const bandName = folderPath.length >= 2
        ? folderPath[0]
        : (folderPath.length === 1 ? folderPath[0] : '');
    const albumName = folderPath.length >= 2
        ? folderPath.slice(1).join(' / ')
        : (folderPath.length === 1 ? folderPath[0] : '');
    const albumKey = folderPath.length > 0 ? folderPath.join('/') : ROOT_ALBUM_KEY;

    const fallbackArtist = bandName || rootFolderName || 'Brich Cloud';
    const { artist, title } = parseTrackMeta(file.name, fallbackArtist);
    const streamBase = buildStreamUrl(baseUrl, token, file.id, false);
    const folderCover = resolveFolderCover(folderPath, coverMap);
    const thumbnailUrl = file.thumbUrl
        ? `${streamBase}?thumb=true`
        : (folderCover || './icons/icon.svg');

    return {
        id: `brich:${file.id}`,
        fileId: file.id,
        sourceType: 'brich-cloud',
        title,
        artist,
        bandName,
        albumName,
        albumKey,
        folderPath,
        audioUrl: streamBase,
        thumbnailUrl,
        mimeType: file.mimeType || 'audio/mpeg',
        sizeBytes: file.sizeBytes || 0
    };
};

const buildAlbumsCatalog = (tracks, rootFolderName, coverMap) => {
    const hasSubfolders = tracks.some(t => Array.isArray(t.folderPath) && t.folderPath.length > 0);
    if (!hasSubfolders) {
        return { hasSubfolders: false, albums: [] };
    }

    const groupMap = new Map();
    for (const track of tracks) {
        const key = track.albumKey || ROOT_ALBUM_KEY;
        let group = groupMap.get(key);
        if (!group) {
            const path = Array.isArray(track.folderPath) ? track.folderPath : [];
            const isRoot = key === ROOT_ALBUM_KEY || path.length === 0;
            const name = isRoot
                ? 'Lagu Lainnya'
                : (path.length >= 2 ? path.slice(1).join(' / ') : path[0]);
            const band = isRoot
                ? (rootFolderName || 'Brich Cloud')
                : (path.length >= 2 ? path[0] : '');
            const folderCover = resolveFolderCover(path, coverMap);

            group = {
                id: key,
                name,
                band,
                path,
                isRoot,
                coverUrl: folderCover || './icons/icon.svg',
                trackCount: 0,
                _artists: new Set()
            };
            groupMap.set(key, group);
        }

        group.trackCount += 1;
        if (track.artist) group._artists.add(track.artist);
        if (group.coverUrl === './icons/icon.svg' && track.thumbnailUrl && track.thumbnailUrl !== './icons/icon.svg') {
            group.coverUrl = track.thumbnailUrl;
        }
    }

    const albums = Array.from(groupMap.values()).map(g => {
        const inferredBand = g.band || (g._artists.size === 1 ? Array.from(g._artists)[0] : rootFolderName || 'Brich Cloud');
        return {
            id: g.id,
            name: g.name,
            band: inferredBand,
            path: g.path,
            isRoot: g.isRoot,
            coverUrl: g.coverUrl,
            trackCount: g.trackCount
        };
    });

    albums.sort((a, b) => {
        if (a.isRoot !== b.isRoot) return a.isRoot ? 1 : -1;
        const bandCmp = (a.band || '').localeCompare(b.band || '', undefined, { numeric: true, sensitivity: 'base' });
        if (bandCmp !== 0) return bandCmp;
        return (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' });
    });

    return { hasSubfolders: true, albums };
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
                hasSubfolders: false,
                albums: [],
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
            { timeout: 10000 }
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

        const coverMap = buildFolderCoverMap(rawFiles, baseUrl, token);

        const tracks = rawFiles
            .filter(isAudioFile)
            .map(f => mapBrichFileToTrack(f, baseUrl, token, folderName, coverMap));

        const { hasSubfolders, albums } = buildAlbumsCatalog(tracks, folderName, coverMap);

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
                hasSubfolders,
                albums,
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
