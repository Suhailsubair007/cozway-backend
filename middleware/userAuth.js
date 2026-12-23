const jwt = require('jsonwebtoken');
const User = require('../model/User');
const { genarateAccesTockenUser } = require('../utils/genarateAccesTocken');

// The frontend logs the customer out when a response carries one of these
// codes (src/config/axiosConfig.jsx), so send them only when the session
// itself is gone, never for an ordinary "not allowed".
const SESSION_EXPIRED = 'SESSION_EXPIRED';
const ACCOUNT_BLOCKED = 'ACCOUNT_BLOCKED';

// Reads the token payload, or returns null if the token is missing or has
// expired. Throws for any other verification failure.
const readToken = (token, secret) => {
    if (!token) return null;
    try {
        return jwt.verify(token, secret);
    } catch (err) {
        if (err.name === 'TokenExpiredError') return null;
        throw err;
    }
};

const endSession = (res, status, code, message) => {
    res.clearCookie('userAccessTocken');
    res.clearCookie('userRefreshTocken');
    return res.status(status).json({ code, message });
};

// Lets the request through only for a logged-in customer whose account still
// exists and is not blocked, and sets req.user to that customer's id (a string).
const verifyUser = async (req, res, next) => {
    const accessToken = req.cookies.userAccessTocken;
    const refreshToken = req.cookies.userRefreshTocken;

    let payload;
    let refreshed = false;
    try {
        payload = readToken(accessToken, process.env.ACCESS_TOKEN_SECRET);
        // No access token, or it has expired: fall back to the refresh token.
        if (!payload) {
            payload = readToken(refreshToken, process.env.REFRESH_TOKEN_SECRET);
            refreshed = true;
        }
    } catch {
        payload = null;
    }

    // Customer and admin tokens are signed with the same secrets; only a
    // customer token carries `user`.
    if (!payload?.user) {
        return endSession(res, 401, SESSION_EXPIRED, 'Please log in again.');
    }

    let user;
    try {
        user = await User.findById(payload.user).select('is_blocked');
    } catch (err) {
        return next(err);
    }

    if (!user) {
        return endSession(res, 401, SESSION_EXPIRED, 'Please log in again.');
    }
    if (user.is_blocked) {
        return endSession(
            res,
            403,
            ACCOUNT_BLOCKED,
            'Your account is blocked. Please contact support.',
        );
    }

    if (refreshed) genarateAccesTockenUser(res, user._id);

    req.user = String(user._id);
    next();
};

module.exports = verifyUser;
