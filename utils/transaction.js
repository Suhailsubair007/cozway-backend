const mongoose = require('mongoose');

mongoose.set('transactionAsyncLocalStorage', true);

const runInTransaction = (work) => mongoose.connection.transaction(() => work());

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.name = 'HttpError';
        this.status = status;
        this.expose = true;
    }
}

module.exports = { runInTransaction, HttpError };
