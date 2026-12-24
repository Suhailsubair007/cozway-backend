const Admin = require('../model/Admin');
const { authenticateRequest } = require('../utils/authSessions');

// Lets the request through only for a logged-in admin whose account still
// exists. Sets req.admin (without the password) and req.sessionId.
//
// Refusals carry a `code` the admin panel acts on (src/config/axiosConfig.jsx):
//   401 TOKEN_EXPIRED   -> refresh the session and retry the request;
//   401 SESSION_EXPIRED -> log out.
const verifyAdmin = async (req, res, next) => {
    try {
        const auth = await authenticateRequest(req, res, 'admin', (id) =>
            Admin.findById(id).select('-password'),
        );
        if (!auth) return;

        req.admin = auth.subject;
        req.sessionId = auth.claims.sid;
        next();
    } catch (err) {
        next(err);
    }
};

module.exports = verifyAdmin;
