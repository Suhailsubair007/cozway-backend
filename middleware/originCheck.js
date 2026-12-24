const { isAllowedOrigin } = require('../config/cors');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const originOf = (url) => {
    try {
        return new URL(url).origin;
    } catch {
        return null;
    }
};

// CSRF guard. The browser sends the login cookies with every request to the
// API, including ones another site's page makes (a hidden form, fetch). CORS
// only stops that page from reading the answer, not the request itself, so a
// request that changes something must come from the storefront (or from this
// server's own pages). Requests with neither Origin nor Referer come from
// scripts and apps, not from a page in a browser, and pass.
const originCheck = (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();

    const origin = req.get('origin') || originOf(req.get('referer'));
    if (!origin) return next();

    const sameHost = originOf(origin)?.endsWith(`//${req.get('host')}`);
    if (sameHost || isAllowedOrigin(origin)) return next();

    return res.status(403).json({
        success: false,
        code: 'ORIGIN_NOT_ALLOWED',
        message: 'This request was sent from a site that is not allowed.',
    });
};

module.exports = originCheck;
