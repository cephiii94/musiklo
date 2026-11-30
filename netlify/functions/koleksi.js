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

exports.handler = async function () {
    try {
        const koleksiPromises = videoLinks.map(async (link) => {
            const videoId = extractVideoId(link);
            if (!videoId) return null;

            const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(link)}&format=json`;
            const response = await axios.get(oembedUrl, { timeout: 6000 });
            const oembedData = response.data;

            if (!oembedData || !oembedData.title) return null;

            return {
                videoId,
                title: oembedData.title,
                artist: oembedData.author_name || 'Unknown Artist',
                thumbnailUrl: oembedData.thumbnail_url || `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`
            };
        });

        const results = await Promise.allSettled(koleksiPromises);

        const koleksiLengkap = results
            .filter((result, index) => {
                if (result.status === 'rejected') {
                    console.error(`Gagal mengambil oEmbed untuk LINK: ${videoLinks[index]}. Alasan: ${result.reason.message}`);
                    return false;
                }
                return result.value !== null;
            })
            .map(result => result.value);

        return {
            statusCode: 200,
            headers: {
                ...JSON_HEADERS,
                'Cache-Control': 'public, max-age=1800',
                'Netlify-CDN-Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=600'
            },
            body: JSON.stringify(koleksiLengkap)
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