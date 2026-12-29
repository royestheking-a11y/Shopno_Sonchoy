const express = require('express');
const router = express.Router();
const Loan = require('../models/Loan');
const LoanRepayment = require('../models/LoanRepayment');
const User = require('../models/User');
const Ledger = require('../models/Ledger');
const Setting = require('../models/Setting');
const { verifyToken, verifyAdmin } = require('../middleware/auth');
const { sendEmail } = require('../utils/emailHelper');
const { HttpError, sendError, inTransaction, round2, parseAmount, parseDecision } = require('../utils/db');
const { DEFAULT_INTEREST_RATE, loanStatus, loanStatuses, syncUserLoanBalance, lockUser, moveCash } = require('../utils/money');

/**
 * Apply a repayment to a loan (inside a transaction): interest is cleared first, then principal.
 * Records the split on the repayment and in the ledger, and updates the member's loan balance.
 */
async function applyRepayment(loan, repayment, { source, debitAccount }, session) {
  const previous = await LoanRepayment.find({ loanId: loan._id, status: 'approved', _id: { $ne: repayment._id } }).session(session);
  const { outstanding, interestDue } = loanStatus(loan, previous);
  if (repayment.amount > outstanding) {
    throw new HttpError(400, `Amount is more than the ৳${outstanding} still owed on this loan`);
  }

  const profitPaid = Math.min(repayment.amount, interestDue);
  const principalPaid = round2(repayment.amount - profitPaid);
  repayment.status = 'approved';
  repayment.approvedAt = new Date();
  repayment.profitPaid = profitPaid;
  await repayment.save({ session });

  const user = await syncUserLoanBalance(loan.userId, session);
  const from = `from ${user.memberId || user.name} via ${source}`;
  if (profitPaid > 0) {
    await new Ledger({
      type: 'loan_interest_received',
      description: `Interest/profit received ${from} (৳${profitPaid} of ৳${repayment.amount} payment)`,
      debitAccount,
      debitAmount: profitPaid,
      creditAccount: 'Master Wallet (Profit)',
      creditAmount: profitPaid,
      referenceId: repayment._id
    }).save({ session });
  }
  if (principalPaid > 0) {
    await new Ledger({
      type: 'loan_repayment',
      description: `Principal repayment ${from} (৳${principalPaid} of ৳${repayment.amount} payment)`,
      debitAccount,
      debitAmount: principalPaid,
      creditAccount: 'Master Wallet (Principal)',
      creditAmount: principalPaid,
      referenceId: repayment._id
    }).save({ session });
  }
  return user;
}

// Get system profit stats
router.get('/system-profit', verifyToken, async (req, res) => {
  try {
    const loans = await Loan.find({ status: { $in: ['active', 'approved', 'repaid'] } });
    const statuses = await loanStatuses(loans);
    let totalProfit = 0;
    for (const { interestPaid } of statuses.values()) totalProfit += interestPaid;

    const activeMembers = await User.countDocuments({ role: 'member', status: 'active' }) || await User.countDocuments({ role: 'member' });
    res.json({ totalProfit, activeMembers });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get all loans
router.get('/', verifyToken, async (req, res) => {
  try {
    let query = {};
    if (req.user.role !== 'admin') {
      query.userId = req.user.id;
    }
    const loans = await Loan.find(query).populate('userId', 'name memberId email phone').sort({ requestDate: -1 });
    const statuses = await loanStatuses(loans);
    res.json(loans.map(loan => ({ ...loan.toJSON(), ...statuses.get(loan._id.toString()) })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Request new loan
router.post('/', verifyToken, async (req, res) => {
  try {
    const amount = parseAmount(req.body.amount, 500);
    const { purpose, method } = req.body;

    // Status and interest rate are for the admin to set, so they are never taken from the request.
    const saved = await inTransaction(async (session) => {
      const user = await lockUser(req.user.id, session);
      if (await Loan.exists({ userId: user._id, status: 'pending' }).session(session)) {
        throw new HttpError(400, 'You already have a pending loan request. Please wait for it to be processed.');
      }
      const setting = await Setting.findOne().session(session);
      const interestRate = setting?.globalInterestRate ?? DEFAULT_INTEREST_RATE;
      return new Loan({ userId: user._id, amount, purpose, method, interestRate }).save({ session });
    });

    const io = req.app.get('io');
    if (io) io.emit('data_updated');
    res.status(201).json(saved);
  } catch (err) {
    sendError(res, err);
  }
});

// Approve/Reject loan (admin only)
router.put('/:id/status', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const status = parseDecision(req.body.status);
    const { interestRate } = req.body;
    if (interestRate != null && !(typeof interestRate === 'number' && interestRate >= 0 && interestRate <= 100)) {
      throw new HttpError(400, 'Interest rate must be between 0 and 100');
    }

    const { loan, user } = await inTransaction(async (session) => {
      const loan = await Loan.findById(req.params.id).session(session);
      if (!loan) throw new HttpError(404, 'Loan not found');
      if (loan.status !== 'pending') throw new HttpError(400, 'Loan already processed');

      loan.status = status;
      if (interestRate != null) loan.interestRate = interestRate;
      if (status === 'approved') {
        loan.approvalDate = new Date();
        loan.monthlyInterest = true;
      }
      await loan.save({ session });
      if (status === 'rejected') return { loan };

      // The loan is paid out externally (bKash/bank/cash)
      const user = await syncUserLoanBalance(loan.userId, session);
      await moveCash(-loan.amount, req.user.id, session);

      await new Ledger({
        type: 'loan_disbursement',
        description: `Loan disbursed to User ${user.memberId || user.name}`,
        debitAccount: 'Master Wallet',
        debitAmount: loan.amount,
        creditAccount: 'User Loan Account / External',
        creditAmount: loan.amount,
        referenceId: loan._id
      }).save({ session });
      return { loan, user };
    });

    if (status === 'approved') {
      // Send Email Notification
      try {
        const loanAmountStr = loan.amount.toLocaleString();
        const interestRateStr = `${loan.interestRate}%`;
        const loanIdStr = loan._id.toString().slice(-5).toUpperCase();
        const currentDateStr = new Date().toLocaleDateString();
        const loanBalanceStr = (user.loanBalance || 0).toLocaleString();
        const walletBalanceStr = (user.balance || 0).toLocaleString();

        await sendEmail(process.env.EMAILJS_TEMPLATE_LOAN, {
          to_email: user.email,
          email: user.email,
          user_email: user.email,
          to_name: user.name,
          name: user.name,
          user_name: user.name,

          amount: loanAmountStr,
          loan_amount: loanAmountStr,
          loanAmount: loanAmountStr,

          interestRate: interestRateStr,
          interest_rate: interestRateStr,
          interestrate: interestRateStr,
          interest: interestRateStr,

          loanId: loanIdStr,
          loan_id: loanIdStr,
          loanid: loanIdStr,
          transaction_id: loanIdStr,
          trx_id: loanIdStr,
          trxId: loanIdStr,
          trxid: loanIdStr,
          id: loanIdStr,

          date: currentDateStr,
          approval_date: currentDateStr,
          approvalDate: currentDateStr,

          loanBalance: loanBalanceStr,
          loan_balance: loanBalanceStr,
          loanbalance: loanBalanceStr,
          updated_loan_balance: loanBalanceStr,

          newBalance: walletBalanceStr,
          new_balance: walletBalanceStr,
          newbalance: walletBalanceStr,
          updatedBalance: walletBalanceStr,
          updated_balance: walletBalanceStr,
          balance: walletBalanceStr
        });
        console.log(`Loan approval email sent to ${user.email}`);
      } catch (emailErr) {
        console.error('Failed to send loan approval email:', emailErr.response?.data || emailErr.message);
      }
    }
    
    const io = req.app.get('io');
    if (io) io.emit('data_updated');
    res.json(loan);
  } catch (err) {
    sendError(res, err);
  }
});

// Repay loan (the borrower, or an admin on their behalf)
router.post('/:id/repay', verifyToken, async (req, res) => {
  try {
    const amount = parseAmount(req.body.amount);
    const { method, reference } = req.body;

    const repayment = await inTransaction(async (session) => {
      const loan = await Loan.findById(req.params.id).session(session);
      if (!loan) throw new HttpError(404, 'Loan not found');
      if (req.user.role !== 'admin' && loan.userId.toString() !== req.user.id) {
        throw new HttpError(403, 'Access Denied');
      }
      if (!['active', 'approved'].includes(loan.status)) {
        throw new HttpError(400, 'This loan has nothing to repay');
      }

      const user = await lockUser(loan.userId, session);
      if (await LoanRepayment.exists({ userId: user._id, status: 'pending' }).session(session)) {
        throw new HttpError(400, 'You already have a pending loan repayment request. Please wait for admin approval before submitting another.');
      }

      const repayment = new LoanRepayment({ loanId: loan._id, userId: user._id, amount, method, reference });

      if (method === 'Wallet Balance') {
        if (user.balance < amount) throw new HttpError(400, 'Insufficient wallet balance');
        user.balance = round2(user.balance - amount);
        await user.save({ session });
        // No cash moves: this money has been in the master wallet since it was deposited.
        await applyRepayment(loan, repayment, { source: 'Wallet', debitAccount: 'User Wallet' }, session);
        return repayment;
      }

      const { outstanding } = (await loanStatuses([loan], session)).get(loan._id.toString());
      if (amount > outstanding) {
        throw new HttpError(400, `Amount is more than the ৳${outstanding} still owed on this loan`);
      }
      return repayment.save({ session });
    });

    const io = req.app.get('io');
    if (io) io.emit('data_updated');
    res.json(repayment);
  } catch (err) {
    sendError(res, err);
  }
});

// Get loan repayments (admin or member's own)
router.get('/repayments', verifyToken, async (req, res) => {
    try {
        let query = {};
        if (req.user.role !== 'admin') {
            query.userId = req.user.id;
        }
        const repayments = await LoanRepayment.find(query).populate('userId', 'name memberId email phone').sort({ date: -1 });
        res.json(repayments);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Approve/Reject loan repayment (admin)
router.put('/repayments/:id/status', verifyToken, verifyAdmin, async (req, res) => {
    try {
        const status = parseDecision(req.body.status);

        const { repayment, user } = await inTransaction(async (session) => {
            const repayment = await LoanRepayment.findById(req.params.id).session(session);
            if (!repayment) throw new HttpError(404, 'Repayment not found');
            if (repayment.status !== 'pending') throw new HttpError(400, 'Already processed');

            if (status === 'rejected') {
                repayment.status = status;
                await repayment.save({ session });
                return { repayment };
            }

            parseAmount(repayment.amount); // refuse bad amounts saved by older versions
            const loan = await Loan.findById(repayment.loanId).session(session);
            if (!loan) throw new HttpError(404, 'Loan not found');

            repayment.approvedBy = req.user.id;
            const user = await applyRepayment(loan, repayment, { source: repayment.method, debitAccount: 'External / Bank' }, session);
            await moveCash(repayment.amount, req.user.id, session);
            return { repayment, user };
        });

        if (status === 'approved') {
            // Send Email Notification
            try {
              const repayAmountStr = repayment.amount.toLocaleString();
              const remainingLoanStr = Math.max(0, user.loanBalance).toLocaleString();
              const currentDateStr = new Date().toLocaleDateString();
              const trxRefStr = repayment.reference || repayment.method || repayment._id.toString();

              await sendEmail(process.env.EMAILJS_TEMPLATE_LOAN || process.env.EMAILJS_TEMPLATE_DEPOSIT, {
                to_email: user.email,
                email: user.email,
                user_email: user.email,
                to_name: user.name,
                name: user.name,
                user_name: user.name,

                amount: repayAmountStr,
                repayment_amount: repayAmountStr,
                repaymentAmount: repayAmountStr,

                method: repayment.method || 'bKash',
                payment_method: repayment.method || 'bKash',
                paymentMethod: repayment.method || 'bKash',

                transactionId: trxRefStr,
                transaction_id: trxRefStr,
                trx_id: trxRefStr,
                trxId: trxRefStr,
                reference: trxRefStr,
                id: repayment._id.toString(),

                date: currentDateStr,
                approval_date: currentDateStr,
                approvalDate: currentDateStr,

                loanBalance: remainingLoanStr,
                loan_balance: remainingLoanStr,
                updated_loan_balance: remainingLoanStr,
                newBalance: remainingLoanStr,
                new_balance: remainingLoanStr,
                updatedBalance: remainingLoanStr,
                updated_balance: remainingLoanStr,
                balance: remainingLoanStr
              });
              console.log(`Loan repayment approval email sent to ${user.email}`);
            } catch (emailErr) {
              console.error('Failed to send loan repayment approval email:', emailErr.message);
            }
        }
        const io = req.app.get('io');
        if (io) io.emit('data_updated');
        res.json(repayment);
    } catch (err) {
        sendError(res, err);
    }
});

module.exports = router;
