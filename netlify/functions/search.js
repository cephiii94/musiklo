require('dotenv').config();
const axios = require('axios');

const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;
const YOUTUBE_SEARCH_URL = 'https://www.googleapis.com/youtube/v3/search';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

exports.handler = async function (event) {
    const params = event.queryStringParameters || {};
    const query = (params.q || '').trim().slice(0, 120);

    if (!query) {
        return {
            statusCode: 400,
            headers: JSON_HEADERS,
            body: JSON.stringify({ message: 'Query pencarian tidak boleh kosong.' })
        };
    }

    if (!YOUTUBE_API_KEY) {
        console.error('YOUTUBE_API_KEY belum dikonfigurasi.');
        return {
            statusCode: 500,
            headers: JSON_HEADERS,
            body: JSON.stringify({ message: 'Konfigurasi server belum lengkap.' })
        };
    }

    try {
        const response = await axios.get(YOUTUBE_SEARCH_URL, {
            timeout: 7000,
            params: {
                part: 'snippet',
                q: query,
                key: YOUTUBE_API_KEY,
                type: 'video',
                maxResults: 10,
                videoCategoryId: '10'
            }
        });

        const items = Array.isArray(response.data?.items) ? response.data.items : [];
        const searchResults = items
            .filter(item => item?.id?.videoId && item?.snippet)
            .map(item => {
                const thumbs = item.snippet.thumbnails || {};
                const thumbnailUrl = thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || `https://img.youtube.com/vi/${item.id.videoId}/hqdefault.jpg`;
                return {
                    videoId: item.id.videoId,
                    title: item.snippet.title || 'Tanpa Judul',
                    artist: item.snippet.channelTitle || 'Unknown Artist',
                    thumbnailUrl
                };
            });

        return {
            statusCode: 200,
            headers: {
                ...JSON_HEADERS,
                'Cache-Control': 'public, max-age=300',
                'Netlify-CDN-Cache-Control': 'public, s-maxage=900, stale-while-revalidate=300'
            },
            body: JSON.stringify(searchResults)
        };
    } catch (error) {
        console.error('Error di function search:', error.message);
        return {
            statusCode: error.response?.status === 403 ? 429 : 500,
            headers: JSON_HEADERS,
            body: JSON.stringify({ message: 'Terjadi kesalahan saat mencari lagu.' })
        };
    }
};