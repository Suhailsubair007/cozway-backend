const User = require('../../model/User');
const Wallet = require('../../model/Wallet');
const mongoose = require('mongoose');
const { runInTransaction, HttpError } = require('../../utils/transaction');

//GET - ge the referal code to display it in the user side..
const getReferralCode = async (req, res) => {
    try {
        const userId = req.user;

        if (!userId) {
            return res.status(400).json({
                message: 'User ID is required',
            });
        }
        const user = await User.findById(userId);

        if (!user) {
            return res.status(404).json({
                message: 'User not found',
            });
        }
        return res.status(200).json({
            message: 'Referral code retrieved successfully',
            referralCode: user.referralCode,
        });
    } catch (error) {
        console.error('Error fetching referral code:', error);
        return res.status(500).json({
            message: 'Internal Server Error',
        });
    }
};

const getHasSeen = async (req, res) => {
    try {
        const { userId } = req.params;

        if (!userId) {
            return res.status(400).json({
                message: 'User ID is required',
            });
        }

        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                message: 'Invalid User ID format',
            });
        }
        const user = await User.findById(userId);

        if (!user) {
            return res.status(404).json({
                message: 'User not found',
            });
        }

        return res.status(200).json({
            hasSeen: user.hasSeen,
        });
    } catch (error) {
        console.error('Error fetching...:', error);
        return res.status(500).json({
            message: 'Internal Server Error',
            error: error.message,
        });
    }
};

const applyReferralCode = async (req, res) => {
    try {
        const { code, seen } = req.body;
        const userId = req.user;

        if (!code || !userId) {
            return res.status(400).json({
                message: 'Referral code and User ID are required',
            });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({
                message: 'User not found',
            });
        }

        const referredUser = await User.findOne({ referralCode: code });
        if (!referredUser) {
            return res.status(404).json({
                message: 'Referred user not found',
            });
        }
        if (referredUser._id.equals(user._id)) {
            return res.status(400).json({
                message: "You can't use your own referral code.",
            });
        }

        const transactionAmount = 200;
        // Credits a wallet in one update (creating it if needed), so a
        // retried transaction can't credit it twice.
        const credit = (walletUserId) =>
            Wallet.updateOne(
                { user: walletUserId },
                {
                    $inc: { balance: transactionAmount },
                    $push: {
                        transactions: {
                            transaction_date: new Date(),
                            transaction_type: 'credit',
                            transaction_status: 'completed',
                            amount: transactionAmount,
                        },
                    },
                },
                { upsert: true },
            );

        // Both credits happen together, and only once per customer: the
        // referral offer is used up (hasSeen) in the same transaction.
        await runInTransaction(async () => {
            const claimed = await User.updateOne(
                { _id: user._id, hasSeen: false },
                { $set: { hasSeen: true } },
            );
            if (claimed.modifiedCount !== 1) {
                throw new HttpError(
                    400,
                    'The referral offer has already been used.',
                );
            }
            await credit(user._id);
            await credit(referredUser._id);
        });

        const userWallet = await Wallet.findOne({ user: user._id }).lean();
        return res.status(200).json({
            message: 'Referral code applied successfully',
            userWalletBalance: userWallet?.balance ?? transactionAmount,
        });
    } catch (error) {
        if (error instanceof HttpError) {
            return res.status(error.status).json({ message: error.message });
        }
        console.error('Error applying referral code:', error);
        return res.status(500).json({ message: 'Internal Server Error' });
    }
};

const skipRefferalOffer = async (req, res) => {
    try {
        const userId = req.user;

        const user = await User.findById(userId);

        if (!user) {
            return res.status(200).json({
                sucess: false,
                message: 'User not found!',
            });
        }

        user.hasSeen = true;
        await user.save();

        res.status(200).json({
            sucess: true,
            message: 'Skipped',
            hasSeen: user.hasSeen,
        });
    } catch (error) {
        console.error('Error applying referral code:', error);
        return res.status(500).json({ message: 'Internal Server Error' });
    }
};

module.exports = {
    applyReferralCode,
    getHasSeen,
    getReferralCode,
    skipRefferalOffer,
};
