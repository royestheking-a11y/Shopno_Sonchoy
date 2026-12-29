const mongoose = require('mongoose');

const loanRepaymentSchema = new mongoose.Schema({
  loanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Loan', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  amount: { type: Number, required: true },
  method: { type: String, required: true },
  reference: { type: String }, // TrxID
  profitPaid: { type: Number }, // share of amount that covered interest, set on approval
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  date: { type: Date, default: Date.now },
  approvedAt: { type: Date },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
});

loanRepaymentSchema.index({ loanId: 1, status: 1 });
loanRepaymentSchema.index({ userId: 1 });

module.exports = mongoose.model('LoanRepayment', loanRepaymentSchema);
