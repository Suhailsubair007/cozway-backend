const User = require('../../model/User');
const jwt = require('jsonwebtoken');
const otpGenarator = require('otp-generator');
const OTP = require('../../model/otpModel');
const { OAuth2Client } = require('google-auth-library');
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const env = require('../../config/env');
const {
    hashPassword,
    verifyPassword,
    needsRehash,
    passwordProblem,
} = require('../../utils/password');
const {
    startSession,
    refreshSession,
    endSession,
    endAllSessions,
    clearAuthCookies,
    sendAuthError,
} = require('../../utils/authSessions');
const { createEmptyWallet } = require('../../Helper/walletHelpers');
const { runInTransaction } = require('../../utils/transaction');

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
// Accepted only as a reset proof, never as a login token.
const RESET_TOKEN_OPTIONS = {
    algorithm: 'HS256',
    audience: 'cozway:password-reset',
    issuer: 'cozway-api',
};
const resetCookieOptions = {
    httpOnly: true,
    secure: env.cookies.secure,
    sameSite: env.cookies.sameSite,
    domain: env.cookies.domain,
};

const normalizeEmail = (email) =>
    typeof email === 'string' ? email.trim().toLowerCase() : '';

//User registration controller....
const registerUser = async (req, res) => {
    const { name, phone, password } = req.body;
    const email = normalizeEmail(req.body.email);
    try {
        if (!name?.trim() || !email) {
            return res
                .status(400)
                .json({ message: 'Name and email are required' });
        }
        const weakPassword = passwordProblem(password);
        if (weakPassword) {
            return res.status(400).json({ message: weakPassword });
        }

        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(400).json({ message: 'User already exists' });
        }

        const newUser = new User({
            name: name.trim(),
            email,
            phone,
            password: await hashPassword(password),
            is_blocked: false,
        });

        // The account, its wallet and the used-up code go together.
        await runInTransaction(async () => {
            await newUser.save();
            await createEmptyWallet(newUser._id);
            // The code has done its job: it can't be used again.
            await OTP.deleteMany({ email });
        });
        // Log the new user straight in, the same way login does.
        await startSession(req, res, 'user', newUser._id);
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
        const { password } = req.body;
        const email = normalizeEmail(req.body.email);
        if (!email || !password) {
            return res
                .status(400)
                .json({ success: false, message: 'All fields required' });
        }

        // The same answer, after the same bcrypt work, for an unknown email,
        // a Google-only account and a wrong password: nothing tells a guesser
        // which emails have accounts.
        const finduser = await User.findOne({ email });
        const passwordMatches = await verifyPassword(
            password,
            finduser?.password,
        );
        if (!passwordMatches) {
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
        if (needsRehash(finduser.password)) {
            finduser.password = await hashPassword(password);
            await finduser.save();
        }

        await startSession(req, res, 'user', finduser._id);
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
    } catch (error) {
        console.error('error', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
};

// New access token for the logged-in customer (see utils/authSessions.js).
const refreshUserSession = async (req, res, next) => {
    try {
        const session = await refreshSession(req, res, 'user');
        if (!session) {
            clearAuthCookies(req, res, 'user');
            return sendAuthError(res, 'SESSION_EXPIRED');
        }

        const user = await User.findById(session.subject)
            .select('is_blocked')
            .lean();
        if (!user || user.is_blocked) {
            await endAllSessions('user', session.subject);
            clearAuthCookies(req, res, 'user');
            return sendAuthError(
                res,
                user ? 'ACCOUNT_BLOCKED' : 'SESSION_EXPIRED',
            );
        }

        res.status(200).json({ success: true });
    } catch (error) {
        next(error);
    }
};

//Logout the user: ends the session and clears the cookies.
const UserLogout = async (req, res, next) => {
    try {
        await endSession(req, res, 'user');
        res.status(200).json({
            success: true,
            message: 'User logged out successfully',
        });
    } catch (error) {
        next(error);
    }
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

            // A new account always comes with its wallet.
            await runInTransaction(async () => {
                await user.save();
                await createEmptyWallet(user._id);
            });
        }
        await startSession(req, res, 'user', user._id);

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
            // A new account always comes with its wallet.
            await runInTransaction(async () => {
                await user.save();
                await createEmptyWallet(user._id);
            });
        }

        await startSession(req, res, 'user', user._id);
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
            env.auth.accessTokenSecret,
            { ...RESET_TOKEN_OPTIONS, expiresIn: RESET_MAX_AGE / 1000 },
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
                env.auth.accessTokenSecret,
                {
                    algorithms: [RESET_TOKEN_OPTIONS.algorithm],
                    audience: RESET_TOKEN_OPTIONS.audience,
                    issuer: RESET_TOKEN_OPTIONS.issuer,
                },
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
        const weakPassword = passwordProblem(newPassword);
        if (weakPassword) {
            return res
                .status(400)
                .json({ success: false, message: weakPassword });
        }

        const user = await User.findOne({ email });

        if (!user) {
            return res
                .status(404)
                .json({ success: false, message: 'User not found' });
        }
        const passwordHash = await hashPassword(newPassword);

        // The new password and signing out everywhere go together: whoever
        // knew the old password is signed out on every device.
        await runInTransaction(async () => {
            await User.updateOne(
                { _id: user._id },
                { $set: { password: passwordHash } },
            );
            await endAllSessions('user', user._id);
        });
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
    refreshUserSession,
    UserLogout,
    googleSignIn,
    googleLoginUser,
    sendOTPForPasswordReset,
    verifyResetOTP,
    resetPassword,
};
