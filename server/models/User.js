const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const userSchema = new mongoose.Schema({
  memberId: { type: String, unique: true, required: true },
  role: { type: String, enum: ['admin', 'member'], default: 'member' },
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  phone: { type: String },
  alternatePhone: { type: String },
  address: { type: String },
  nidNumber: { type: String },
  nomineeName: { type: String },
  nomineePhone: { type: String },
  balance: { type: Number, default: 0 },
  loanBalance: { type: Number, default: 0 },
  advanceMonths: { type: Number, default: 0 },
  currentChallenge: { type: String },
  passkeys: [{
    credentialID: String,
    credentialPublicKey: String,
    counter: Number,
    transports: [String]
  }]
}, { timestamps: true });

userSchema.pre('save', async function() {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 10);
});

// Never send these to a browser. rawPassword is a plain-text copy older versions stored.
const PRIVATE_FIELDS = ['password', 'rawPassword', 'currentChallenge', 'passkeys'];
const hidePrivateFields = (doc, ret) => {
  for (const field of PRIVATE_FIELDS) delete ret[field];
  return ret;
};
userSchema.set('toJSON', { transform: hidePrivateFields });

userSchema.statics.deleteRawPasswords = function() {
  return this.collection.updateMany({ rawPassword: { $exists: true } }, { $unset: { rawPassword: '' } });
};

userSchema.methods.comparePassword = async function(candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('User', userSchema);
