const labels = {
    perKill: "Per kill",
    pool: "Prize pool",
    first: "1st place",
    second: "2nd place",
    third: "3rd place"
};

const optionNames = {
    perKill: "per-kill",
    pool: "prize-pool",
    first: "first-place",
    second: "second-place",
    third: "third-place"
};
const icons = { perKill: '🎯', pool: '🏆', first: '🥇', second: '🥈', third: '🥉' };

function prizeField(tournament) {
    const value = Object.entries(labels)
        .filter(([key]) => tournament.prizes?.[key] != null)
        .map(([key, label]) => icons[key] + " " + label + " ₹" + tournament.prizes[key].toLocaleString("en-IN"))
        .join("\n");
    return { name: "Prizes", value: value || "Not specified" };
}

module.exports = { labels, optionNames, prizeField };
