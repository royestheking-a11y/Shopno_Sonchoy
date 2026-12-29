const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // null for broadcast/admin
  title: { type: String, required: true },
  message: { type: String, required: true },
  type: { type: String, enum: ['info', 'success', 'warning', 'danger'], default: 'info' },
  isRead: { type: Boolean, default: false },
  forAdmin: { type: Boolean, default: false },
  date: { type: Date, default: Date.now }
});

notificationSchema.index({ userId: 1, date: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
