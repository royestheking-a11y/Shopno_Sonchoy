const mongoose = require('mongoose');

const depositSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  amount: { type: Number, required: true },
  method: { type: String, required: true },
  reference: { type: String }, // TrxID
  // 'corrected' = was approved by mistake and taken back by an admin
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'corrected'], default: 'pending' },
  forMonth: { type: String }, // Format: YYYY-MM
  date: { type: Date, default: Date.now },
  approvedAt: { type: Date },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
});

depositSchema.index({ userId: 1, forMonth: -1 });

module.exports = mongoose.model('Deposit', depositSchema);
