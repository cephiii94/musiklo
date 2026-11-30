// netlify/functions/koleksi.js
require('dotenv').config();
const axios = require('axios');
const videoLinks = require('./koleksi_links.json');

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const extractVideoId = (url) => {
    if (typeof url !== 'string') return null;
    const match = url.match(/(?:youtube\.com\/(?:watch\?.*v=|embed\/|v\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : null;
};

const fetchStaticFallbackTracks = async () => {
    if (!Array.isArray(videoLinks) || videoLinks.length === 0) return [];
    const koleksiPromises = videoLinks.map(async (link) => {
        const videoId = extractVideoId(link);
        if (!videoId) return null;

        const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(link)}&format=json`;
        const response = await axios.get(oembedUrl, { timeout: 6000 });
        const oembedData = response.data;
        if (!oembedData || !oembedData.title) return null;

        return {
            id: `yt:${videoId}`,
            videoId,
            title: oembedData.title,
            artist: oembedData.author_name || 'Unknown Artist',
            thumbnailUrl: oembedData.thumbnail_url || `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
            sourceType: 'youtube-static'
        };
    });

    const results = await Promise.allSettled(koleksiPromises);
    return results
        .filter(r => r.status === 'fulfilled' && r.value !== null)
        .map(r => r.value);
};

exports.handler = async function (event) {
    const method = (event.httpMethod || 'GET').toUpperCase();
    const brichBaseUrl = (process.env.BRICH_CLOUD_URL || '').replace(/\/+$/, '');

    // === POST: Tambah lagu YouTube baru ke database Brich Cloud (dengan PIN) ===
    if (method === 'POST') {
        if (!brichBaseUrl) {
            return {
                statusCode: 503,
                headers: JSON_HEADERS,
                body: JSON.stringify({ message: 'BRICH_CLOUD_URL belum dikonfigurasi.' })
            };
        }

        let payload = {};
        try {
            payload = JSON.parse(event.body || '{}');
        } catch {
            return {
                statusCode: 400,
                headers: JSON_HEADERS,
                body: JSON.stringify({ message: 'Body JSON tidak valid.' })
            };
        }

        try {
            const response = await axios.post(`${brichBaseUrl}/api/musiklo/tracks`, payload, {
                timeout: 10000,
                headers: { 'Content-Type': 'application/json' },
                validateStatus: () => true
            });
            const isJson = response.data && typeof response.data === 'object';
            if (!isJson) {
                const msg = response.status === 404
                    ? 'Endpoint /api/musiklo/tracks belum ditemukan (404) di Brich Cloud. Pastikan Brich Cloud sudah di-deploy ulang.'
                    : `Brich Cloud mengembalikan respon tidak terduga (HTTP ${response.status}).`;
                return {
                    statusCode: response.status,
                    headers: JSON_HEADERS,
                    body: JSON.stringify({ error: msg })
                };
            }
            return {
                statusCode: response.status,
                headers: JSON_HEADERS,
                body: JSON.stringify(response.data)
            };
        } catch (error) {
            console.error('Error POST koleksi -> Brich Cloud:', error.message);
            return {
                statusCode: 502,
                headers: JSON_HEADERS,
                body: JSON.stringify({ message: 'Gagal terhubung ke server Brich Cloud.' })
            };
        }
    }

    // === DELETE: Hapus lagu YouTube dari database Brich Cloud (dengan PIN) ===
    if (method === 'DELETE') {
        if (!brichBaseUrl) {
            return {
                statusCode: 503,
                headers: JSON_HEADERS,
                body: JSON.stringify({ message: 'BRICH_CLOUD_URL belum dikonfigurasi.' })
            };
        }

        const params = event.queryStringParameters || {};
        const videoId = (params.videoId || '').trim();
        const pin = (event.headers?.['x-musiklo-pin'] || event.headers?.['X-Musiklo-Pin'] || '').trim();

        try {
            const response = await axios.delete(
                `${brichBaseUrl}/api/musiklo/tracks?videoId=${encodeURIComponent(videoId)}`,
                {
                    timeout: 8000,
                    headers: { 'x-musiklo-pin': pin },
                    validateStatus: () => true
                }
            );
            return {
                statusCode: response.status,
                headers: JSON_HEADERS,
                body: JSON.stringify(response.data || {})
            };
        } catch (error) {
            console.error('Error DELETE koleksi -> Brich Cloud:', error.message);
            return {
                statusCode: 502,
                headers: JSON_HEADERS,
                body: JSON.stringify({ message: 'Gagal terhubung ke server Brich Cloud.' })
            };
        }
    }

    // === GET: Ambil koleksi YouTube dari Brich Cloud DB + gabungkan fallback lokal ===
    try {
        let cloudTracks = [];
        if (brichBaseUrl) {
            try {
                const cloudRes = await axios.get(`${brichBaseUrl}/api/musiklo/tracks`, { timeout: 7000 });
                if (Array.isArray(cloudRes.data?.tracks)) {
                    cloudTracks = cloudRes.data.tracks;
                }
            } catch (err) {
                console.warn('Brich Cloud tracks fetch skipped/failed:', err.message);
            }
        }

        const staticTracks = await fetchStaticFallbackTracks();
        const seen = new Set();
        const merged = [];

        [...cloudTracks, ...staticTracks].forEach(song => {
            if (!song || !song.videoId || seen.has(song.videoId)) return;
            seen.add(song.videoId);
            merged.push(song);
        });

        return {
            statusCode: 200,
            headers: {
                ...JSON_HEADERS,
                'Cache-Control': brichBaseUrl ? 'no-store' : 'public, max-age=1800'
            },
            body: JSON.stringify(merged)
        };
    } catch (error) {
        console.error('Error di function koleksi:', error.message);
        return {
            statusCode: 500,
            headers: JSON_HEADERS,
            body: JSON.stringify({ message: 'Gagal membangun daftar koleksi.' })
        };
    }
};