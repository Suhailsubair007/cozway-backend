const env = require('./env');

// Preview deployments of the storefront on Vercel.
const VERCEL_PREVIEW_PATTERN =
    /^https:\/\/cozway-[a-z0-9-]+-suhailsubair007s-projects\.vercel\.app$/;

const normalizeOrigin = (origin) =>
    origin.trim().replace(/\/+$/, '').toLowerCase();

const allowedOrigins = new Set(env.cors.origins.map(normalizeOrigin));

// True for a browser origin that may call the API with the login cookies.
const isAllowedOrigin = (origin) => {
    if (!origin) return false;
    const normalized = normalizeOrigin(origin);
    return (
        allowedOrigins.has(normalized) ||
        (env.cors.allowVercelPreviews &&
            VERCEL_PREVIEW_PATTERN.test(normalized))
    );
};

const corsOptions = {
    // Other origins get no CORS headers, so their pages can't read responses.
    // (Requests without an Origin header aren't from a page and need none.)
    origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    // Readable by the storefront: rate-limit state and download file names.
    exposedHeaders: [
        'RateLimit',
        'RateLimit-Policy',
        'Retry-After',
        'Content-Disposition',
    ],
    // Browsers may cache a preflight answer for 10 minutes.
    maxAge: 600,
    optionsSuccessStatus: 204,
};

module.exports = { corsOptions, isAllowedOrigin };
