const Offer = require('../model/Offer');
const Coupon = require('../model/coupun');
const { refreshProductOffers } = require('../Helper/offerHelperFunctiions');
const { startOfIndiaDay, endOfIndiaDay } = require('../utils/storeDate');

const CHECK_EVERY_MS = 60 * 1000;

// Older databases have a TTL index on offers.end_date, which made MongoDB
// delete offers without moving their products to the fallback offer.
// Mongoose never drops indexes on its own, so drop it here. Safe to repeat.
async function dropOfferTtlIndex() {
    let indexes;
    try {
        indexes = await Offer.collection.indexes();
    } catch (err) {
        if (err.code === 26) return; // NamespaceNotFound: no offers yet
        throw err;
    }

    for (const index of indexes) {
        if (index.key.end_date && index.expireAfterSeconds !== undefined) {
            await Offer.collection.dropIndex(index.name);
            console.log(`Dropped TTL index ${index.name} on offers`);
        }
    }
}

// End dates used to be saved as 00:00 UTC on the chosen day, which is 05:30
// in India. Move them to the end of that day in India, as new ones are saved,
// so code that compares end dates with "now" treats them the same way.
// Only touches dates that aren't already at 23:59:59.999 IST.
async function normalizeEndDates(Model, field) {
    const docs = await Model.find(
        {
            $expr: {
                $ne: [
                    {
                        $dateToString: {
                            date: `$${field}`,
                            format: '%H:%M:%S.%L',
                            timezone: '+05:30',
                        },
                    },
                    '23:59:59.999',
                ],
            },
        },
        { [field]: 1 },
    ).lean();

    const updates = [];
    for (const doc of docs) {
        const endOfDay = endOfIndiaDay(doc[field]);
        if (endOfDay) {
            updates.push({
                updateOne: {
                    filter: { _id: doc._id },
                    update: { $set: { [field]: endOfDay } },
                },
            });
        }
    }

    if (updates.length > 0) {
        await Model.bulkWrite(updates);
        console.log(
            `Moved ${updates.length} ${Model.modelName} end date(s) to the end of the day (IST)`,
        );
    }
}

// Removes offers whose last day is over. Products using one are first moved
// to their next best offer; if that fails, the offers stay and the next run
// tries again. Safe to run on several servers at once.
async function expireEndedOffers(now = new Date()) {
    const ended = await Offer.find(
        { end_date: { $lt: startOfIndiaDay(now) } },
        { _id: 1 },
    ).lean();
    if (ended.length === 0) return 0;

    const ids = ended.map((offer) => offer._id);
    await refreshProductOffers({ offer: { $in: ids } }, now);
    const { deletedCount } = await Offer.deleteMany({ _id: { $in: ids } });
    console.log(`Removed ${deletedCount} ended offer(s)`);
    return deletedCount;
}

let running = false;

async function runSafely(task) {
    if (running) return;
    running = true;
    try {
        await task();
    } catch (err) {
        console.error('Offer expiry job failed:', err);
    } finally {
        running = false;
    }
}

// Call once the database is connected. Repairs existing data, then checks
// for ended offers every minute.
function startOfferExpiryJob() {
    const timer = setInterval(
        () => runSafely(() => expireEndedOffers()),
        CHECK_EVERY_MS,
    );
    timer.unref();

    return runSafely(async () => {
        await dropOfferTtlIndex();
        await normalizeEndDates(Offer, 'end_date');
        await normalizeEndDates(Coupon, 'expiration_date');
        await expireEndedOffers();
        // Products whose offer the TTL index deleted still point at it.
        // Recompute every product's offer once so they get their fallback.
        await refreshProductOffers({});
    });
}

module.exports = {
    startOfferExpiryJob,
    expireEndedOffers,
    dropOfferTtlIndex,
};
