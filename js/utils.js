// js/utils.js
export const decodeHtml = (html) => {
    if (html === null || html === undefined) return '';
    const txt = document.createElement("textarea");
    txt.innerHTML = String(html);
    return txt.value;
};

export const escapeHtml = (str) => {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
};

export const formatTime = (seconds) => {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
        return '0:00';
    }
    const min = Math.floor(seconds / 60);
    const sec = Math.floor(seconds % 60).toString().padStart(2, '0');
    return `${min}:${sec}`;
};

export const cleanSongTitle = (title) => {
    if (!title) return '';
    let cleanedTitle = String(title).replace(/\[.*?\]/g, '').replace(/\(.*?\)/g, '');
    cleanedTitle = cleanedTitle.replace(/official music video/gi, '')
        .replace(/official video/gi, '')
        .replace(/music video/gi, '')
        .replace(/official audio/gi, '')
        .replace(/official/gi, '')
        .replace(/lyric video/gi, '')
        .replace(/lyrics/gi, '');
    return cleanedTitle.trim();
};

export const extractYouTubeId = (url) => {
    if (!url || typeof url !== 'string') return null;
    const regExp = /(?:youtube\.com\/(?:watch\?.*v=|embed\/|v\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
    const match = url.match(regExp);
    return match ? match[1] : null;
};

export const extractBrichShareToken = (url) => {
    if (!url || typeof url !== 'string') return null;
    const trimmed = url.trim();
    const match = trimmed.match(/\/(?:s|api\/public\/share)\/([a-zA-Z0-9_-]{4,128})(?:\/|\?|#|$)/);
    return match ? match[1] : null;
};

export const getSongKey = (song) => {
    if (!song) return '';
    return String(song.id || song.videoId || '');
};

export const formatRelativeTime = (timestamp) => {
    if (!timestamp || !Number.isFinite(timestamp)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (diffSec < 60) return 'Baru';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour}j`;
    const diffDay = Math.floor(diffHour / 24);
    return `${diffDay}h`;
};