const express = require('express');
const router = express.Router();
const Transaction = require('../models/Transaction');
const User = require('../models/User');
const Ledger = require('../models/Ledger');
const { verifyToken, verifyAdmin } = require('../middleware/auth');
const { HttpError, sendError, inTransaction, round2, parseAmount, parseDecision } = require('../utils/db');
const { moveCash } = require('../utils/money');

// Get transactions (Admin gets all, user gets their own)
router.get('/', verifyToken, async (req, res) => {
  try {
    let query = {};
    if (req.user.role !== 'admin') {
      query.userId = req.user.id;
    }
    const transactions = await Transaction.find(query).populate('userId', 'name email memberId').sort({ date: -1 });
    res.json(transactions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Add new transaction
router.post('/', verifyToken, async (req, res) => {
  try {
    const amount = parseAmount(req.body.amount);
    const { method, type, reference } = req.body;
    if (!['deposit', 'withdraw'].includes(type)) throw new HttpError(400, 'Type must be deposit or withdraw');
    const transaction = new Transaction({
      userId: req.user.id,
      amount,
      method,
      type,
      reference,
      status: 'pending' // Admin needs to approve
    });
    await transaction.save();
    res.status(201).json(transaction);
  } catch (err) {
    sendError(res, err);
  }
});

// Update transaction status (Admin only)
router.put('/:id/status', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const status = parseDecision(req.body.status);

    const transaction = await inTransaction(async (session) => {
      const transaction = await Transaction.findById(req.params.id).session(session);
      if (!transaction) throw new HttpError(404, 'Transaction not found');
      if (transaction.status !== 'pending') throw new HttpError(400, 'Transaction already processed');

      transaction.status = status;
      await transaction.save({ session });
      if (status === 'rejected') return transaction;

      const amount = parseAmount(transaction.amount); // refuse bad amounts saved by older versions
      const isDeposit = transaction.type === 'deposit';
      const user = await User.findById(transaction.userId).session(session);
      if (!user) throw new HttpError(404, 'User not found');
      if (!isDeposit && user.balance < amount) throw new HttpError(400, 'Insufficient wallet balance');

      const change = isDeposit ? amount : -amount;
      user.balance = round2(user.balance + change);
      await user.save({ session });
      await moveCash(change, req.user.id, session);

      const accounts = ['User Wallet / External', 'Master Wallet'];
      const [debitAccount, creditAccount] = isDeposit ? accounts : accounts.reverse();
      await new Ledger({
        type: transaction.type,
        description: `${isDeposit ? 'Deposit' : 'Withdrawal'} by User ${user.memberId || user.name}`,
        debitAccount,
        debitAmount: amount,
        creditAccount,
        creditAmount: amount,
        referenceId: transaction._id
      }).save({ session });
      return transaction;
    });

    res.json(transaction);
  } catch (err) {
    sendError(res, err);
  }
});

module.exports = router;
