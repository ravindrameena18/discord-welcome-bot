const labels = { perKill: "Per kill", pool: "Prize pool" };

const optionNames = { perKill: "per-kill", pool: "prize-pool" };
const icons = { perKill: '🎯', pool: '🏆', first: '🥇', second: '🥈', third: '🥉' };
const legacyPlaceLabels = { first: "1st place", second: "2nd place", third: "3rd place" };

function prizeField(tournament) {
    const currentPrizes = Object.entries(labels);
    const displayedPrizes = tournament.prizes?.pool != null
        ? currentPrizes
        : [...currentPrizes, ...Object.entries(legacyPlaceLabels)];
    const value = displayedPrizes
        .filter(([key]) => tournament.prizes?.[key] != null)
        .map(([key, label]) => icons[key] + " " + label + " ₹" + tournament.prizes[key].toLocaleString("en-IN"))
        .join("\n");
    return { name: "Prizes", value: value || "Not specified" };
}

module.exports = { labels, optionNames, prizeField };
