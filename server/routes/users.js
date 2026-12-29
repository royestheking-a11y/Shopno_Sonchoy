const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { verifyToken } = require('../middleware/auth');
const { HttpError, sendError, inTransaction } = require('../utils/db');
const { syncUserLoanBalance } = require('../utils/money');

// The only fields that can be edited here. Role and balances must never be.
const PROFILE_FIELDS = ['name', 'email', 'phone', 'alternatePhone', 'address', 'nidNumber', 'nomineeName', 'nomineePhone'];

const requireSelfOrAdmin = (req, res, next) => {
  if (req.user.role !== 'admin' && req.user.id !== req.params.id) {
    return res.status(403).json({ message: 'Access Denied' });
  }
  next();
};

// Get all users
router.get('/', verifyToken, async (req, res) => {
  try {
    let selectFields = '-password';
    if (req.user.role !== 'admin') {
      selectFields = '_id name role status';
    }
    const users = await User.find({}, selectFields);
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get single user (admin or the user themselves)
router.get('/:id', verifyToken, requireSelfOrAdmin, async (req, res) => {
  try {
    res.json(await inTransaction(session => syncUserLoanBalance(req.params.id, session)));
  } catch (err) {
    sendError(res, err);
  }
});

// Update profile details (admin or the user themselves)
router.put('/:id', verifyToken, requireSelfOrAdmin, async (req, res) => {
  try {
    const updateData = {};
    for (const field of PROFILE_FIELDS) {
      if (req.body[field] !== undefined) updateData[field] = req.body[field];
    }

    const user = await User.findByIdAndUpdate(req.params.id, { $set: updateData }, { returnDocument: 'after', runValidators: true });
    if (!user) throw new HttpError(404, 'User not found');
    const io = req.app.get('io');
    if (io) io.emit('data_updated');
    res.json(user);
  } catch (err) {
    sendError(res, err);
  }
});

// Change password
router.put('/:id/password', verifyToken, requireSelfOrAdmin, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (typeof newPassword !== 'string' || newPassword.length < 6) {
      return res.status(400).json({ message: 'New password must be at least 6 characters' });
    }

    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    
    if (req.user.id === req.params.id && req.user.role !== 'admin') {
      const valid = await user.comparePassword(String(currentPassword || ''));
      if (!valid) return res.status(400).json({ message: 'Invalid current password' });
    }

    user.password = newPassword;
    await user.save();
    res.json({ message: 'Password updated successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
