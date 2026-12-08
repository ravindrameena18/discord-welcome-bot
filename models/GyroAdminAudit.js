const mongoose = require("mongoose");

const gyroAdminAuditSchema = new mongoose.Schema({
    guildId: { type: String, required: true, index: true },
    actorId: { type: String, required: true },
    action: { type: String, required: true },
    targetId: { type: String, default: null },
    reason: { type: String, default: null, maxlength: 300 },
    ip: { type: String, default: null },
    details: { type: mongoose.Schema.Types.Mixed, default: null },
    createdAt: { type: Date, required: true, default: Date.now }
}, { versionKey: false });

gyroAdminAuditSchema.index({ guildId: 1, createdAt: -1 });

module.exports = mongoose.models.GyroAdminAudit || mongoose.model("GyroAdminAudit", gyroAdminAuditSchema);
