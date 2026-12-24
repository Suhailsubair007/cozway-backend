const Wallet = require('../../model/Wallet');

const getUserWallet = async (req, res) => {
    try {
        const { userId } = req.query;

        let wallet = await Wallet.findOne({ user: userId });

        if (!wallet) {
            wallet = new Wallet({
                user: userId,
                balance: 0,
                transactions: [],
            });
        }

        wallet?.transactions.sort(
            (a, b) =>
                new Date(b.transaction_date) - new Date(a.transaction_date),
        );

        res.status(200).json({
            sucess: true,
            message: 'fetchedd...',
            wallet,
        });
    } catch (error) {
        console.error(error);
    }
};

// Adding money goes through Razorpay: controller/User/paymentController.js
// (startWalletTopup). The wallet is credited only once Razorpay confirms it.

module.exports = {
    getUserWallet,
};
