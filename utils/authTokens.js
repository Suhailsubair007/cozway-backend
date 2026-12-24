const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

const ISSUER = 'cozway-api';
const ALGORITHM = 'HS256';

// Per kind of account: its cookies and how long its sessions last.
const ROLES = {
    user: {
        // Access tokens of one role are refused by the other role's routes.
        audience: 'cozway:user',
        accessCookie: 'userAccessToken',
        refreshCookie: 'userRefreshToken',
        // The refresh token is sent only to the refresh and logout routes,
        // never with ordinary requests.
        refreshPath: '/api/users/auth',
        idleMs: env.auth.userSessionIdleMs,
        maxMs: env.auth.userSessionMaxMs,
        // Cookie names used before sessions were stored; cleared when seen.
        legacyCookies: ['userAccessTocken', 'userRefreshTocken'],
    },
    admin: {
        audience: 'cozway:admin',
        accessCookie: 'adminAccessToken',
        refreshCookie: 'adminRefreshToken',
        refreshPath: '/api/admin/auth',
        idleMs: env.auth.adminSessionIdleMs,
        maxMs: env.auth.adminSessionMaxMs,
        legacyCookies: ['accessToken', 'refreshToken'],
    },
};

const roleConfig = (role) => {
    const config = ROLES[role];
    if (!config) throw new Error(`Unknown auth role: ${role}`);
    return config;
};

// httpOnly: page scripts can't read the tokens, so an XSS bug can't steal them.
const cookieOptions = (path, maxAge) => ({
    httpOnly: true,
    secure: env.cookies.secure,
    sameSite: env.cookies.sameSite,
    domain: env.cookies.domain,
    path,
    ...(maxAge !== undefined && { maxAge }),
});

// Short-lived proof of login, checked on every request without a password
// lookup. `sid` names the stored session, so logging out ends it at once.
const signAccessToken = (role, session) =>
    jwt.sign({ sid: String(session._id) }, env.auth.accessTokenSecret, {
        algorithm: ALGORITHM,
        audience: roleConfig(role).audience,
        issuer: ISSUER,
        subject: String(session.subject),
        expiresIn: Math.floor(env.auth.accessTokenTtlMs / 1000),
    });

// The claims of a valid access token for this role, or null for a missing,
// expired, forged or other-role token.
const verifyAccessToken = (role, token, { ignoreExpiration = false } = {}) => {
    if (!token) return null;
    try {
        const claims = jwt.verify(token, env.auth.accessTokenSecret, {
            algorithms: [ALGORITHM],
            audience: roleConfig(role).audience,
            issuer: ISSUER,
            ignoreExpiration,
        });
        return claims.sub && claims.sid ? claims : null;
    } catch {
        return null;
    }
};

// A random, single-use refresh token (256 bits).
const createRefreshToken = () => crypto.randomBytes(32).toString('base64url');

// Stored instead of the token. Keyed with the server secret, so even a copy
// of the database can't be used to check guesses.
const hashToken = (token) =>
    crypto
        .createHmac('sha256', env.auth.refreshTokenSecret)
        .update(token)
        .digest('hex');

module.exports = {
    roleConfig,
    cookieOptions,
    signAccessToken,
    verifyAccessToken,
    createRefreshToken,
    hashToken,
};
