const labels = { perKill: "Per kill", first: "1st place", second: "2nd place", third: "3rd place" };

const icons = { perKill: '🎯', first: '🥇', second: '🥈', third: '🥉' };

function prizeField(tournament) {
    const value = Object.entries(labels)
        .filter(([key]) => tournament.prizes?.[key] != null)
        .map(([key, label]) => icons[key] + " " + label + " ₹" + tournament.prizes[key].toLocaleString("en-IN"))
        .join("\n");
    return { name: "Prizes", value: value || "Not specified" };
}

module.exports = { labels, prizeField };
