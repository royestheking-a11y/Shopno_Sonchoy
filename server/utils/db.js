const mongoose = require('mongoose');

// An error whose message is safe to show to the user, with an HTTP status.
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// The frontend reads `error` on some screens and `message` on others, so send both.
const sendError = (res, err) => {
  const badInput = err.name === 'ValidationError' || err.name === 'CastError';
  const duplicate = err.code === 11000;
  const status = err.status || (badInput || duplicate ? 400 : 500);
  if (status === 500) console.error(err);
  const message = duplicate ? 'This already exists' : err.message;
  res.status(status).json({ error: message, message });
};

/**
 * Run every write in `work` as one unit: all of them are saved, or none.
 * If two requests touch the same record, MongoDB makes one of them run again
 * from the start, so it sees the other's result (e.g. "already processed").
 * `work` can therefore run more than once: send emails/notifications after it.
 * Needs a replica set (every MongoDB Atlas cluster is one).
 */
const inTransaction = async (work) => {
  let result;
  await mongoose.connection.transaction(async (session) => {
    result = await work(session);
  });
  return result;
};

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const parseAmount = (value, min = 0.01) => {
  const amount = typeof value === 'number' || typeof value === 'string' ? round2(Number(value)) : NaN;
  if (!Number.isFinite(amount) || amount < min) {
    throw new HttpError(400, min > 0.01 ? `Minimum amount is ${min}` : 'A valid amount greater than 0 is required');
  }
  return amount;
};

const parseDecision = (status) => {
  if (status !== 'approved' && status !== 'rejected') {
    throw new HttpError(400, 'Status must be approved or rejected');
  }
  return status;
};

module.exports = { HttpError, sendError, inTransaction, round2, parseAmount, parseDecision };
