const User = require('../../model/User');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const otpGenarator = require('otp-generator');
const OTP = require('../../model/otpModel');
const { OAuth2Client } = require('google-auth-library');
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const { genarateAccesTockenUser } = require('../../utils/genarateAccesTocken');
const {
    genarateRefreshTockenUser,
} = require('../../utils/genarateRefreshTocken');
const { createEmptyWallet } = require('../../Helper/walletHelpers');

const verifyGoogleToken = async (credential) => {
    const ticket = await client.verifyIdToken({
        idToken: credential,
        audience: process.env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    // Only trust an email address Google has verified.
    if (!payload.email_verified) throw new Error('Google email is not verified');
    return payload;
};

// Proof that the customer verified the emailed reset code: set by
// verifyResetOTP, required by resetPassword, valid for 10 minutes.
const RESET_COOKIE = 'userResetToken';
const RESET_MAX_AGE = 10 * 60 * 1000;
const resetCookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV !== 'development',
    sameSite: 'strict',
};

const securePassword = async (password) => {
    try {
        return await bcrypt.hash(password, 10);
    } catch (error) {
        console.error(error);
    }
};

//User registration controller....
const registerUser = async (req, res) => {
    const { name, email, phone, password } = req.body;
    try {
        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(400).json({ message: 'User already exists' });
        }

        const hashedPassword = await securePassword(password);

        const newUser = new User({
            name,
            email,
            phone,
            password: hashedPassword,
            is_blocked: false,
        });

        await newUser.save();
        await createEmptyWallet(newUser._id);
        // Log the new user straight in, the same way login does.
        genarateAccesTockenUser(res, newUser._id);
        genarateRefreshTockenUser(res, newUser._id);
        res.status(201).json({
            message: 'User registered successfully',
            user: { name, email, id: newUser._id },
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
};

//Login user controller and setting the access and refresh tocken to the cookies..
const login = async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res
                .status(400)
                .json({ success: false, message: 'All fields required' });
        }

        const finduser = await User.findOne({ email });
        if (!finduser) {
            return res
                .status(401)
                .json({ success: false, message: 'Invalid email or password' });
        }
        if (finduser.is_blocked) {
            return res.status(403).json({
                success: false,
                message: 'User is blocked. Please contact support.',
            });
        }
        const PasswordMatching = await bcrypt.compare(
            password,
            finduser.password,
        );
        if (PasswordMatching) {
            genarateAccesTockenUser(res, finduser._id);
            genarateRefreshTockenUser(res, finduser._id);
            res.status(200).json({
                success: true,
                message: 'User logged in successfully...',
                user: {
                    name: finduser.name,
                    email: finduser.email,
                    id: finduser._id,
                    profileImage: finduser.profileImage ?? null,
                },
            });
        } else {
            return res
                .status(401)
                .json({ success: false, message: 'Invalid credentials' });
        }
    } catch (error) {
        console.error('error', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
};

//Logout the user and clear access and refresh tocken from the cookiee..
const UserLogout = (req, res) => {
    res.clearCookie('userAccessTocken');
    res.clearCookie('userRefreshTocken');
    res.status(200).json('User logged out successfully');
};

//send OTP for signup....
const sendOTP = async (req, res) => {
    try {
        const { email } = req.body;
        const userPresent = await User.findOne({ email });

        if (userPresent) {
            return res.status(409).json({
                sucess: false,
                message: 'User alredy registered..',
            });
        }
        // Digits only: the code boxes accept numbers.
        const digitsOnly = {
            upperCaseAlphabets: false,
            lowerCaseAlphabets: false,
            specialChars: false,
        };
        let otp = otpGenarator.generate(5, digitsOnly);
        let result = await OTP.findOne({ otp: otp });
        while (result) {
            otp = otpGenarator.generate(5, digitsOnly);
            result = await OTP.findOne({ otp: otp });
        }
        // Saving the OTP emails it (otpModel); if the email fails, this throws.
        await OTP.create({ email, otp });
        // The code goes only by email, never in the response, so the email
        // address is really verified.
        res.status(200).json({
            success: true,
            message: 'OTP sent successfully',
        });
    } catch (error) {
        console.error('Error sending signup OTP:', error.message);
        return res.status(500).json({
            success: false,
            message: "We couldn't send the verification code. Please try again later.",
        });
    }
};

//send OTP for forgot password....
const sendOTPForPasswordReset = async (req, res) => {
    try {
        const { email } = req.body;
        const user = await User.findOne({ email });

        if (!user) {
            return res
                .status(404)
                .json({ success: false, message: 'User not found' });
        }

        let otp = otpGenarator.generate(5, {
            upperCaseAlphabets: false,
            lowerCaseAlphabets: false,
            specialChars: false,
        });

        let existingOtp = await OTP.findOne({ otp });
        while (existingOtp) {
            otp = otpGenarator.generate(5, {
                upperCaseAlphabets: false,
                lowerCaseAlphabets: false,
                specialChars: false,
            });
            existingOtp = await OTP.findOne({ otp });
        }
        // Saving the OTP emails it (otpModel); if the email fails, this throws.
        await OTP.create({ email, otp });

        // The code goes only by email, never in the response.
        res.status(200).json({
            success: true,
            message: 'OTP sent successfully',
        });
    } catch (error) {
        console.error('Error sending password reset OTP:', error.message);
        res.status(500).json({
            success: false,
            message: "We couldn't send the reset code. Please try again later.",
        });
    }
};

//Cntroller for google signup
const googleSignIn = async (req, res) => {
    try {
        const {
            email,
            name,
            sub: googleId,
        } = await verifyGoogleToken(req.body.credential);

        let user = await User.findOne({ email });
        if (user?.is_blocked) {
            return res.status(403).json({
                success: false,
                message: 'User is blocked. Please contact support.',
            });
        }
        if (!user) {
            user = new User({
                name,
                email,
                googleId,
                createdAt: new Date(),
            });

            await user.save();
            await createEmptyWallet(user._id);
        }
        genarateAccesTockenUser(res, user._id);
        genarateRefreshTockenUser(res, user._id);

        return res.status(200).json({
            message: 'User successfully signed in',
            user: {
                name: user.name,
                email: user.email,
                id: user._id,
                profileImage: user.profileImage ?? null,
            },
        });
    } catch (error) {
        console.error('Error during Google sign-in:', error);
        return res.status(401).json({ message: 'Invalid Google token' });
    }
};

//contorller for google login...
const googleLoginUser = async (req, res) => {
    try {
        const {
            email,
            name,
            sub: googleId,
        } = await verifyGoogleToken(req.body.credential);

        let user = await User.findOne({ email });

        if (user && user.is_blocked) {
            return res.status(403).json({
                success: false,
                message: 'User is blocked. Please contact support.',
            });
        }

        if (!user) {
            user = new User({
                email,
                name,
                googleId,
            });
            await user.save();
            await createEmptyWallet(user._id);
        }

        genarateAccesTockenUser(res, user._id);
        genarateRefreshTockenUser(res, user._id);
        return res.status(200).json({
            success: true,
            message: 'Login successful',
            user: {
                name: user.name,
                email: user.email,
                id: user._id,
                profileImage: user.profileImage ?? null,
            },
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ message: 'Server error' });
    }
};

// controller to verify OTP for reset passwowdd...
const verifyResetOTP = async (req, res) => {
    try {
        const { email, otp } = req.body;
        const validOtp = await OTP.findOne({ email, otp });

        if (!validOtp) {
            return res
                .status(400)
                .json({ success: false, message: 'Invalid OTP' });
        }

        await OTP.deleteOne({ email, otp });
        const resetToken = jwt.sign(
            { resetEmail: validOtp.email },
            process.env.ACCESS_TOKEN_SECRET,
            { expiresIn: RESET_MAX_AGE / 1000 },
        );
        res.cookie(RESET_COOKIE, resetToken, {
            ...resetCookieOptions,
            maxAge: RESET_MAX_AGE,
        });
        res.status(200).json({
            success: true,
            message: 'OTP verified successfully',
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
};

// update the password...
const resetPassword = async (req, res) => {
    try {
        const { newPassword } = req.body;

        // The email comes from the reset cookie, never from the request body,
        // so only someone who verified the emailed code can reset.
        let email;
        try {
            ({ resetEmail: email } = jwt.verify(
                req.cookies[RESET_COOKIE],
                process.env.ACCESS_TOKEN_SECRET,
            ));
        } catch {
            email = null;
        }
        if (!email || !newPassword) {
            return res.status(401).json({
                success: false,
                message: 'Your reset session has expired. Please start again.',
            });
        }

        const user = await User.findOne({ email });

        if (!user) {
            return res
                .status(404)
                .json({ success: false, message: 'User not found' });
        }
        const hashedPassword = await securePassword(newPassword);
        user.password = hashedPassword;

        await user.save();
        res.clearCookie(RESET_COOKIE, resetCookieOptions);
        res.status(200).json({
            success: true,
            message: 'Password reset successfully',
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
};

module.exports = {
    registerUser,
    sendOTP,
    login,
    UserLogout,
    googleSignIn,
    googleLoginUser,
    sendOTPForPasswordReset,
    verifyResetOTP,
    resetPassword,
};
