// js/api.js
export const fetchBrichCatalog = async (token = '') => {
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    const response = await fetch(`/.netlify/functions/brich-music${query}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.message || 'Gagal memuat musik dari Brich Cloud');
    }
    return data;
};

export const fetchTopCharts = async () => {
    const response = await fetch('/.netlify/functions/topcharts');
    if (!response.ok) throw new Error('Gagal memuat Top Charts');
    return await response.json();
};

export const fetchKoleksi = async () => {
    const response = await fetch('/.netlify/functions/koleksi');
    if (!response.ok) throw new Error('Gagal memuat Koleksi');
    return await response.json();
};

export const addYouTubeTrack = async ({ pin, url, title = '', artist = '' }) => {
    const response = await fetch('/.netlify/functions/koleksi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            pin,
            url,
            ...(title ? { title } : {}),
            ...(artist ? { artist } : {})
        })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.error || data.message || 'Gagal menyimpan lagu ke Brich Cloud');
    }
    return data.track;
};

export const deleteYouTubeTrack = async (videoId, pin) => {
    const response = await fetch(`/.netlify/functions/koleksi?videoId=${encodeURIComponent(videoId)}`, {
        method: 'DELETE',
        headers: { 'x-musiklo-pin': pin }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.error || data.message || 'Gagal menghapus lagu');
    }
    return data;
};

export const searchMusic = async (query) => {
    const response = await fetch(`/.netlify/functions/search?q=${encodeURIComponent(query)}`);
    if (!response.ok) throw new Error('Gagal melakukan pencarian');
    return await response.json();
};

export const fetchLyrics = async (artist, title) => {
    try {
        const response = await fetch(`/.netlify/functions/get-lyrics?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`);
        if (!response.ok) throw new Error('Lirik tidak ditemukan.');
        const data = await response.json();
        return data.lyrics ? data.lyrics.trim() : null;
    } catch (error) {
        console.error("Lyrics fetch error:", error);
        return null;
    }
};

export const fetchOEmbedData = async (videoId) => {
    try {
        // Menggunakan noembed.com sebagai proxy publik yang mendukung CORS
        const response = await fetch(`https://noembed.com/embed?url=https://www.youtube.com/watch?v=${videoId}`);
        if (!response.ok) throw new Error('Gagal memuat info video');
        return await response.json();
    } catch (error) {
        console.error("OEmbed fetch error:", error);
        return null; // Return null jika gagal, nanti kita pakai default
    }
};