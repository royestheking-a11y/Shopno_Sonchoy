const express = require('express');
const router = express.Router();
const Deposit = require('../models/Deposit');
const User = require('../models/User');
const Ledger = require('../models/Ledger');
const MasterWallet = require('../models/MasterWallet');
const Setting = require('../models/Setting');
const Notification = require('../models/Notification');
const { verifyToken, verifyAdmin } = require('../middleware/auth');
const { sendEmail } = require('../utils/emailHelper');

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

const sendInAppNotification = async (io, data) => {
  try {
    const notification = new Notification(data);
    await notification.save();
    if (io) {
      io.emit('new_notification', notification);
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
    const existingPending = await Deposit.findOne({ userId: req.user.id, status: 'pending' });
    if (existingPending) {
      return res.status(400).json({ error: 'You already have a pending deposit request. Please wait for it to be processed.' });
    }

    if (!req.body.amount || req.body.amount < 500) {
      return res.status(400).json({ error: 'Minimum deposit amount is 500' });
    }

    const setting = await Setting.findOne() || { monthlyDepositAmount: 1000 };
    const monthlyLimit = setting.monthlyDepositAmount || 1000;
    
    let totalAmount = req.body.amount;
    let chunks = Math.ceil(totalAmount / monthlyLimit);
    
    // Find latest deposit to determine starting month
    const latestDeposit = await Deposit.findOne({ userId: req.user.id }).sort({ forMonth: -1 });
    let startMonth;
    if (latestDeposit?.forMonth) {
      startMonth = getNextMonthStr(latestDeposit.forMonth);
    } else {
      const userDoc = await User.findById(req.user.id);
      const d = new Date(userDoc?.createdAt || new Date());
      startMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }

    const depositsToSave = [];
    let currentMonth = startMonth;
    let remainingAmount = totalAmount;

    const reference = req.body.reference;
    const method = req.body.method;

    for (let i = 0; i < chunks; i++) {
      let amountForThisChunk = remainingAmount > monthlyLimit ? monthlyLimit : remainingAmount;
      depositsToSave.push({
        userId: req.user.id,
        amount: amountForThisChunk,
        method: method,
        reference: reference,
        forMonth: currentMonth,
        status: 'pending'
      });
      remainingAmount -= amountForThisChunk;
      currentMonth = getNextMonthStr(currentMonth);
    }

    const savedDeposits = await Deposit.insertMany(depositsToSave);
    
    const io = req.app.get('io');
    if (io) io.emit('data_updated');

    // Notify admins
    const user = await User.findById(req.user.id);
    await sendInAppNotification(io, {
      title: 'New Deposit Request',
      message: `${user.name} requested a deposit of ৳${totalAmount.toLocaleString()}`,
      type: 'info',
      forAdmin: true
    });

    res.status(201).json(savedDeposits);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Update deposit status (admin only)
router.put('/:id/status', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const deposit = await Deposit.findById(req.params.id);
    if (!deposit) return res.status(404).json({ message: 'Deposit not found' });
    
    if (deposit.status !== 'pending') {
      return res.status(400).json({ message: 'Deposit already processed' });
    }

    const { status } = req.body;
    deposit.status = status;
    deposit.approvedAt = new Date();
    deposit.approvedBy = req.user.id;
    await deposit.save();

    const io = req.app.get('io');

    if (status === 'approved') {
      // Update User balance
      const user = await User.findById(deposit.userId);
      user.balance += deposit.amount;
      await user.save();

      // Update Master Wallet
      let masterWallet = await MasterWallet.findOne();
      if (!masterWallet) masterWallet = new MasterWallet();
      masterWallet.balance += deposit.amount;
      masterWallet.lastUpdated = new Date();
      masterWallet.updatedBy = req.user.id;
      await masterWallet.save();

      // Create Ledger entry
      const ledgerEntry = new Ledger({
        type: 'deposit',
        description: `Deposit by User ${user.memberId || user.name} for ${deposit.forMonth}`,
        debitAccount: 'User Wallet / External',
        debitAmount: deposit.amount,
        creditAccount: 'Master Wallet',
        creditAmount: deposit.amount,
        referenceId: deposit._id
      });
      await ledgerEntry.save();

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
    res.status(500).json({ error: err.message });
  }
});

// Admin bypass deposit (auto approved)
router.post('/admin-bypass', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const { userId, amount, date, method, reference } = req.body;
    
    if (!amount || amount <= 0) {
      return res.status(400).json({ error: 'Valid amount is required' });
    }

    if (!userId) {
      return res.status(400).json({ error: 'User ID is required' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const setting = await Setting.findOne() || { monthlyDepositAmount: 1000 };
    const monthlyLimit = setting.monthlyDepositAmount || 1000;
    
    let totalAmount = amount;
    let chunks = Math.ceil(totalAmount / monthlyLimit);
    
    // Find latest deposit to determine starting month
    const latestDeposit = await Deposit.findOne({ userId }).sort({ forMonth: -1 });
    let startMonth;
    if (latestDeposit?.forMonth) {
      startMonth = getNextMonthStr(latestDeposit.forMonth);
    } else {
      const d = new Date(date || user.createdAt || new Date());
      startMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }

    const depositsToSave = [];
    let currentMonth = startMonth;
    let remainingAmount = totalAmount;

    for (let i = 0; i < chunks; i++) {
      let amountForThisChunk = remainingAmount > monthlyLimit ? monthlyLimit : remainingAmount;
      depositsToSave.push({
        userId,
        amount: amountForThisChunk,
        date: date || new Date(),
        method: method || 'admin_bypass',
        reference: reference || 'Added by Admin',
        forMonth: currentMonth,
        status: 'approved',
        approvedAt: new Date(),
        approvedBy: req.user.id
      });
      remainingAmount -= amountForThisChunk;
      currentMonth = getNextMonthStr(currentMonth);
    }

    const savedDeposits = await Deposit.insertMany(depositsToSave);

    // Update User balance
    user.balance += totalAmount;
    await user.save();

    // Update Master Wallet
    let masterWallet = await MasterWallet.findOne();
    if (!masterWallet) masterWallet = new MasterWallet();
    masterWallet.balance += totalAmount;
    masterWallet.lastUpdated = new Date();
    masterWallet.updatedBy = req.user.id;
    await masterWallet.save();

    // Create Ledger entry
    const ledgerEntry = new Ledger({
      type: 'deposit',
      description: `Admin Bypass Deposit for User ${user.memberId || user.name} (${chunks} months)`,
      debitAccount: 'User Wallet / External',
      debitAmount: totalAmount,
      creditAccount: 'Master Wallet',
      creditAmount: totalAmount,
      referenceId: savedDeposits[0]._id // just linking to the first one
    });
    await ledgerEntry.save();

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
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
