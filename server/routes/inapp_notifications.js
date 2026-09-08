const express = require('express');
const router = express.Router();
const Notification = require('../models/Notification');
const { verifyToken } = require('../middleware/auth');

// Get user's notifications
router.get('/', verifyToken, async (req, res) => {
  try {
    let query = {};
    if (req.user.role === 'admin') {
      query.forAdmin = true;
    } else {
      query.userId = req.user.id;
    }
    
    const notifications = await Notification.find(query).sort({ date: -1 }).limit(50);
    res.json(notifications);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Mark as read
router.put('/:id/read', verifyToken, async (req, res) => {
  try {
    const notification = await Notification.findById(req.params.id);
    if (!notification) return res.status(404).json({ message: 'Notification not found' });
    
    // Ensure permission
    if (req.user.role !== 'admin' && notification.userId && notification.userId.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Forbidden' });
    }

    notification.isRead = true;
    await notification.save();
    res.json(notification);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
