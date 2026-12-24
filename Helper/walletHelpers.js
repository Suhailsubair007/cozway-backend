const Wallet = require('../model/Wallet');

const DUPLICATE_KEY = 11000;

// Gives a new account an empty wallet. Safe to call more than once: an
// existing wallet is left as it is. A failure is only logged, because the
// account is already made and every wallet route copes with a missing one.
const createEmptyWallet = async (userId) => {
    try {
        await Wallet.updateOne(
            { user: userId },
            { $setOnInsert: { balance: 0, transactions: [] } },
            { upsert: true },
        );
    } catch (error) {
        // Two sign-ins at once can both try to insert; one wins, which is fine.
        if (error.code !== DUPLICATE_KEY) {
            console.error(
                `Couldn't create a wallet for user ${userId}:`,
                error,
            );
        }
    }
};

module.exports = { createEmptyWallet };
