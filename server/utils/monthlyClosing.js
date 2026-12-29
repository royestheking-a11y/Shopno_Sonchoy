const MonthlyClosing = require('../models/MonthlyClosing');
const User = require('../models/User');
const Ledger = require('../models/Ledger');
const Setting = require('../models/Setting');
const Deposit = require('../models/Deposit');
const Loan = require('../models/Loan');
const Notification = require('../models/Notification');
const { HttpError, inTransaction, round2 } = require('./db');
const { loanStatuses, syncUserLoanBalance } = require('./money');

const PENALTY_RATE = 0.05;
const LAST_DAY_TO_PAY = 10;

// Months and deadlines follow Bangladesh time (UTC+6, no daylight saving), wherever the server runs.
const BD_OFFSET = 6 * 60 * 60 * 1000;
const bdTime = (year, month, day) => new Date(Date.UTC(year, month - 1, day) - BD_OFFSET);
const currentMonthStr = (now = new Date()) => new Date(now.getTime() + BD_OFFSET).toISOString().slice(0, 7);
const toMonthStr = (year, month) => `${year}-${String(month).padStart(2, '0')}`;

/**
 * Close one finished month, all or nothing:
 * 1. fine every member who had not paid that month's deposit by the 10th
 * 2. add monthly interest to every outstanding loan
 * A month paid in advance counts as paid, because each deposit records the month it is for.
 */
async function closeMonth(year, month, adminId = null, now = new Date()) {
  const monthStr = toMonthStr(year, month);
  if (monthStr >= currentMonthStr(now)) throw new HttpError(400, 'This month has not ended yet');

  const start = bdTime(year, month, 1);
  const deadline = bdTime(year, month, LAST_DAY_TO_PAY + 1);
  const end = bdTime(year, month + 1, 1);

  return inTransaction(async (session) => {
    if (await MonthlyClosing.exists({ month, year }).session(session)) {
      throw new HttpError(400, 'Month already closed');
    }

    const settings = await Setting.findOne().session(session);
    const expectedDeposit = settings?.monthlyDepositAmount || 1000;
    const notices = [];

    // Older deposits may not say which month they are for: use the month they were made in.
    const deposits = await Deposit.find({
      status: { $in: ['approved', 'pending'] }, // a member is not late because an admin is
      $or: [{ forMonth: monthStr }, { forMonth: null, date: { $gte: start, $lt: end } }]
    }).session(session);
    const paidInTime = new Map();
    for (const d of deposits) {
      if (d.date >= deadline && d.method !== 'correction') continue;
      const id = d.userId.toString();
      paidInTime.set(id, (paidInTime.get(id) || 0) + d.amount);
    }

    let penaltyTotal = 0;
    let penaltiesApplied = 0;
    const penalty = round2(expectedDeposit * PENALTY_RATE);
    // Members who joined after the deadline could not have paid in time.
    const members = await User.find({ role: 'member', createdAt: { $lt: deadline } }).session(session);
    for (const user of members) {
      if ((paidInTime.get(user._id.toString()) || 0) >= expectedDeposit) continue;
      if (user.advanceMonths > 0) {
        user.advanceMonths -= 1; // advance months counted by older closings
        await user.save({ session });
        continue;
      }

      // No cash moves: the fine comes out of money already held in the master wallet.
      user.balance = round2(user.balance - penalty);
      await user.save({ session });
      penaltyTotal = round2(penaltyTotal + penalty);
      penaltiesApplied++;
      await new Ledger({
        type: 'penalty',
        description: `Late deposit fine for ${monthStr}: ${user.name} (${user.memberId}) had not paid by day ${LAST_DAY_TO_PAY}`,
        debitAccount: 'User Wallet',
        debitAmount: penalty,
        creditAccount: 'Penalty Income',
        creditAmount: penalty,
        referenceId: user._id
      }).save({ session });
      notices.push({
        userId: user._id,
        title: 'Late Deposit Fine',
        message: `Your deposit for ${monthStr} was not paid by day ${LAST_DAY_TO_PAY}, so a fine of ৳${penalty} was charged.`,
        type: 'warning'
      });
    }

    let interestTotal = 0;
    const loans = await Loan.find({ status: { $in: ['approved', 'active'] } }).session(session);
    const statuses = await loanStatuses(loans, session);
    const borrowerIds = new Set();
    for (const loan of loans) {
      if (!loan.monthlyInterest || loan.approvalDate >= end) continue;
      const interest = round2(statuses.get(loan._id.toString()).outstanding * (loan.interestRate / 100));
      if (interest <= 0) continue;
      loan.accruedInterest = round2((loan.accruedInterest || 0) + interest);
      await loan.save({ session });
      interestTotal = round2(interestTotal + interest);
      borrowerIds.add(loan.userId.toString());
      notices.push({
        userId: loan.userId,
        title: 'Loan Interest Added',
        message: `Interest of ৳${interest.toLocaleString()} (${loan.interestRate}%) for ${monthStr} was added to your loan.`,
        type: 'info'
      });
    }
    const borrowers = await User.find({ _id: { $in: [...borrowerIds] } }).session(session);
    for (const borrower of borrowers) await syncUserLoanBalance(borrower._id, session);

    const received = await Deposit.find({ status: 'approved', date: { $gte: start, $lt: end } }).session(session);
    const closing = await new MonthlyClosing({
      month,
      year,
      totalDeposits: received.reduce((sum, d) => sum + d.amount, 0),
      totalLoans: loans.reduce((sum, l) => sum + l.amount, 0),
      penaltiesApplied,
      penaltyTotal,
      interestTotal,
      profit: round2(penaltyTotal + interestTotal),
      executedBy: adminId
    }).save({ session });
    return { closing, notices };
  });
}

// Tell members and refresh open screens. Runs after the closing is saved.
async function announce({ notices }, io) {
  try {
    const saved = await Notification.insertMany(notices);
    if (!io) return;
    for (const n of saved) io.to(`user:${n.userId}`).emit('new_notification', n);
    io.emit('data_updated');
  } catch (err) {
    console.error('Failed to announce monthly closing', err);
  }
}

/**
 * Close every finished month that is still open, oldest first, so a month is not
 * missed if the server was down. Starts from the month this was first switched on:
 * earlier months are never fined.
 */
async function runDueClosings(io, now = new Date()) {
  const current = currentMonthStr(now);
  let setting = await Setting.findOne();
  if (!setting?.autoClosingFrom) {
    setting = setting || new Setting();
    setting.autoClosingFrom = current;
    await setting.save();
  }

  let [year, month] = setting.autoClosingFrom.split('-').map(Number);
  while (toMonthStr(year, month) < current) {
    if (!await MonthlyClosing.exists({ year, month })) {
      const result = await closeMonth(year, month, null, now);
      console.log(`Closed ${toMonthStr(year, month)}: ${result.closing.penaltiesApplied} fines, ৳${result.closing.interestTotal} interest`);
      await announce(result, io);
    }
    month++;
    if (month > 12) { month = 1; year++; }
  }
}

function scheduleClosings(io) {
  const run = () => runDueClosings(io).catch(err => console.error('Automatic monthly closing failed, will retry in an hour:', err));
  run();
  setInterval(run, 60 * 60 * 1000);
}

module.exports = { closeMonth, announce, runDueClosings, scheduleClosings, currentMonthStr };
