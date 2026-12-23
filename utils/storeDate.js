// Date helpers for the store's time zone. The store runs in India, so an
// offer or coupon that ends on "31 Dec" must work until 23:59:59 IST that day.
// India has no daylight saving, so a fixed offset is exact.
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

// 'YYYY-MM-DD' of the calendar day this instant falls on in India.
const indiaDateKey = (date) =>
    new Date(new Date(date).getTime() + IST_OFFSET_MS)
        .toISOString()
        .slice(0, 10);

// The instant the India calendar day containing `date` starts.
const startOfIndiaDay = (date = new Date()) => {
    const [y, m, d] = indiaDateKey(date).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d) - IST_OFFSET_MS);
};

// The last millisecond of the chosen day in India, or null if the input is
// not a date. Accepts a date input value ('2026-12-31') or any date/ISO
// string, which is first moved to its India calendar day. That way a value
// read back from the database and sent again unchanged keeps its day.
const endOfIndiaDay = (input) => {
    if (input === null || input === undefined || input === '') return null;

    let y, m, d;
    const match = typeof input === 'string' && input.trim().match(DATE_ONLY);
    if (match) {
        [y, m, d] = match.slice(1).map(Number);
        const check = new Date(Date.UTC(y, m - 1, d));
        // Rejects days that don't exist, such as 2026-02-30.
        if (
            check.getUTCFullYear() !== y ||
            check.getUTCMonth() !== m - 1 ||
            check.getUTCDate() !== d
        ) {
            return null;
        }
    } else {
        const date = new Date(input);
        if (Number.isNaN(date.getTime())) return null;
        [y, m, d] = indiaDateKey(date).split('-').map(Number);
    }

    return new Date(Date.UTC(y, m - 1, d) + DAY_MS - IST_OFFSET_MS - 1);
};

// True once the India calendar day of `endDate` is over. Comparing by day
// also handles older records saved as 00:00 UTC on their last day.
const hasEnded = (endDate, now = new Date()) =>
    new Date(endDate) < startOfIndiaDay(now);

// Mongo condition for an end date that has not passed yet (see hasEnded).
const notEndedFilter = (now = new Date()) => ({ $gte: startOfIndiaDay(now) });

module.exports = {
    indiaDateKey,
    startOfIndiaDay,
    endOfIndiaDay,
    hasEnded,
    notEndedFilter,
};
