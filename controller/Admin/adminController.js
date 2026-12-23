const bcrypt = require('bcrypt');
const Admin = require('../../model/Admin');
const { genarateAccesTocken } = require('../../utils/genarateAccesTocken');
const { genarateRefreshTocken } = require('../../utils/genarateRefreshTocken');

// Admin login controller...
const AdminLogin = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res
                .status(400)
                .json({ success: false, message: 'All fields are required' });
        }

        const admin = await Admin.findOne({ email });
        if (!admin || !(await bcrypt.compare(password, admin.password))) {
            return res
                .status(401)
                .json({ success: false, message: 'Invalid credentials' });
        }

        genarateAccesTocken(res, admin._id);
        genarateRefreshTocken(res, admin._id);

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
        res.status(500).json({ success: false, message: 'Server error' });
    }
};

//Admin Logout controller...
const AdminLogout = (req, res) => {
    res.clearCookie('accessToken');
    res.clearCookie('refreshToken');
    res.status(200).json('admin logged out successfully');
};

module.exports = {
    AdminLogin,
    AdminLogout,
};
