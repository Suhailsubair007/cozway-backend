// Login sessions for customers ('user') and admins ('admin').
//
// Login stores a session and sets two httpOnly cookies:
//   - access token: a JWT valid for 15 minutes, sent with every API request;
//   - refresh token: random, sent only to /auth/refresh and /auth/logout.
// When the access token expires, protected routes answer 401 TOKEN_EXPIRED and
// the storefront calls /auth/refresh, which swaps the refresh token for a new
// one and issues a new access token. Logout, a password change or reset, and
// blocking an account delete sessions, which ends them on the next request.
const Session = require('../model/Session');
const env = require('../config/env');
const {
    roleConfig,
    cookieOptions,
    signAccessToken,
    verifyAccessToken,
    createRefreshToken,
    hashToken,
} = require('./authTokens');

// Two tabs may refresh with the same token at the same moment; the one that
// comes second within this window is not taken for a stolen token.
const ROTATION_GRACE_MS = 30 * 1000;

const AUTH_ERRORS = {
    // No valid access token: the storefront refreshes and retries.
    TOKEN_EXPIRED: {
        status: 401,
        message: 'Please log in to continue.',
    },
    // The session is gone (logged out, expired, ended elsewhere).
    SESSION_EXPIRED: {
        status: 401,
        message: 'Your session has ended. Please log in again.',
    },
    ACCOUNT_BLOCKED: {
        status: 403,
        message: 'Your account is blocked. Please contact support.',
    },
};

const sendAuthError = (res, code) => {
    const { status, message } = AUTH_ERRORS[code];
    return res.status(status).json({ success: false, code, message });
};

const userAgentOf = (req) => req.get('user-agent')?.slice(0, 512);

const setAccessCookie = (res, role, session) => {
    res.cookie(
        roleConfig(role).accessCookie,
        signAccessToken(role, session),
        cookieOptions('/', env.auth.accessTokenTtlMs),
    );
};

const setRefreshCookie = (res, role, token, expiresAt) => {
    const { refreshCookie, refreshPath } = roleConfig(role);
    res.cookie(
        refreshCookie,
        token,
        cookieOptions(refreshPath, expiresAt.getTime() - Date.now()),
    );
};

// The old cookies were set on path '/' with no domain.
const clearLegacyCookies = (req, res, role) => {
    for (const name of roleConfig(role).legacyCookies) {
        if (req.cookies?.[name]) {
            res.clearCookie(name, { ...cookieOptions('/'), domain: undefined });
        }
    }
};

const clearAuthCookies = (req, res, role) => {
    const { accessCookie, refreshCookie, refreshPath } = roleConfig(role);
    res.clearCookie(accessCookie, cookieOptions('/'));
    res.clearCookie(refreshCookie, cookieOptions(refreshPath));
    clearLegacyCookies(req, res, role);
};

// Logs the account in on this browser: stores a new session and sets the cookies.
const startSession = async (req, res, role, subjectId) => {
    const { idleMs, maxMs } = roleConfig(role);
    const token = createRefreshToken();
    const now = Date.now();

    const session = await Session.create({
        subject: subjectId,
        role,
        tokenHash: hashToken(token),
        expiresAt: new Date(now + Math.min(idleMs, maxMs)),
        maxExpiresAt: new Date(now + maxMs),
        userAgent: userAgentOf(req),
        ip: req.ip,
    });

    clearLegacyCookies(req, res, role);
    setAccessCookie(res, role, session);
    setRefreshCookie(res, role, token, session.expiresAt);
    return session;
};

// Swaps the browser's refresh token for a new one and sets a new access
// token. Returns the session, or null when the browser has no live session:
// no token, an unknown or expired one, or an old token used again.
const refreshSession = async (req, res, role) => {
    const { refreshCookie, idleMs } = roleConfig(role);
    const token = req.cookies?.[refreshCookie];
    if (!token) return null;

    const hash = hashToken(token);
    const now = new Date();

    const current = await Session.findOne({
        role,
        tokenHash: hash,
        expiresAt: { $gt: now },
    });
    if (current) {
        const newToken = createRefreshToken();
        const expiresAt = new Date(
            Math.min(now.getTime() + idleMs, current.maxExpiresAt.getTime()),
        );
        // Only succeeds if no other request swapped this token meanwhile.
        const rotated = await Session.findOneAndUpdate(
            { _id: current._id, tokenHash: hash },
            {
                $set: {
                    tokenHash: hashToken(newToken),
                    previousTokenHash: hash,
                    rotatedAt: now,
                    expiresAt,
                    userAgent: userAgentOf(req),
                    ip: req.ip,
                },
            },
            { returnDocument: 'after' },
        );
        if (rotated) {
            setAccessCookie(res, role, rotated);
            setRefreshCookie(res, role, newToken, rotated.expiresAt);
            return rotated;
        }
    }

    const replaced = await Session.findOne({
        role,
        previousTokenHash: hash,
        expiresAt: { $gt: now },
    });
    if (!replaced) return null;

    if (now - replaced.rotatedAt <= ROTATION_GRACE_MS) {
        // Another tab refreshed a moment ago and the browser already holds
        // the new refresh token: only a fresh access token is needed.
        setAccessCookie(res, role, replaced);
        return replaced;
    }

    // A replaced token came back later: someone has a copy of it. End the
    // session so that neither the copy nor the newer token works any more.
    await Session.deleteOne({ _id: replaced._id });
    console.warn(`Refresh token reused: ended ${role} session ${replaced._id}`);
    return null;
};

// Logs this browser out: deletes its session and clears the cookies. Works
// with either cookie, so an expired access token is no obstacle.
const endSession = async (req, res, role) => {
    const { accessCookie, refreshCookie } = roleConfig(role);
    const conditions = [];

    const token = req.cookies?.[refreshCookie];
    if (token) conditions.push({ tokenHash: hashToken(token) });

    const claims = verifyAccessToken(role, req.cookies?.[accessCookie], {
        ignoreExpiration: true,
    });
    if (claims) conditions.push({ _id: claims.sid });

    if (conditions.length) {
        await Session.deleteMany({ role, $or: conditions });
    }
    clearAuthCookies(req, res, role);
};

// Ends the account's sessions on every device, except `exceptSessionId`.
const endAllSessions = (role, subjectId, exceptSessionId) =>
    Session.deleteMany({
        role,
        subject: subjectId,
        ...(exceptSessionId && { _id: { $ne: exceptSessionId } }),
    });

// For protected routes. Checks the access token and that its session still
// exists, and loads the account with loadSubject(id). Returns
// { claims, subject }, or sends the 401 and returns null.
const authenticateRequest = async (req, res, role, loadSubject) => {
    const claims = verifyAccessToken(
        role,
        req.cookies?.[roleConfig(role).accessCookie],
    );
    if (!claims) {
        sendAuthError(res, 'TOKEN_EXPIRED');
        return null;
    }

    const [live, subject] = await Promise.all([
        Session.exists({
            _id: claims.sid,
            role,
            subject: claims.sub,
            expiresAt: { $gt: new Date() },
        }),
        loadSubject(claims.sub),
    ]);
    if (!live || !subject) {
        clearAuthCookies(req, res, role);
        sendAuthError(res, 'SESSION_EXPIRED');
        return null;
    }
    return { claims, subject };
};

module.exports = {
    sendAuthError,
    clearAuthCookies,
    startSession,
    refreshSession,
    endSession,
    endAllSessions,
    authenticateRequest,
};
