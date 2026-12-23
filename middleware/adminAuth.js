const jwt = require('jsonwebtoken');
const Admin = require('../model/Admin');

const ACCESS_TOKEN_EXPIRY = '2m';
const ACCESS_TOKEN_MAX_AGE = 2 * 60 * 1000;

// Reads the token payload, or returns null if the token has expired.
// Throws for any other verification failure.
const readToken = (token, secret) => {
    try {
        return jwt.verify(token, secret);
    } catch (err) {
        if (err.name === 'TokenExpiredError') return null;
        throw err;
    }
};

const verifyAdmin = async (req, res, next) => {
    const { accessToken, refreshToken } = req.cookies;

    let payload = null;
    let refreshed = false;

    if (accessToken) {
        try {
            payload = readToken(accessToken, process.env.ACCESS_TOKEN_SECRET);
        } catch {
            return res.status(401).json({
                message: 'User not authorized, token verification failed',
            });
        }
    }

    // No access token, or it has expired: fall back to the refresh token.
    if (!payload) {
        if (!refreshToken) {
            return res.status(401).json({
                message: 'No access token and no refresh token provided',
            });
        }
        try {
            payload = jwt.verify(
                refreshToken,
                process.env.REFRESH_TOKEN_SECRET,
            );
        } catch {
            return res.status(403).json({
                message: 'Refresh token is invalid or expired',
            });
        }
        refreshed = true;
    }

    // Customer and admin tokens are signed with the same secrets, so a valid
    // signature is not enough. The payload must carry an `admin` id that
    // belongs to an existing admin; customer tokens carry `user` instead.
    let admin = null;
    try {
        if (payload.admin) {
            admin = await Admin.findById(payload.admin).select('-password');
        }
    } catch (err) {
        return next(err);
    }

    if (!admin) {
        return res.status(401).json({ message: 'Not authorized as admin' });
    }

    if (refreshed) {
        const newAccessToken = jwt.sign(
            { admin: payload.admin },
            process.env.ACCESS_TOKEN_SECRET,
            { expiresIn: ACCESS_TOKEN_EXPIRY },
        );
        res.cookie('accessToken', newAccessToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV !== 'development',
            sameSite: 'strict',
            maxAge: ACCESS_TOKEN_MAX_AGE,
        });
    }

    req.admin = admin;
    next();
};

module.exports = verifyAdmin;
