const mongoose = require('mongoose');

const loanSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  amount: { type: Number, required: true },
  interestRate: { type: Number, default: 5 },
  // true: interestRate is charged every month. Loans approved under the older rule
  // don't have it: they carry a single charge of interestRate instead.
  monthlyInterest: { type: Boolean, default: false },
  accruedInterest: { type: Number, default: 0 }, // added by monthly closings
  status: { type: String, enum: ['pending', 'approved', 'active', 'repaid', 'rejected'], default: 'pending' },
  purpose: { type: String },
  method: { type: String }, // e.g. bKash, Bank Transfer
  requestDate: { type: Date, default: Date.now },
  approvalDate: { type: Date }
}, { timestamps: true });

loanSchema.index({ userId: 1, status: 1 });

module.exports = mongoose.model('Loan', loanSchema);
