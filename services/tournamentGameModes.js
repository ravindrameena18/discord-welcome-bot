const GAME_TYPES = Object.freeze(["Full Map", "Lone Wolf", "Clash Squad", "2 vs 2", "4 vs 4", "Custom"]);
const PLAYER_FORMATS = Object.freeze(["Solo", "Duo", "Squad", "Custom"]);
const FULL_MAP_FORMATS = Object.freeze(["Solo", "Duo", "Squad"]);

function resolveTournamentGameModes(tournament = {}) {
    const gameType = String(tournament.gameType || "").trim();
    const mode = String(tournament.mode || "").trim();

    if (gameType) {
        return {
            gameType: GAME_TYPES.find(value => value.toLowerCase() === gameType.toLowerCase()) || "Custom",
            mode: PLAYER_FORMATS.find(value => value.toLowerCase() === mode.toLowerCase()) || ""
        };
    }

    const legacyCategory = GAME_TYPES.find(value => value.toLowerCase() === mode.toLowerCase());
    if (legacyCategory) return { gameType: legacyCategory, mode: legacyCategory === "Custom" ? "Custom" : "" };
    const legacyFormat = PLAYER_FORMATS.find(value => value.toLowerCase() === mode.toLowerCase());
    if (FULL_MAP_FORMATS.includes(legacyFormat)) return { gameType: "Full Map", mode: legacyFormat };
    return { gameType: "Custom", mode: legacyFormat || "" };
}

module.exports = { GAME_TYPES, PLAYER_FORMATS, FULL_MAP_FORMATS, resolveTournamentGameModes };
