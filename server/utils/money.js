const User = require('../models/User');
const Loan = require('../models/Loan');
const LoanRepayment = require('../models/LoanRepayment');
const MasterWallet = require('../models/MasterWallet');
const { HttpError, round2 } = require('./db');

const DEFAULT_INTEREST_RATE = 5;

/**
 * Where a loan stands, given its approved repayments. Interest is paid first.
 * Interest is added by monthly closings. Loans from the older rule have a one-off charge instead.
 */
function loanStatus(loan, repayments) {
  const baseInterest = loan.monthlyInterest ? 0 : loan.amount * ((loan.interestRate ?? DEFAULT_INTEREST_RATE) / 100);
  const totalInterest = round2(baseInterest + (loan.accruedInterest || 0));
  const totalRepaid = repayments.reduce((sum, r) => sum + r.amount, 0);

  // Repayments approved before `profitPaid` was recorded could only cover the one-off charge.
  const olderRepaid = repayments.filter(r => r.profitPaid == null).reduce((sum, r) => sum + r.amount, 0);
  const recorded = repayments.reduce((sum, r) => sum + (r.profitPaid || 0), 0);
  const interestPaid = round2(Math.min(totalInterest, Math.min(olderRepaid, baseInterest) + recorded));

  const outstanding = round2(Math.max(0, loan.amount + totalInterest - totalRepaid));
  const interestDue = Math.min(outstanding, round2(totalInterest - interestPaid));
  return { totalInterest, interestPaid, outstanding, interestDue, principalDue: round2(outstanding - interestDue) };
}

// Status of each given loan, keyed by loan id, using one query for all repayments.
async function loanStatuses(loans, session = null) {
  const repayments = await LoanRepayment.find({
    loanId: { $in: loans.map(l => l._id) },
    status: 'approved'
  }).session(session);
  const byLoan = new Map(loans.map(l => [l._id.toString(), []]));
  for (const r of repayments) byLoan.get(r.loanId.toString()).push(r);
  return new Map(loans.map(l => [l._id.toString(), loanStatus(l, byLoan.get(l._id.toString()))]));
}

// Recalculate a member's loan balance from their loans, closing any that are paid off.
async function syncUserLoanBalance(userId, session) {
  const user = await User.findById(userId).session(session);
  if (!user) throw new HttpError(404, 'User not found');

  const loans = await Loan.find({ userId, status: { $in: ['active', 'approved'] } }).session(session);
  const statuses = await loanStatuses(loans, session);
  let total = 0;
  for (const loan of loans) {
    const { outstanding } = statuses.get(loan._id.toString());
    total += outstanding;
    if (outstanding <= 0) {
      loan.status = 'repaid';
      await loan.save({ session });
    }
  }

  total = round2(total);
  if (user.loanBalance !== total) {
    user.loanBalance = total;
    await user.save({ session });
  }
  return user;
}

// Touch the member's record so that two requests for the same member can't both
// pass a check such as "no pending request yet".
async function lockUser(userId, session) {
  const user = await User.findByIdAndUpdate(userId, { $set: { updatedAt: new Date() } }, { session, returnDocument: 'after' });
  if (!user) throw new HttpError(404, 'User not found');
  return user;
}

// The master wallet is the real bank/cash balance: only change it when cash moves in or out.
const moveCash = (amount, adminId, session) => MasterWallet.findOneAndUpdate(
  {},
  { $inc: { balance: amount }, $set: { lastUpdated: new Date(), updatedBy: adminId } },
  { upsert: true, returnDocument: 'after', session }
);

module.exports = { DEFAULT_INTEREST_RATE, loanStatus, loanStatuses, syncUserLoanBalance, lockUser, moveCash };
