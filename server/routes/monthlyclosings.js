const express = require('express');
const router = express.Router();
const MonthlyClosing = require('../models/MonthlyClosing');
const User = require('../models/User');
const Ledger = require('../models/Ledger');
const Setting = require('../models/Setting');
const Deposit = require('../models/Deposit');
const Loan = require('../models/Loan');
const { verifyToken, verifyAdmin } = require('../middleware/auth');
const { HttpError, sendError, inTransaction, round2 } = require('../utils/db');
const { loanStatuses, syncUserLoanBalance } = require('../utils/money');

const PENALTY_RATE = 0.05;

router.get('/', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const closings = await MonthlyClosing.find().sort({ executedAt: -1 });
    res.json(closings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const { month, year } = req.body;
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) {
      throw new HttpError(400, 'A valid month and year are required');
    }

    const result = await inTransaction(async (session) => {
      const existing = await MonthlyClosing.findOne({ month, year }).session(session);
      if (existing) throw new HttpError(400, 'Month already closed');

      const settings = await Setting.findOne().session(session);
      const monthlyInterestRate = (settings?.globalInterestRate ?? 5) / 100; // the rate is per month
      const expectedDeposit = settings?.monthlyDepositAmount || 1000;

      const startDate = new Date(year, month - 1, 1);
      const endDate = new Date(year, month, 0, 23, 59, 59, 999);
      const deposits = await Deposit.find({
        status: 'approved',
        date: { $gte: startDate, $lte: endDate }
      }).session(session);
      const loans = await Loan.find({ status: { $in: ['approved', 'active'] } }).session(session);
      const users = await User.find({ role: 'member' }).session(session);

      let penaltyProfit = 0;
      let interestProfit = 0;
      let penaltiesApplied = 0;
      let advancePaymentsProcessed = 0;

      // 1. Advance payments & penalties
      for (const user of users) {
        const deposited = deposits
          .filter(d => d.userId.toString() === user._id.toString())
          .reduce((sum, d) => sum + d.amount, 0);

        if (deposited >= expectedDeposit) {
          const monthsPaid = Math.floor(deposited / expectedDeposit);
          if (monthsPaid > 1) {
            user.advanceMonths = (user.advanceMonths || 0) + (monthsPaid - 1);
            advancePaymentsProcessed++;
          }
        } else if (user.advanceMonths > 0) {
          user.advanceMonths -= 1;
          advancePaymentsProcessed++;
        } else {
          // No cash moves: the penalty comes out of money already held in the master wallet.
          const penaltyAmount = round2(expectedDeposit * PENALTY_RATE);
          user.balance = round2(user.balance - penaltyAmount);
          penaltyProfit += penaltyAmount;
          penaltiesApplied++;

          await new Ledger({
            type: 'penalty',
            description: `Monthly missing deposit penalty for User ${user.memberId || user.name}`,
            debitAccount: 'User Wallet',
            debitAmount: penaltyAmount,
            creditAccount: 'Penalty Income',
            creditAmount: penaltyAmount,
            referenceId: user._id
          }).save({ session });
        }
        await user.save({ session });
      }

      // 2. Monthly interest, stored on each loan so that it stays part of what is owed
      const statuses = await loanStatuses(loans, session);
      for (const loan of loans) {
        const interest = round2(statuses.get(loan._id.toString()).outstanding * monthlyInterestRate);
        if (interest <= 0) continue;
        loan.accruedInterest = round2((loan.accruedInterest || 0) + interest);
        interestProfit += interest;
        await loan.save({ session });
      }
      const borrowers = await User.find({ _id: { $in: loans.map(l => l.userId) } }).session(session);
      for (const borrower of borrowers) await syncUserLoanBalance(borrower._id, session);

      const closing = await new MonthlyClosing({
        month,
        year,
        totalDeposits: deposits.reduce((sum, d) => sum + d.amount, 0),
        totalLoans: loans.reduce((sum, l) => sum + l.amount, 0),
        profit: round2(penaltyProfit + interestProfit),
        executedBy: req.user.id
      }).save({ session });

      return { ...closing.toObject(), penaltiesApplied, advancePaymentsProcessed };
    });

    const io = req.app.get('io');
    if (io) io.emit('data_updated');
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

module.exports = router;
