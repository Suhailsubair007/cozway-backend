const bcrypt = require('bcrypt');

const BCRYPT_ROUNDS = 12;
// bcrypt ignores everything after 72 bytes.
const MAX_PASSWORD_BYTES = 72;

const hashPassword = (password) => bcrypt.hash(password, BCRYPT_ROUNDS);

// Compared against when there's no account or no password (Google-only
// accounts), so a wrong email takes as long as a wrong password and the
// response time doesn't tell which emails are registered.
let dummyHash;
const getDummyHash = () => {
    dummyHash ??= bcrypt.hash('cozway-no-account', BCRYPT_ROUNDS);
    return dummyHash;
};

const verifyPassword = async (password, hash) => {
    if (typeof password !== 'string' || !password) return false;
    if (!hash) {
        await bcrypt.compare(password, await getDummyHash());
        return false;
    }
    return bcrypt.compare(password, hash);
};

// Hashes made with fewer rounds are redone at the next successful login.
const needsRehash = (hash) => bcrypt.getRounds(hash) < BCRYPT_ROUNDS;

// Same rule as the storefront's forms: 8+ characters with a lowercase and an
// uppercase letter, a digit and a symbol, no spaces. Returns an error message,
// or null when the password is fine.
const passwordProblem = (password) => {
    if (typeof password !== 'string' || password.length < 8) {
        return 'Password must be at least 8 characters.';
    }
    if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) {
        return 'Password is too long.';
    }
    if (/\s/.test(password)) return 'Password cannot include spaces.';
    if (
        !/[a-z]/.test(password) ||
        !/[A-Z]/.test(password) ||
        !/\d/.test(password) ||
        !/[^A-Za-z\d]/.test(password)
    ) {
        return 'Password must include an uppercase letter, a lowercase letter, a number and a symbol.';
    }
    return null;
};

module.exports = { hashPassword, verifyPassword, needsRehash, passwordProblem };
