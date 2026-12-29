const express = require('express');
const router = express.Router();
const Deposit = require('../models/Deposit');
const User = require('../models/User');
const Ledger = require('../models/Ledger');
const MonthlyClosing = require('../models/MonthlyClosing');
const Setting = require('../models/Setting');
const Notification = require('../models/Notification');
const { verifyToken, verifyAdmin } = require('../middleware/auth');
const { sendEmail } = require('../utils/emailHelper');
const { HttpError, sendError, inTransaction, round2, parseAmount, parseDecision } = require('../utils/db');
const { lockUser, moveCash } = require('../utils/money');

const getNextMonthStr = (currentStr) => {
  if (!currentStr) {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  const [year, month] = currentStr.split('-').map(Number);
  let nextYear = year;
  let nextMonth = month + 1;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear++;
  }
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
};

// Split an amount into monthly deposits, filling the member's unpaid months in order.
// A rejected or corrected deposit leaves its month unpaid.
const splitIntoMonths = async (userId, amount, firstMonth, session) => {
  const setting = await Setting.findOne().session(session);
  const monthlyLimit = setting?.monthlyDepositAmount || 1000;

  const previous = await Deposit.find({ userId, forMonth: { $exists: true, $ne: null } }).sort({ forMonth: 1 }).session(session);
  const taken = new Set(previous.filter(d => ['pending', 'approved'].includes(d.status)).map(d => d.forMonth));

  const parts = [];
  let month = previous[0]?.forMonth || firstMonth;
  for (let remaining = amount; remaining > 0; month = getNextMonthStr(month)) {
    if (taken.has(month)) continue;
    const part = Math.min(remaining, monthlyLimit);
    parts.push({ forMonth: month, amount: part });
    remaining = round2(remaining - part);
  }
  return parts;
};

const toMonthStr = (date) => {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const sendInAppNotification = async (io, data) => {
  try {
    const notification = new Notification(data);
    await notification.save();
    if (io) {
      io.to(data.forAdmin ? 'admins' : `user:${data.userId}`).emit('new_notification', notification);
    }
  } catch (err) {
    console.error('Failed to send notification', err);
  }
};

// Get all deposits
router.get('/', verifyToken, async (req, res) => {
  try {
    let query = {};
    if (req.user.role !== 'admin') {
      query.userId = req.user.id;
    }
    const deposits = await Deposit.find(query).populate('userId', 'name memberId email phone').sort({ date: -1 });
    res.json(deposits);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create new deposit
router.post('/', verifyToken, async (req, res) => {
  try {
    const totalAmount = parseAmount(req.body.amount, 500);
    const { method, reference } = req.body;

    const { user, savedDeposits } = await inTransaction(async (session) => {
      const user = await lockUser(req.user.id, session);
      if (await Deposit.exists({ userId: user._id, status: 'pending' }).session(session)) {
        throw new HttpError(400, 'You already have a pending deposit request. Please wait for it to be processed.');
      }

      const parts = await splitIntoMonths(user._id, totalAmount, toMonthStr(user.createdAt || new Date()), session);
      const savedDeposits = await Deposit.insertMany(
        parts.map(part => ({ ...part, userId: user._id, method, reference, status: 'pending' })),
        { session }
      );
      return { user, savedDeposits };
    });

    const io = req.app.get('io');
    if (io) io.emit('data_updated');

    // Notify admins
    await sendInAppNotification(io, {
      title: 'New Deposit Request',
      message: `${user.name} requested a deposit of ৳${totalAmount.toLocaleString()}`,
      type: 'info',
      forAdmin: true
    });

    res.status(201).json(savedDeposits);
  } catch (err) {
    sendError(res, err);
  }
});

// Update deposit status (admin only)
router.put('/:id/status', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const status = parseDecision(req.body.status);

    const { deposit, user } = await inTransaction(async (session) => {
      const deposit = await Deposit.findById(req.params.id).session(session);
      if (!deposit) throw new HttpError(404, 'Deposit not found');
      if (deposit.status !== 'pending') throw new HttpError(400, 'Deposit already processed');

      deposit.status = status;
      deposit.approvedAt = new Date();
      deposit.approvedBy = req.user.id;
      await deposit.save({ session });
      if (status === 'rejected') return { deposit };

      const user = await User.findById(deposit.userId).session(session);
      if (!user) throw new HttpError(404, 'User not found');
      user.balance = round2(user.balance + deposit.amount);
      await user.save({ session });

      await moveCash(deposit.amount, req.user.id, session);

      await new Ledger({
        type: 'deposit',
        description: `Deposit by User ${user.memberId || user.name} for ${deposit.forMonth}`,
        debitAccount: 'User Wallet / External',
        debitAmount: deposit.amount,
        creditAccount: 'Master Wallet',
        creditAmount: deposit.amount,
        referenceId: deposit._id
      }).save({ session });
      return { deposit, user };
    });

    const io = req.app.get('io');

    if (status === 'approved') {
      // Notify User
      await sendInAppNotification(io, {
        userId: user._id,
        title: 'Deposit Approved',
        message: `Your deposit of ৳${deposit.amount.toLocaleString()} for ${deposit.forMonth} has been approved.`,
        type: 'success'
      });

      // Send Email Notification
      try {
        const depositAmountStr = deposit.amount ? deposit.amount.toLocaleString() : '0';
        const newBalanceStr = user.balance ? user.balance.toLocaleString() : '0';
        const trxRefStr = deposit.reference || deposit._id.toString();
        const currentDateStr = new Date().toLocaleDateString();
        const methodStr = deposit.method || 'bKash';

        await sendEmail(process.env.EMAILJS_TEMPLATE_DEPOSIT, {
          to_email: user.email,
          email: user.email,
          user_email: user.email,
          to_name: user.name,
          name: user.name,
          user_name: user.name,

          amount: depositAmountStr,
          deposit_amount: depositAmountStr,
          depositAmount: depositAmountStr,

          method: methodStr,
          payment_method: methodStr,
          paymentMethod: methodStr,
          paymentmethod: methodStr,

          transactionId: trxRefStr,
          transaction_id: trxRefStr,
          trx_id: trxRefStr,
          trxId: trxRefStr,
          trxid: trxRefStr,
          transactionid: trxRefStr,
          reference: trxRefStr,
          id: deposit._id.toString(),

          date: currentDateStr,
          approval_date: currentDateStr,
          approvalDate: currentDateStr,

          newBalance: newBalanceStr,
          new_balance: newBalanceStr,
          newbalance: newBalanceStr,
          updatedBalance: newBalanceStr,
          updated_balance: newBalanceStr,
          updatedbalance: newBalanceStr,
          balance: newBalanceStr,
          current_balance: newBalanceStr
        });
        console.log(`Deposit approval email sent to ${user.email}`);
      } catch (emailErr) {
        console.error('Failed to send deposit approval email:', emailErr.response?.data || emailErr.message);
      }
    } else if (status === 'rejected') {
      await sendInAppNotification(io, {
        userId: deposit.userId,
        title: 'Deposit Rejected',
        message: `Your deposit of ৳${deposit.amount.toLocaleString()} has been rejected.`,
        type: 'danger'
      });
    }

    if (io) io.emit('data_updated');

    res.json(deposit);
  } catch (err) {
    sendError(res, err);
  }
});

// Admin bypass deposit (auto approved)
router.post('/admin-bypass', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const { userId, method, reference } = req.body;
    const totalAmount = parseAmount(req.body.amount);
    const date = req.body.date ? new Date(req.body.date) : new Date();
    if (Number.isNaN(date.getTime())) throw new HttpError(400, 'Invalid date');
    if (!userId) throw new HttpError(400, 'User ID is required');

    const { user, savedDeposits } = await inTransaction(async (session) => {
      const user = await User.findById(userId).session(session);
      if (!user) throw new HttpError(404, 'User not found');

      const parts = await splitIntoMonths(user._id, totalAmount, toMonthStr(date), session);
      const savedDeposits = await Deposit.insertMany(parts.map(part => ({
        ...part,
        userId: user._id,
        date,
        method: method || 'admin_bypass',
        reference: reference || 'Added by Admin',
        status: 'approved',
        approvedAt: new Date(),
        approvedBy: req.user.id
      })), { session });

      user.balance = round2(user.balance + totalAmount);
      await user.save({ session });

      await moveCash(totalAmount, req.user.id, session);

      await new Ledger({
        type: 'deposit',
        description: `Admin Bypass Deposit for User ${user.memberId || user.name} (${parts.length} months)`,
        debitAccount: 'User Wallet / External',
        debitAmount: totalAmount,
        creditAccount: 'Master Wallet',
        creditAmount: totalAmount,
        referenceId: savedDeposits[0]._id // just linking to the first one
      }).save({ session });
      return { user, savedDeposits };
    });

    const io = req.app.get('io');
    if (io) io.emit('data_updated');

    // Notify user
    await sendInAppNotification(io, {
      userId: user._id,
      title: 'Deposit Added',
      message: `An admin has added a deposit of ৳${totalAmount.toLocaleString()} to your account.`,
      type: 'success'
    });

    res.status(201).json(savedDeposits);
  } catch (err) {
    sendError(res, err);
  }
});

// Correct a member's total deposits after a wrong entry.
// Too high: the latest months are taken back. Too low: the missing amount is added.
router.post('/correct', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const { userId, currentTotal } = req.body;
    if (typeof req.body.correctTotal !== 'number') throw new HttpError(400, 'Correct total is required');
    const correctTotal = req.body.correctTotal === 0 ? 0 : parseAmount(req.body.correctTotal);
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) throw new HttpError(400, 'A reason is required');
    if (!userId) throw new HttpError(400, 'User ID is required');

    const result = await inTransaction(async (session) => {
      const user = await lockUser(userId, session);
      const approved = await Deposit.find({ userId: user._id, status: 'approved' }).sort({ forMonth: -1, date: -1 }).session(session);
      const oldTotal = round2(approved.reduce((sum, d) => sum + d.amount, 0));
      // The admin decided based on the total on their screen, so it must still be right.
      if (oldTotal !== currentTotal) {
        throw new HttpError(409, `Total deposits are now ৳${oldTotal}. Please check and try again.`);
      }
      const change = round2(correctTotal - oldTotal);
      if (change === 0) throw new HttpError(400, 'The total is already correct');

      let referenceId;
      let advanceNeedsCheck = false;
      if (change > 0) {
        const parts = await splitIntoMonths(user._id, change, toMonthStr(user.createdAt || new Date()), session);
        const added = await Deposit.insertMany(parts.map(part => ({
          ...part,
          userId: user._id,
          method: 'correction',
          reference: reason,
          status: 'approved',
          approvedAt: new Date(),
          approvedBy: req.user.id
        })), { session });
        referenceId = added[0]._id;
      } else {
        let excess = -change;
        const changed = [];
        for (const deposit of approved) {
          if (excess <= 0) break;
          const cut = Math.min(excess, deposit.amount);
          if (cut === deposit.amount) deposit.status = 'corrected';
          else deposit.amount = round2(deposit.amount - cut);
          excess = round2(excess - cut);
          await deposit.save({ session });
          changed.push(deposit);
        }
        referenceId = changed[0]._id;

        // A closing run after the wrong entry may have given advance months for it.
        const firstEntry = new Date(Math.min(...changed.map(d => d.approvedAt || d.date)));
        advanceNeedsCheck = user.advanceMonths > 0
          && Boolean(await MonthlyClosing.exists({ executedAt: { $gte: firstEntry } }).session(session));
      }

      user.balance = round2(user.balance + change);
      await user.save({ session });
      await moveCash(change, req.user.id, session);

      const accounts = ['User Wallet / External', 'Master Wallet'];
      const [debitAccount, creditAccount] = change > 0 ? accounts : accounts.reverse();
      const admin = await User.findById(req.user.id).session(session);
      await new Ledger({
        type: 'deposit_correction',
        description: `Deposit total of User ${user.memberId || user.name} corrected from ৳${oldTotal} to ৳${correctTotal} by ${admin?.name || 'admin'}: ${reason}`,
        debitAccount,
        debitAmount: Math.abs(change),
        creditAccount,
        creditAmount: Math.abs(change),
        referenceId
      }).save({ session });

      return { oldTotal, correctTotal, change, balance: user.balance, advanceNeedsCheck };
    });

    const io = req.app.get('io');
    if (io) io.emit('data_updated');
    await sendInAppNotification(io, {
      userId,
      title: 'Deposit Corrected',
      message: `Your total deposits were corrected from ৳${result.oldTotal.toLocaleString()} to ৳${result.correctTotal.toLocaleString()}. Reason: ${reason}`,
      type: 'info'
    });

    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

module.exports = router;
