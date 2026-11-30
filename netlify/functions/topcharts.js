require('dotenv').config();
const axios = require('axios');

const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;
const YOUTUBE_VIDEOS_URL = 'https://www.googleapis.com/youtube/v3/videos';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

exports.handler = async function () {
    if (!YOUTUBE_API_KEY) {
        console.error('YOUTUBE_API_KEY belum dikonfigurasi.');
        return {
            statusCode: 500,
            headers: JSON_HEADERS,
            body: JSON.stringify({ message: 'Konfigurasi server belum lengkap.' })
        };
    }

    try {
        const response = await axios.get(YOUTUBE_VIDEOS_URL, {
            timeout: 7000,
            params: {
                part: 'snippet',
                chart: 'mostPopular',
                regionCode: 'ID',
                videoCategoryId: '10',
                maxResults: 30,
                key: YOUTUBE_API_KEY
            }
        });

        const items = Array.isArray(response.data?.items) ? response.data.items : [];
        const topCharts = items
            .filter(item => item?.id && item?.snippet)
            .map(item => {
                const thumbs = item.snippet.thumbnails || {};
                const thumbnailUrl = thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || `https://img.youtube.com/vi/${item.id}/hqdefault.jpg`;
                return {
                    videoId: item.id,
                    title: item.snippet.title || 'Tanpa Judul',
                    artist: item.snippet.channelTitle || 'Unknown Artist',
                    thumbnailUrl
                };
            });

        return {
            statusCode: 200,
            headers: {
                ...JSON_HEADERS,
                'Cache-Control': 'public, max-age=900',
                'Netlify-CDN-Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=600'
            },
            body: JSON.stringify(topCharts)
        };

    } catch (error) {
        console.error('Error di function topcharts:', error.message);
        return {
            statusCode: error.response?.status === 403 ? 429 : 500,
            headers: JSON_HEADERS,
            body: JSON.stringify({ message: 'Gagal mengambil Top Charts.' })
        };
    }
};