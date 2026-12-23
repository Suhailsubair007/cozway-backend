// For routes that name the customer in the request, such as /cart/:userId or
// a `userId` in the body. Runs after verifyUser and lets the request through
// only when that id is the logged-in customer's own (req.user), so one
// customer can't read or change another customer's data.
//
//   router.get('/cart/:userId', verifyUser, ownUser('params', 'userId'), ...)
const ownUser = (source, field) => (req, res, next) => {
    const id = req[source]?.[field];
    if (id === undefined || id === null || String(id) !== req.user) {
        return res
            .status(403)
            .json({ message: 'You can only access your own account.' });
    }
    next();
};

module.exports = ownUser;
