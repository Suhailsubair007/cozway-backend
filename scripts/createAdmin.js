/**
 * Create an admin account from the command line.
 *
 * Usage:
 *   npm run create-admin -- <email> [password]
 *
 * If no password is given, a random one is generated and printed.
 * The account is created in the database set by MONGO_URI in .env.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');

const connectDB = require('../config/dbConfig');
const Admin = require('../model/Admin');

const USAGE = 'Usage: npm run create-admin -- <email> [password]';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const SALT_ROUNDS = 10;

const generatePassword = () => `Admin@${crypto.randomBytes(8).toString('hex')}`;

const createAdmin = async () => {
    const [emailArg, passwordArg] = process.argv.slice(2);

    if (!emailArg) {
        throw new Error(`Email is required.\n${USAGE}`);
    }

    const email = emailArg.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email)) {
        throw new Error(`Invalid email: ${emailArg}`);
    }

    const password = passwordArg || generatePassword();
    if (password.length < MIN_PASSWORD_LENGTH) {
        throw new Error(
            `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
        );
    }

    await connectDB();

    if (await Admin.exists({ email })) {
        throw new Error(`An admin with email ${email} already exists.`);
    }

    await Admin.create({
        email,
        password: await bcrypt.hash(password, SALT_ROUNDS),
    });

    console.log('\nAdmin created');
    console.log(`  Email:    ${email}`);
    if (!passwordArg) {
        console.log(`  Password: ${password}`);
    }
    console.log(`  Database: ${mongoose.connection.name}`);
};

createAdmin()
    .catch((err) => {
        console.error(`\nError: ${err.message}`);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
