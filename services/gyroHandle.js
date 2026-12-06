const { randomInt } = require("node:crypto");
const { Account } = require("../models/GyroAccount");

const HANDLE_VERSION = 2;
const HANDLE_MAX_LENGTH = 32;

function baseHandle(displayName) {
    const base = String(displayName || "")
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")
        .slice(0, HANDLE_MAX_LENGTH - 4);
    return base || "player";
}

async function buildGyroHandle(displayName, accountId) {
    const base = baseHandle(displayName);
    const isTaken = candidate => Account.findOne({
        _id: { $ne: accountId },
        $or: [{ handle: candidate }, { username: candidate }]
    }).lean();
    if (base.length >= 3 && !(await isTaken(base))) return base;

    for (let attempt = 0; attempt < 500; attempt++) {
        const digits = String(randomInt(0, 10000)).padStart(4, "0");
        const candidate = base.slice(0, HANDLE_MAX_LENGTH - digits.length) + digits;
        if (!(await isTaken(candidate))) return candidate;
    }

    throw new Error("Unable to allocate an available Gyro username.");
}

async function migrateGyroHandles() {
    const accounts = await Account.find({ handleVersion: { $ne: HANDLE_VERSION } })
        .select("_id displayName")
        .sort({ createdAt: 1, _id: 1 })
        .lean();
    let migrated = 0;

    for (const account of accounts) {
        let complete = false;
        for (let attempt = 0; attempt < 5 && !complete; attempt++) {
            const handle = await buildGyroHandle(account.displayName, account._id);
            try {
                const result = await Account.updateOne(
                    { _id: account._id, handleVersion: { $ne: HANDLE_VERSION } },
                    { $set: { username: handle, handle, handleVersion: HANDLE_VERSION } }
                );
                if (result.modifiedCount) migrated++;
                complete = true;
            } catch (error) {
                if (error.code !== 11000) throw error;
            }
        }
        if (!complete) throw new Error("Unable to migrate a Gyro username after repeated collisions.");
    }

    return migrated;
}

module.exports = { buildGyroHandle, migrateGyroHandles, HANDLE_VERSION };
