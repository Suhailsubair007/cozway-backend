const User = require('../model/User');
const {
    authenticateRequest,
    clearAuthCookies,
    endAllSessions,
    sendAuthError,
} = require('../utils/authSessions');

// Lets the request through only for a logged-in customer whose account still
// exists and is not blocked. Sets req.user to the customer's id (a string)
// and req.sessionId to the login session.
//
// The storefront acts on the `code` of a refusal (src/config/axiosConfig.jsx):
//   401 TOKEN_EXPIRED   -> refresh the session and retry the request;
//   401 SESSION_EXPIRED -> log out;
//   403 ACCOUNT_BLOCKED -> log out.
const verifyUser = async (req, res, next) => {
    try {
        const auth = await authenticateRequest(req, res, 'user', (id) =>
            User.findById(id).select('is_blocked').lean(),
        );
        if (!auth) return;

        const { claims, subject: user } = auth;
        if (user.is_blocked) {
            await endAllSessions('user', user._id);
            clearAuthCookies(req, res, 'user');
            return sendAuthError(res, 'ACCOUNT_BLOCKED');
        }

        req.user = String(user._id);
        req.sessionId = claims.sid;
        next();
    } catch (err) {
        next(err);
    }
};

module.exports = verifyUser;
