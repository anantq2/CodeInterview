import mongoose from "mongoose";

const languageDraftSchema = new mongoose.Schema(
  {
    code: { type: String, default: "" },
    updatedAt: { type: Date, default: null },
  },
  { _id: false }
);

const userProgressSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    problem: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Problem",
      required: true,
    },
    problemSlug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    bestStatus: {
      type: String,
      enum: ["Attempted", "Accepted"],
      default: "Attempted",
      required: true,
    },
    submissionCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    firstAcceptedAt: {
      type: Date,
      default: null,
    },
    lastSubmittedAt: {
      type: Date,
      default: null,
    },
    savedCode: {
      javascript: { type: languageDraftSchema, default: () => ({}) },
      python: { type: languageDraftSchema, default: () => ({}) },
      java: { type: languageDraftSchema, default: () => ({}) },
      cpp: { type: languageDraftSchema, default: () => ({}) },
    },
  },
  { timestamps: true }
);

// Unique per (user, problem) plus fast lookup by slug and status
userProgressSchema.index({ user: 1, problem: 1 }, { unique: true });
userProgressSchema.index({ user: 1, problemSlug: 1 }, { unique: true });
userProgressSchema.index({ user: 1, bestStatus: 1 });

/**
 * Atomically record a submission attempt using an aggregation pipeline update
 * so concurrent submissions never race and an Accepted status is never
 * downgraded by a later failing submission.
 */
userProgressSchema.statics.recordSubmissionAttempt = async function recordSubmissionAttempt({
  userId,
  problemId,
  problemSlug,
  isAccepted,
  now = new Date(),
}) {
  const normalizedSlug = String(problemSlug || "").trim().toLowerCase();
  // Mongoose casts the query filter and leaves aggregation expressions untouched.
  const filter = {
    user: this.schema.path("user").cast(userId),
    problem: this.schema.path("problem").cast(problemId),
  };
  const update = [
    {
      $set: {
        problemSlug: { $literal: normalizedSlug },
        submissionCount: { $add: [{ $ifNull: ["$submissionCount", 0] }, 1] },
        lastSubmittedAt: { $max: ["$lastSubmittedAt", now] },
        bestStatus: {
          $cond: {
            if: { $or: [{ $eq: ["$bestStatus", "Accepted"] }, Boolean(isAccepted)] },
            then: "Accepted",
            else: "Attempted",
          },
        },
        firstAcceptedAt: {
          $cond: {
            if: { $ne: [{ $ifNull: ["$firstAcceptedAt", null] }, null] },
            then: "$firstAcceptedAt",
            else: isAccepted ? now : null,
          },
        },
        savedCode: { $ifNull: ["$savedCode", {}] },
        createdAt: { $ifNull: ["$createdAt", now] },
        updatedAt: { $max: ["$updatedAt", now] },
      },
    },
  ];
  const options = { new: true, timestamps: false };

  try {
    return await this.findOneAndUpdate(filter, update, { ...options, upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    // A competing first attempt can win the insert through either unique index.
    const existing = await this.findOneAndUpdate(filter, update, options);
    if (existing) return existing;
    throw error;
  }
};

const UserProgress = mongoose.model("UserProgress", userProgressSchema);

export default UserProgress;
