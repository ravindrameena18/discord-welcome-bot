const GAME_TYPES = Object.freeze(["Full Map", "Lone Wolf", "2 vs 2", "Custom"]);
const LEGACY_GAME_TYPES = Object.freeze(["Clash Squad", "4 vs 4"]);
const ALL_GAME_TYPES = Object.freeze([...GAME_TYPES, ...LEGACY_GAME_TYPES]);
const PLAYER_FORMATS = Object.freeze(["Solo", "Duo", "Squad", "Custom"]);
const FULL_MAP_FORMATS = Object.freeze(["Solo", "Duo", "Squad"]);

function resolveTournamentGameModes(tournament = {}) {
    const gameType = String(tournament.gameType || "").trim();
    const mode = String(tournament.mode || "").trim();

    if (gameType) {
        return {
            gameType: ALL_GAME_TYPES.find(value => value.toLowerCase() === gameType.toLowerCase()) || "Custom",
            mode: PLAYER_FORMATS.find(value => value.toLowerCase() === mode.toLowerCase()) || ""
        };
    }

    const legacyCategory = ALL_GAME_TYPES.find(value => value.toLowerCase() === mode.toLowerCase());
    if (legacyCategory) return { gameType: legacyCategory, mode: legacyCategory === "Custom" ? "Custom" : "" };
    const legacyFormat = PLAYER_FORMATS.find(value => value.toLowerCase() === mode.toLowerCase());
    if (FULL_MAP_FORMATS.includes(legacyFormat)) return { gameType: "Full Map", mode: legacyFormat };
    return { gameType: "Custom", mode: legacyFormat || "" };
}

module.exports = { GAME_TYPES, LEGACY_GAME_TYPES, PLAYER_FORMATS, FULL_MAP_FORMATS, resolveTournamentGameModes };
