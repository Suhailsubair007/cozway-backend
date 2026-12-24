// No route matched.
const notFound = (req, res) => {
    res.status(404).json({ success: false, message: 'Not found' });
};

// Messages for the errors Express's body parsers raise.
const BODY_ERRORS = {
    'entity.parse.failed': 'The request body is not valid JSON.',
    'entity.too.large': 'The request body is too large.',
};

// Last stop for errors passed to next(err) or thrown in a route. Details of
// server errors go to the log, never to the client.
// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
    if (res.headersSent) return next(err);

    const status = err.status || err.statusCode || 500;
    if (status >= 500) {
        console.error(`${req.method} ${req.originalUrl} failed:`, err);
        return res
            .status(500)
            .json({ success: false, message: 'Server error' });
    }

    const message =
        BODY_ERRORS[err.type] || (err.expose && err.message) || 'Bad request';
    res.status(status).json({ success: false, message });
};

module.exports = { notFound, errorHandler };
