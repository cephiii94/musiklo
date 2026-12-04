// dev-server.js — Server lokal ringan untuk static files + Netlify Functions (http://localhost:8888)
require('dotenv').config();
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 8888;
const ROOT_DIR = __dirname;
const FUNCTIONS_DIR = path.join(ROOT_DIR, 'netlify', 'functions');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.mp4': 'video/mp4',
    '.webm': 'audio/webm'
};

const handleNetlifyFunction = async (req, res, urlObj) => {
    const fnName = urlObj.pathname.replace(/^\/\.netlify\/functions\//, '').replace(/\/+$/, '');
    if (!/^[a-zA-Z0-9_-]+$/.test(fnName)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Invalid function name' }));
        return;
    }

    const fnPath = path.join(FUNCTIONS_DIR, `${fnName}.js`);
    if (!fs.existsSync(fnPath)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: `Function "${fnName}" not found` }));
        return;
    }

    try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = Buffer.concat(chunks).toString('utf8');

        const queryStringParameters = {};
        for (const [k, v] of urlObj.searchParams.entries()) {
            queryStringParameters[k] = v;
        }

        // Reload modul agar perubahan kode function langsung terasa saat dev
        delete require.cache[require.resolve(fnPath)];
        const fnModule = require(fnPath);

        const result = await fnModule.handler(
            {
                httpMethod: req.method,
                path: urlObj.pathname,
                headers: req.headers,
                queryStringParameters,
                body
            },
            {}
        );

        const statusCode = result?.statusCode || 200;
        const headers = { 'Content-Type': 'application/json', ...(result?.headers || {}) };
        res.writeHead(statusCode, headers);
        res.end(result?.body || '');
    } catch (err) {
        console.error(`[dev-server] Error in function "${fnName}":`, err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Internal server error', error: err.message }));
    }
};

const serveStaticFile = (res, urlObj) => {
    let reqPath = decodeURIComponent(urlObj.pathname);
    if (reqPath === '/') reqPath = '/index.html';

    // Blokir akses ke file sensitif lokal
    const base = path.basename(reqPath);
    if (base.startsWith('.env') || reqPath.startsWith('/.git') || reqPath.startsWith('/node_modules')) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
        return;
    }

    const filePath = path.resolve(ROOT_DIR, `.${reqPath}`);
    if (!filePath.startsWith(ROOT_DIR)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
        return;
    }

    fs.stat(filePath, (err, stat) => {
        if (err || !stat.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Not Found');
            return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
    });
};

const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url, `http://localhost:${PORT}`);
    if (urlObj.pathname.startsWith('/.netlify/functions/')) {
        handleNetlifyFunction(req, res, urlObj);
        return;
    }
    serveStaticFile(res, urlObj);
});

server.listen(PORT, () => {
    console.log(`Musiklo dev server aktif di http://localhost:${PORT}`);
    console.log(`Brich Cloud URL: ${process.env.BRICH_CLOUD_URL || '(belum diset)'}`);
});
