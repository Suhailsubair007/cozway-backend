/**
 * Development only: put sample reviews on a product, or take them all away.
 *
 * Usage:
 *   node scripts/seedDevReviews.js <productId>    add (or refresh) the sample reviews
 *   node scripts/seedDevReviews.js --remove       delete every sample review and reviewer
 *
 * Each review needs its own customer, so the script makes placeholder
 * reviewers: emails at cozway.test (a domain that can't receive mail) and no
 * password, so nobody can log in as them. Running it again for the same
 * product updates the reviews instead of adding more.
 *
 * Writes to the database set by MONGO_URI in .env. Remove the samples before
 * real customers see the shop.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');

const connectDB = require('../config/dbConfig');
const User = require('../model/User');
const Product = require('../model/Product');
const Review = require('../model/Review');

const USAGE = 'Usage: node scripts/seedDevReviews.js <productId> | --remove';
const DAY_MS = 24 * 60 * 60 * 1000;
const reviewerEmail = (index) => `dev-reviewer-${index + 1}@cozway.test`;
const REVIEWER_EMAILS = /^dev-reviewer-\d+@cozway\.test$/;

// Twelve reviews, so the list runs past one page (10 a page), with every
// star rating present for the breakdown bars.
const SAMPLES = [
    {
        name: 'Arjun Menon',
        rating: 5,
        daysAgo: 3,
        text: 'Lovely fabric, soft and breathable. Wore it a full day in the heat and it stayed comfortable. Fits true to size.',
    },
    {
        name: 'Fathima Rahman',
        rating: 5,
        daysAgo: 9,
        text: 'Bought this for my husband and he loves it. The colour is exactly as in the photos and the stitching is neat.',
    },
    {
        name: 'Rahul Nair',
        rating: 4,
        daysAgo: 14,
        text: 'Good quality for the price. Slightly loose around the waist for me, but the length and sleeves are perfect.',
    },
    {
        name: 'Sneha Pillai',
        rating: 4,
        daysAgo: 21,
        text: 'Looks smart for the office. Needed a light iron after washing, but the colour has not faded at all.',
    },
    {
        name: 'Mohammed Shafi',
        rating: 5,
        daysAgo: 30,
        text: 'Third shirt I have ordered from Cozway. Consistent fit every time and the delivery was quick.',
    },
    {
        name: 'Karthik Iyer',
        rating: 3,
        daysAgo: 38,
        text: 'The fabric is good but the size runs a little small. Order one size up if you like a relaxed fit.',
    },
    {
        name: 'Ananya Das',
        rating: 4,
        daysAgo: 47,
        text: 'Comfortable and well finished, and the buttons feel sturdy. Would like more colours in this style.',
    },
    {
        name: 'Vishnu Prasad',
        rating: 2,
        daysAgo: 60,
        text: 'The shirt itself is fine, but it shrank a bit after the first wash. Wash it cold to be safe.',
    },
    {
        name: 'Divya Krishnan',
        rating: 5,
        daysAgo: 72,
        text: 'Perfect for weekend outings. Light, airy and looks premium. Got compliments the first time I wore it.',
    },
    {
        name: 'Aditya Sharma',
        rating: 4,
        daysAgo: 85,
        text: 'A solid everyday shirt and the collar holds its shape well. One star off because the pocket is small.',
    },
    {
        name: 'Nikhil Joseph',
        rating: 1,
        daysAgo: 96,
        text: 'I received the wrong size and the exchange took a while. The shirt is okay, but it was frustrating.',
    },
    {
        name: 'Meera Varghese',
        rating: 5,
        daysAgo: 110,
        text: 'Great value. Soft cotton, true colour and it fits well across the shoulders. Will buy again.',
    },
];

// User.create, not an upsert: the save hook gives each account the unique
// referral code the users collection requires.
const findOrCreateReviewer = async (index, name) => {
    const email = reviewerEmail(index);
    return (await User.findOne({ email })) ?? User.create({ name, email });
};

const seed = async (productId) => {
    if (!mongoose.isValidObjectId(productId)) {
        throw new Error(`Not a product id: ${productId}\n${USAGE}`);
    }
    const product = await Product.findById(productId).select('name');
    if (!product) {
        throw new Error(`No product with id ${productId}`);
    }

    const now = Date.now();
    for (const [index, sample] of SAMPLES.entries()) {
        const reviewer = await findOrCreateReviewer(index, sample.name);
        const date = new Date(now - sample.daysAgo * DAY_MS);
        // The driver's updateOne, so the back-dated createdAt is kept
        // (Mongoose treats createdAt as fixed and would drop it).
        await Review.collection.updateOne(
            { product: product._id, user: reviewer._id },
            {
                $set: {
                    rating: sample.rating,
                    description: sample.text,
                    createdAt: date,
                    updatedAt: date,
                },
            },
            { upsert: true },
        );
    }

    const average =
        SAMPLES.reduce((sum, sample) => sum + sample.rating, 0) /
        SAMPLES.length;
    console.log(`\n${SAMPLES.length} sample reviews on "${product.name}"`);
    console.log(`  Average:  ${average.toFixed(1)} stars`);
    console.log(`  Database: ${mongoose.connection.name}`);
    console.log('  Remove:   node scripts/seedDevReviews.js --remove');
};

const remove = async () => {
    const reviewers = await User.find({ email: REVIEWER_EMAILS }).select('_id');
    const ids = reviewers.map((reviewer) => reviewer._id);
    const { deletedCount: reviews } = await Review.deleteMany({
        user: { $in: ids },
    });
    const { deletedCount: accounts } = await User.deleteMany({
        _id: { $in: ids },
    });
    console.log(
        `\nRemoved ${reviews} sample reviews and ${accounts} sample reviewers.`,
    );
};

const main = async () => {
    const [arg] = process.argv.slice(2);
    if (!arg) {
        throw new Error(USAGE);
    }
    await connectDB();
    if (arg === '--remove') {
        await remove();
    } else {
        await seed(arg.trim());
    }
};

main()
    .catch((err) => {
        console.error(`\nError: ${err.message}`);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
