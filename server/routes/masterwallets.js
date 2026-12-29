const express = require('express');
const router = express.Router();
const MasterWallet = require('../models/MasterWallet');
const Transaction = require('../models/Transaction');
const Ledger = require('../models/Ledger');
const { verifyToken, verifyAdmin } = require('../middleware/auth');
const { sendError, inTransaction, parseAmount } = require('../utils/db');
const { moveCash } = require('../utils/money');

router.get('/', verifyToken, verifyAdmin, async (req, res) => {
  try {
    let wallet = await MasterWallet.findOne();
    if (!wallet) {
      wallet = new MasterWallet();
      await wallet.save();
    }
    res.json(wallet);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/withdraw', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const amount = parseAmount(req.body.amount);
    const { reason } = req.body;

    const wallet = await inTransaction(async (session) => {
      const wallet = await moveCash(-amount, req.user.id, session);

      const expense = await new Transaction({
        userId: req.user.id,
        amount,
        method: 'Admin Expense',
        type: 'admin_withdrawal',
        reference: reason,
        status: 'approved'
      }).save({ session });

      await new Ledger({
        type: 'expense',
        description: `Admin Expense: ${reason}`,
        debitAccount: 'Expense Account',
        debitAmount: amount,
        creditAccount: 'Master Wallet',
        creditAmount: amount,
        referenceId: expense._id
      }).save({ session });
      return wallet;
    });

    res.json(wallet);
  } catch (err) {
    sendError(res, err);
  }
});

// Get withdrawal & expense history
router.get('/withdrawals', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const withdrawals = await Transaction.find({ type: 'admin_withdrawal' })
      .populate('userId', 'name memberId email')
      .sort({ createdAt: -1 });

    const totalWithdrawn = withdrawals.reduce((sum, w) => sum + (Number(w.amount) || 0), 0);

    res.json({ withdrawals, totalWithdrawn });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
