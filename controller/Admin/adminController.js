const Admin = require('../../model/Admin');
const {
    hashPassword,
    verifyPassword,
    needsRehash,
} = require('../../utils/password');
const {
    startSession,
    refreshSession,
    endSession,
    endAllSessions,
    clearAuthCookies,
    sendAuthError,
} = require('../../utils/authSessions');

// Admin login controller...
const AdminLogin = async (req, res) => {
    try {
        const { password } = req.body;
        const email =
            typeof req.body.email === 'string'
                ? req.body.email.trim().toLowerCase()
                : '';

        if (!email || !password) {
            return res
                .status(400)
                .json({ success: false, message: 'All fields are required' });
        }

        // Same answer and same bcrypt work whether or not the email exists.
        const admin = await Admin.findOne({ email });
        if (!(await verifyPassword(password, admin?.password))) {
            return res
                .status(401)
                .json({ success: false, message: 'Invalid credentials' });
        }
        if (needsRehash(admin.password)) {
            admin.password = await hashPassword(password);
            await admin.save();
        }

        await startSession(req, res, 'admin', admin._id);

        res.status(200).json({
            success: true,
            message: 'User logged in successfully',
            admin: {
                name: admin.name,
                email: admin.email,
                _id: admin._id,
            },
        });
    } catch (error) {
        console.error('Admin login failed:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
};

// New access token for the logged-in admin (see utils/authSessions.js).
const refreshAdminSession = async (req, res, next) => {
    try {
        const session = await refreshSession(req, res, 'admin');
        const admin = session && (await Admin.exists({ _id: session.subject }));
        if (!admin) {
            if (session) await endAllSessions('admin', session.subject);
            clearAuthCookies(req, res, 'admin');
            return sendAuthError(res, 'SESSION_EXPIRED');
        }
        res.status(200).json({ success: true });
    } catch (error) {
        next(error);
    }
};

//Admin Logout: ends the session and clears the cookies.
const AdminLogout = async (req, res, next) => {
    try {
        await endSession(req, res, 'admin');
        res.status(200).json({
            success: true,
            message: 'admin logged out successfully',
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    AdminLogin,
    refreshAdminSession,
    AdminLogout,
};
